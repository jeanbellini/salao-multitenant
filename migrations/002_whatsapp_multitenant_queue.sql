-- =========================================================================
-- MIGRATION 002: FILA WHATSAPP MULTI-TENANT + PONTE WORKER <-> SUPABASE
-- Idempotente: pode ser executada multiplas vezes com seguranca.
-- =========================================================================

BEGIN;

-- 1. Fila Persistente de Mensagens WhatsApp (isolada por tenant_id)
CREATE TABLE IF NOT EXISTS public.whatsapp_message_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  dedup_key TEXT,
  appointment_id TEXT,
  instance_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  message_text TEXT NOT NULL,
  message_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'uncertain', 'expired', 'cancelled')),
  priority SMALLINT NOT NULL DEFAULT 5,
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_by TEXT,
  locked_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  provider_response JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_wa_queue_tenant_dedup UNIQUE (tenant_id, dedup_key)
);

CREATE INDEX IF NOT EXISTS idx_wa_queue_ready_instance
  ON public.whatsapp_message_queue (instance_name, priority ASC, next_retry_at ASC, created_at ASC)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_wa_queue_processing_instance
  ON public.whatsapp_message_queue (instance_name, locked_at ASC)
  WHERE status = 'processing';

CREATE INDEX IF NOT EXISTS idx_wa_queue_tenant_appointment
  ON public.whatsapp_message_queue (tenant_id, appointment_id)
  WHERE appointment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_wa_queue_tenant_created_at
  ON public.whatsapp_message_queue (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_wa_queue_instance_status
  ON public.whatsapp_message_queue (instance_name, status, created_at DESC);

-- 2. Estado / Heartbeat do Worker por Instancia
CREATE TABLE IF NOT EXISTS public.whatsapp_worker_state (
  instance_name TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES public.tenants(id) ON DELETE SET NULL,
  worker_id TEXT NOT NULL,
  worker_hostname TEXT,
  connection_state TEXT NOT NULL DEFAULT 'close',
  connected BOOLEAN NOT NULL DEFAULT FALSE,
  dispatch_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  evolution_version TEXT,
  queue_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Comandos Admin (QR Code, Pairing Code, Refresh Status, Disconnect)
CREATE TABLE IF NOT EXISTS public.whatsapp_worker_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  instance_name TEXT NOT NULL,
  command TEXT NOT NULL CHECK (command IN ('refresh_status', 'get_qrcode', 'request_pairing_code', 'disconnect')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'expired')),
  result JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_wa_cmd_pending
  ON public.whatsapp_worker_commands (instance_name, created_at ASC)
  WHERE status = 'pending';

-- 4. RPC Atomica: Capturar proximo lote de mensagens para envio (FOR UPDATE SKIP LOCKED)
CREATE OR REPLACE FUNCTION public.claim_whatsapp_queue_messages(
  p_worker_id TEXT,
  p_instance_name TEXT,
  p_batch_size INT DEFAULT 5,
  p_lease_seconds INT DEFAULT 120,
  p_tenant_id TEXT DEFAULT NULL
)
RETURNS SETOF public.whatsapp_message_queue
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.whatsapp_message_queue
  SET
    status = 'expired',
    last_error = COALESCE(last_error, 'expired_before_send'),
    locked_by = NULL,
    locked_at = NULL,
    updated_at = NOW()
  WHERE instance_name = p_instance_name
    AND (p_tenant_id IS NULL OR tenant_id = p_tenant_id)
    AND status IN ('pending', 'failed')
    AND expires_at IS NOT NULL
    AND expires_at < NOW();

  UPDATE public.whatsapp_message_queue
  SET
    status = 'uncertain',
    locked_by = NULL,
    locked_at = NULL,
    last_error = 'worker_interrupted_during_dispatch',
    updated_at = NOW()
  WHERE instance_name = p_instance_name
    AND (p_tenant_id IS NULL OR tenant_id = p_tenant_id)
    AND status = 'processing'
    AND locked_at < NOW() - make_interval(secs => GREATEST(30, p_lease_seconds));

  RETURN QUERY
  WITH candidate AS (
    SELECT q.id
    FROM public.whatsapp_message_queue q
    WHERE q.instance_name = p_instance_name
      AND (p_tenant_id IS NULL OR q.tenant_id = p_tenant_id)
      AND q.status IN ('pending', 'failed')
      AND q.attempts < q.max_attempts
      AND q.scheduled_for <= NOW()
      AND q.next_retry_at <= NOW()
      AND (q.expires_at IS NULL OR q.expires_at >= NOW())
    ORDER BY q.priority ASC, q.next_retry_at ASC, q.created_at ASC
    LIMIT GREATEST(1, LEAST(p_batch_size, 20))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.whatsapp_message_queue q
  SET
    status = 'processing',
    locked_by = p_worker_id,
    locked_at = NOW(),
    attempts = q.attempts + 1,
    updated_at = NOW()
  FROM candidate
  WHERE q.id = candidate.id
  RETURNING q.*;
END;
$$;

-- 5. RPC Atomica: Capturar comando administrativo pendente
CREATE OR REPLACE FUNCTION public.claim_whatsapp_worker_command(
  p_instance_name TEXT,
  p_tenant_id TEXT DEFAULT NULL
)
RETURNS SETOF public.whatsapp_worker_commands
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.whatsapp_worker_commands
  SET
    status = 'expired',
    error = COALESCE(error, 'command_expired'),
    completed_at = NOW()
  WHERE instance_name = p_instance_name
    AND (p_tenant_id IS NULL OR tenant_id = p_tenant_id)
    AND status = 'pending'
    AND created_at < NOW() - INTERVAL '60 seconds';

  RETURN QUERY
  WITH candidate AS (
    SELECT c.id
    FROM public.whatsapp_worker_commands c
    WHERE c.instance_name = p_instance_name
      AND (p_tenant_id IS NULL OR c.tenant_id = p_tenant_id)
      AND c.status = 'pending'
    ORDER BY c.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.whatsapp_worker_commands c
  SET status = 'processing'
  FROM candidate
  WHERE c.id = candidate.id
  RETURNING c.*;
END;
$$;

-- 6. RPC Atomica: Expirar mensagens vencidas mesmo com worker offline
CREATE OR REPLACE FUNCTION public.expire_whatsapp_queue_messages(
  p_instance_name TEXT DEFAULT NULL,
  p_tenant_id TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  UPDATE public.whatsapp_message_queue
  SET
    status = 'expired',
    last_error = COALESCE(last_error, 'expired_before_send'),
    locked_by = NULL,
    locked_at = NULL,
    updated_at = NOW()
  WHERE (p_instance_name IS NULL OR instance_name = p_instance_name)
    AND (p_tenant_id IS NULL OR tenant_id = p_tenant_id)
    AND status IN ('pending', 'failed')
    AND expires_at IS NOT NULL
    AND expires_at < NOW();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- 7. RPC Atomica: Cancelar mensagens pendentes de um agendamento isolado por tenant
CREATE OR REPLACE FUNCTION public.cancel_whatsapp_queue_for_appointment(
  p_tenant_id TEXT,
  p_appointment_id TEXT,
  p_message_types TEXT[] DEFAULT NULL,
  p_reason TEXT DEFAULT 'appointment_cancelled'
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  IF p_tenant_id IS NULL OR BTRIM(p_tenant_id) = '' OR p_appointment_id IS NULL OR BTRIM(p_appointment_id) = '' THEN
    RETURN 0;
  END IF;

  UPDATE public.whatsapp_message_queue
  SET
    status = 'cancelled',
    last_error = COALESCE(NULLIF(BTRIM(p_reason), ''), 'appointment_cancelled'),
    locked_by = NULL,
    locked_at = NULL,
    updated_at = NOW()
  WHERE tenant_id = p_tenant_id
    AND appointment_id = p_appointment_id
    AND status IN ('pending', 'failed')
    AND (p_message_types IS NULL OR message_type = ANY(p_message_types));

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- 8. Seguranca RLS + Permissao exclusiva service_role
ALTER TABLE public.whatsapp_message_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_worker_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_worker_commands ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS service_role_all_whatsapp_message_queue ON public.whatsapp_message_queue;
DROP POLICY IF EXISTS service_role_all_whatsapp_worker_state ON public.whatsapp_worker_state;
DROP POLICY IF EXISTS service_role_all_whatsapp_worker_commands ON public.whatsapp_worker_commands;

REVOKE ALL ON TABLE public.whatsapp_message_queue, public.whatsapp_worker_state, public.whatsapp_worker_commands FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_message_queue, public.whatsapp_worker_state, public.whatsapp_worker_commands TO service_role;

CREATE POLICY service_role_all_whatsapp_message_queue ON public.whatsapp_message_queue FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_whatsapp_worker_state ON public.whatsapp_worker_state FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY service_role_all_whatsapp_worker_commands ON public.whatsapp_worker_commands FOR ALL TO service_role USING (true) WITH CHECK (true);

REVOKE ALL ON FUNCTION public.claim_whatsapp_queue_messages(TEXT, TEXT, INT, INT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_whatsapp_worker_command(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_whatsapp_queue_messages(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_whatsapp_queue_for_appointment(TEXT, TEXT, TEXT[], TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_whatsapp_queue_messages(TEXT, TEXT, INT, INT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_worker_command(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_whatsapp_queue_messages(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_whatsapp_queue_for_appointment(TEXT, TEXT, TEXT[], TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- =========================================================================
-- MIGRATION 003: SUPABASE STORAGE (service-images) + PG_CRON UNICO
-- Idempotente: substitua os placeholders antes de executar em producao.
-- =========================================================================

-- 1. Bucket publico para fotos dos procedimentos (upload/delete exclusivo via backend service_role)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'service-images',
  'service-images',
  TRUE,
  2097152,
  ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public read service-images" ON storage.objects;
CREATE POLICY "Public read service-images"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'service-images');

DROP POLICY IF EXISTS "Service role write service-images" ON storage.objects;
CREATE POLICY "Service role write service-images"
  ON storage.objects
  FOR ALL
  TO service_role
  USING (bucket_id = 'service-images')
  WITH CHECK (bucket_id = 'service-images');

-- 2. Segredo no Supabase Vault para autenticacao do pg_cron (sem expor em cron.job)
DO $$
DECLARE
  v_secret_id UUID;
BEGIN
  SELECT id INTO v_secret_id
  FROM vault.secrets
  WHERE name = 'multitenant_cron_secret'
  LIMIT 1;

  IF v_secret_id IS NULL THEN
    PERFORM vault.create_secret(
      'SUBSTITUA_PELO_SEU_CRON_SECRET',
      'multitenant_cron_secret',
      'CRON_SECRET da Vercel para /api/cron/whatsapp-automations'
    );
  ELSE
    PERFORM vault.update_secret(
      v_secret_id,
      'SUBSTITUA_PELO_SEU_CRON_SECRET',
      'multitenant_cron_secret',
      'CRON_SECRET da Vercel para /api/cron/whatsapp-automations'
    );
  END IF;
END $$;

-- 3. Job unico pg_cron a cada 5 minutos processando todos os saloes ativos em batch
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'multitenant_whatsapp_automations_5m') THEN
    PERFORM cron.unschedule('multitenant_whatsapp_automations_5m');
  END IF;
END $$;

SELECT cron.schedule(
  'multitenant_whatsapp_automations_5m',
  '*/5 * * * *',
  $$
  SELECT net.http_get(
    url := 'https://SUBSTITUA_PELO_SEU_DOMINIO.vercel.app/api/cron/whatsapp-automations',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (
        SELECT decrypted_secret
        FROM vault.decrypted_secrets
        WHERE name = 'multitenant_cron_secret'
        LIMIT 1
      )
    ),
    timeout_milliseconds := 10000
  );
  $$
);

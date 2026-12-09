-- =========================================================================
-- MIGRATION 001: CORE MULTI-TENANT SCHEMA & STRICT RLS
-- Plataforma SaaS Multi-Tenant White-Label
-- Idempotente: pode ser executada multiplas vezes com seguranca.
-- =========================================================================

BEGIN;

-- 1. Tabela mestre de Saloes (Tenants)
CREATE TABLE IF NOT EXISTS public.tenants (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  custom_domain TEXT UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'trial', 'suspended')),
  landing_folder TEXT NOT NULL DEFAULT '_default',
  evolution_instance TEXT UNIQUE,
  whatsapp_dispatch_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  seo_title TEXT,
  seo_description TEXT,
  seo_image_url TEXT,
  plan_price NUMERIC(10, 2) DEFAULT 100.00,
  billing_due_day INTEGER DEFAULT 10 CHECK (billing_due_day BETWEEN 1 AND 31),
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_tenants_slug_format CHECK (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    AND slug NOT IN ('superadmin', 'api', 'assets', 'tenants', 'styles', 'js', 's', 'admin', 'booking', 'agendar', '_default')
  ),
  CONSTRAINT chk_tenants_custom_domain_format CHECK (
    custom_domain IS NULL OR (
      custom_domain = LOWER(custom_domain)
      AND custom_domain !~ '[:/\s]'
    )
  )
);

-- 2. Configuracoes isoladas por Salao
CREATE TABLE IF NOT EXISTS public.tenant_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  studio_name TEXT NOT NULL DEFAULT 'Meu Studio',
  tagline TEXT DEFAULT 'Beleza, Cuidado e Bem-Estar',
  phone TEXT DEFAULT '',
  phone_formatted TEXT DEFAULT '',
  instagram TEXT DEFAULT '',
  address TEXT DEFAULT '',
  admin_pin TEXT NOT NULL,
  require_manual_approval BOOLEAN NOT NULL DEFAULT TRUE,
  pix_required BOOLEAN NOT NULL DEFAULT TRUE,
  pix_mode TEXT NOT NULL DEFAULT 'automatic' CHECK (pix_mode IN ('automatic', 'manual')),
  pix_type TEXT NOT NULL DEFAULT 'fixed' CHECK (pix_type IN ('fixed', 'percentage')),
  pix_amount NUMERIC(10, 2) NOT NULL DEFAULT 30.00,
  mercadopago_token TEXT NOT NULL DEFAULT '',
  mercadopago_webhook_secret TEXT NOT NULL DEFAULT '',
  pix_key TEXT NOT NULL DEFAULT '',
  pix_key_type TEXT NOT NULL DEFAULT 'Celular',
  pix_holder TEXT NOT NULL DEFAULT '',
  pix_bank TEXT NOT NULL DEFAULT '',
  pix_city TEXT NOT NULL DEFAULT 'SAO PAULO',
  reservation_hold_minutes INTEGER NOT NULL DEFAULT 15,
  buffer_minutes INTEGER NOT NULL DEFAULT 0,
  working_hours JSONB NOT NULL DEFAULT '{
    "0": { "active": false, "start": "08:00", "end": "18:00" },
    "1": { "active": false, "start": "08:00", "end": "18:00" },
    "2": { "active": true,  "start": "08:30", "end": "19:00", "lunchStart": "12:00", "lunchEnd": "13:00" },
    "3": { "active": true,  "start": "08:30", "end": "19:00", "lunchStart": "12:00", "lunchEnd": "13:00" },
    "4": { "active": true,  "start": "08:30", "end": "19:00", "lunchStart": "12:00", "lunchEnd": "13:00" },
    "5": { "active": true,  "start": "08:30", "end": "19:30", "lunchStart": "12:00", "lunchEnd": "13:00" },
    "6": { "active": true,  "start": "08:30", "end": "18:00", "lunchStart": "12:00", "lunchEnd": "13:00" }
  }'::jsonb,
  booking_rules JSONB NOT NULL DEFAULT '{
    "allowPayAtSalon": true,
    "allowDeposit": true,
    "allowFullPay": true,
    "maxBookingAdvanceDays": 30,
    "minBookingAdvanceHours": 2,
    "cancellationPolicyHours": 24,
    "delayToleranceMinutes": 15
  }'::jsonb,
  whatsapp_automations JSONB NOT NULL DEFAULT '{}'::jsonb,
  manual_transactions JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Estado de runtime isolado por Tenant (admin_security, worker_monitor, etc.)
CREATE TABLE IF NOT EXISTS public.tenant_runtime_state (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  state_key TEXT NOT NULL,
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, state_key)
);

-- 4. Estado de runtime global da plataforma (automation_lock, worker_monitor_global)
CREATE TABLE IF NOT EXISTS public.platform_runtime_state (
  state_key TEXT PRIMARY KEY,
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Categorias / Secoes do Catalogo
CREATE TABLE IF NOT EXISTS public.categories (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 1,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- 6. Profissionais da Equipe
CREATE TABLE IF NOT EXISTS public.staff (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  phone TEXT DEFAULT '',
  color TEXT DEFAULT '#1B3629',
  custom_hours_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  working_hours JSONB,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- 7. Servicos / Procedimentos / Pacotes / Adicionais
CREATE TABLE IF NOT EXISTS public.services (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  duration INTEGER NOT NULL DEFAULT 60,
  description TEXT DEFAULT '',
  image TEXT DEFAULT '',
  popular BOOLEAN NOT NULL DEFAULT FALSE,
  is_addon BOOLEAN NOT NULL DEFAULT FALSE,
  is_package BOOLEAN NOT NULL DEFAULT FALSE,
  sessions_count INTEGER NOT NULL DEFAULT 1,
  included_service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  payment_rule TEXT NOT NULL DEFAULT 'inherit',
  custom_deposit_type TEXT DEFAULT '',
  custom_deposit_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  maintenance_interval_days INTEGER NOT NULL DEFAULT 0,
  assigned_staff_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  date_range_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  start_date DATE,
  end_date DATE,
  advance_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  advance_days INTEGER NOT NULL DEFAULT 0,
  special_days_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  special_days_mode TEXT NOT NULL DEFAULT 'all',
  special_days_list JSONB NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb,
  special_days_start TEXT DEFAULT '08:30',
  special_days_end TEXT DEFAULT '19:00',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- 8. Agendamentos
CREATE TABLE IF NOT EXISTS public.appointments (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_phone TEXT NOT NULL,
  service_id TEXT,
  service_name TEXT NOT NULL,
  service_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  staff_id TEXT,
  staff_name TEXT NOT NULL DEFAULT '',
  addons JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  date DATE NOT NULL,
  time TEXT NOT NULL,
  duration INTEGER NOT NULL DEFAULT 60,
  status TEXT NOT NULL DEFAULT 'confirmed',
  pix_deposit_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  pix_status TEXT NOT NULL DEFAULT 'waived',
  pix_payment_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  chosen_payment_mode TEXT,
  pix_refunded BOOLEAN NOT NULL DEFAULT FALSE,
  pix_refunded_at TIMESTAMPTZ,
  notes TEXT DEFAULT '',
  has_previous_nails TEXT DEFAULT 'Não',
  is_package_session BOOLEAN NOT NULL DEFAULT FALSE,
  package_name TEXT DEFAULT '',
  reminder_sent BOOLEAN NOT NULL DEFAULT FALSE,
  reminder_sent_at TIMESTAMPTZ,
  maintenance_sent BOOLEAN NOT NULL DEFAULT FALSE,
  maintenance_sent_at TIMESTAMPTZ,
  followup_sent BOOLEAN NOT NULL DEFAULT FALSE,
  followup_sent_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT DEFAULT '',
  completed_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_appointments_service FOREIGN KEY (tenant_id, service_id)
    REFERENCES public.services(tenant_id, id) ON DELETE SET NULL (service_id),
  CONSTRAINT fk_appointments_staff FOREIGN KEY (tenant_id, staff_id)
    REFERENCES public.staff(tenant_id, id) ON DELETE SET NULL (staff_id)
);

-- 9. Bloqueios, Folgas e Horarios Extras ([EXTRA] / [SLOT_OFF])
CREATE TABLE IF NOT EXISTS public.blocks (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  date DATE NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  reason TEXT DEFAULT '',
  staff_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_blocks_staff FOREIGN KEY (tenant_id, staff_id)
    REFERENCES public.staff(tenant_id, id) ON DELETE SET NULL (staff_id)
);

-- 10. Pacotes de Clientes (Fidelidade / Sessoes)
CREATE TABLE IF NOT EXISTS public.client_packages (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_phone TEXT NOT NULL,
  client_phone_formatted TEXT DEFAULT '',
  service_id TEXT,
  package_name TEXT DEFAULT '',
  total_sessions INTEGER NOT NULL DEFAULT 4,
  used_sessions INTEGER NOT NULL DEFAULT 0,
  remaining_sessions INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'active',
  created_at_text TEXT DEFAULT '',
  expires_at_text TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_client_packages_service FOREIGN KEY (tenant_id, service_id)
    REFERENCES public.services(tenant_id, id) ON DELETE SET NULL (service_id)
);

-- =========================================================================
-- INDICES DE PERFORMANCE E ISOLAMENTO
-- =========================================================================
CREATE INDEX IF NOT EXISTS idx_tenants_custom_domain
  ON public.tenants (custom_domain)
  WHERE custom_domain IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tenants_status
  ON public.tenants (status);

CREATE INDEX IF NOT EXISTS idx_categories_tenant_order
  ON public.categories (tenant_id, display_order);

CREATE INDEX IF NOT EXISTS idx_services_tenant_active
  ON public.services (tenant_id, active);

CREATE INDEX IF NOT EXISTS idx_staff_tenant_active
  ON public.staff (tenant_id, active);

CREATE INDEX IF NOT EXISTS idx_appointments_tenant_date_staff
  ON public.appointments (tenant_id, date, staff_id);

CREATE INDEX IF NOT EXISTS idx_appointments_tenant_status
  ON public.appointments (tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_appointments_tenant_expires_pending
  ON public.appointments (tenant_id, expires_at)
  WHERE status = 'pending_pix';

CREATE INDEX IF NOT EXISTS idx_appointments_date_status
  ON public.appointments (date, status);

CREATE INDEX IF NOT EXISTS idx_blocks_tenant_date
  ON public.blocks (tenant_id, date);

CREATE INDEX IF NOT EXISTS idx_client_packages_tenant_phone
  ON public.client_packages (tenant_id, client_phone);

-- =========================================================================
-- BLINDAGEM RLS (ACESSO EXCLUSIVO VIA service_role NO BACKEND)
-- =========================================================================
DO $$
DECLARE
  tbl TEXT;
  pol RECORD;
  policy_name TEXT;
  target_tables TEXT[] := ARRAY[
    'tenants',
    'tenant_settings',
    'tenant_runtime_state',
    'platform_runtime_state',
    'categories',
    'staff',
    'services',
    'appointments',
    'blocks',
    'client_packages'
  ];
BEGIN
  FOREACH tbl IN ARRAY target_tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);

      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, tbl);
      END LOOP;

      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated;', tbl);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role;', tbl);

      policy_name := 'service_role_all_' || tbl;
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true);',
        policy_name,
        tbl
      );
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

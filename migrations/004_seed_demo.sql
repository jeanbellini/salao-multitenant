-- =========================================================================
-- MIGRATION 004: SEED OPCIONAL DO TENANT DE DEMONSTRACAO (studio-demo)
-- PIN inicial de demonstracao: 123456 (armazenado com hash scrypt)
-- Idempotente: seguro para re-execucao.
-- =========================================================================

BEGIN;

INSERT INTO public.tenants (
  id, slug, name, status, landing_folder, evolution_instance,
  whatsapp_dispatch_enabled, seo_title, seo_description, plan_price, billing_due_day, notes
)
VALUES (
  'tnt_studio_demo',
  'studio-demo',
  'Studio Demo Beleza',
  'active',
  'studio-demo',
  'studio-demo',
  TRUE,
  'Studio Demo Beleza | Agendamento Online',
  'Reserve seu horario online com praticidade, cuidado e atendimento personalizado.',
  100.00,
  10,
  'Tenant de demonstracao inicial'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.tenant_settings (
  tenant_id, studio_name, tagline, phone, phone_formatted, instagram, address,
  admin_pin, require_manual_approval, pix_required, pix_mode, pix_type, pix_amount,
  pix_key, pix_key_type, pix_holder, pix_bank, pix_city,
  reservation_hold_minutes, buffer_minutes
)
VALUES (
  'tnt_studio_demo',
  'Studio Demo Beleza',
  'Realcando sua beleza com cuidado e precisao',
  '5511999990000',
  '(11) 99999-0000',
  '@studiodemobeleza',
  'Rua Exemplo, 120 - Centro - Sao Paulo/SP',
  'scrypt$db615d328401de34032fa4e326744677$3d3c0e72dd8b6e8c8ef284f32213173e5fe40ff66ed6ebb42fdde9438b92a416363456f0f1ef5ac8f8b23029765dba92b3ebedde7dd57d84d814f81aa9ab721b',
  TRUE,
  TRUE,
  'manual',
  'fixed',
  30.00,
  '11999990000',
  'Celular',
  'Studio Demo Beleza',
  'Banco Demo',
  'SAO PAULO',
  15,
  15
)
ON CONFLICT (tenant_id) DO NOTHING;

INSERT INTO public.categories (tenant_id, id, name, display_order, active)
VALUES
  ('tnt_studio_demo', 'cat-demo-cilios', 'Cilios & Olhar', 1, TRUE),
  ('tnt_studio_demo', 'cat-demo-sobrancelha', 'Sobrancelhas', 2, TRUE),
  ('tnt_studio_demo', 'cat-demo-estetica', 'Estetica Facial', 3, TRUE),
  ('tnt_studio_demo', 'cat-demo-addons', 'Adicionais', 4, TRUE)
ON CONFLICT (tenant_id, id) DO NOTHING;

INSERT INTO public.staff (tenant_id, id, name, role, phone, color, custom_hours_enabled, active)
VALUES
  ('tnt_studio_demo', 'stf-demo-1', 'Marina Silva', 'Lash & Brow Designer', '(11) 99999-0001', '#7C5A46', FALSE, TRUE),
  ('tnt_studio_demo', 'stf-demo-2', 'Camila Rocha', 'Esteticista Especialista', '(11) 99999-0002', '#2E5A44', FALSE, TRUE)
ON CONFLICT (tenant_id, id) DO NOTHING;

INSERT INTO public.services (
  tenant_id, id, name, category, price, duration, description, image,
  popular, is_addon, is_package, sessions_count, maintenance_interval_days,
  assigned_staff_ids, active
)
VALUES
  (
    'tnt_studio_demo', 'srv-demo-1', 'Extensao de Cilios Volume Brasileiro', 'Cilios & Olhar',
    160.00, 120, 'Fios em formato Y com leveza, curvatura natural e alta durabilidade.',
    '', TRUE, FALSE, FALSE, 1, 20, '["stf-demo-1"]'::jsonb, TRUE
  ),
  (
    'tnt_studio_demo', 'srv-demo-2', 'Design de Sobrancelhas com Henna', 'Sobrancelhas',
    75.00, 45, 'Mapeamento geometrico personalizado com aplicacao de henna natural.',
    '', TRUE, FALSE, FALSE, 1, 0, '["stf-demo-1"]'::jsonb, TRUE
  ),
  (
    'tnt_studio_demo', 'srv-demo-3', 'Limpeza de Pele Revitalizante', 'Estetica Facial',
    150.00, 90, 'Higienizacao profunda, extracao suave e mascara calmante.',
    '', TRUE, FALSE, FALSE, 1, 30, '["stf-demo-2"]'::jsonb, TRUE
  ),
  (
    'tnt_studio_demo', 'srv-demo-4', 'Spa Labial Hidratante', 'Adicionais',
    35.00, 20, 'Esfoliacao e hidratacao intensiva durante o atendimento.',
    '', FALSE, TRUE, FALSE, 1, 0, '["stf-demo-1", "stf-demo-2"]'::jsonb, TRUE
  ),
  (
    'tnt_studio_demo', 'srv-demo-5', 'Pacote 4 Sessoes Limpeza & Glow', 'Estetica Facial',
    520.00, 90, 'Combo promocional com 4 sessoes mensais para cuidado continuo.',
    '', FALSE, FALSE, TRUE, 4, 0, '["stf-demo-2"]'::jsonb, TRUE
  )
ON CONFLICT (tenant_id, id) DO NOTHING;

COMMIT;

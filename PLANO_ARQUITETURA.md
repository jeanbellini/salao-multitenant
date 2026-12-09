# Plano de Arquitetura & Execução — `salao-multitenant`

> [!CAUTION]
> **REGRA DE OURO (SOMENTE LEITURA NA REFERÊNCIA):**
> O projeto `C:\Users\JeanGomesBellini\Downloads\projeto_salao_completo` (**Grace Bronze & Nail**) está em **PRODUÇÃO**. Ele deve ser tratado **estritamente como SOMENTE LEITURA**. **NUNCA** edite, mova, apague ou faça commits lá durante a construção deste novo projeto. Use-o apenas para consultar e portar a lógica de negócio para `C:\Users\JeanGomesBellini\Downloads\salao-multitenant`.

---

## 1. Visão Geral & Decisões de Produto

Este projeto implementa uma plataforma **SaaS Multi-Tenant White-Label** para salões de beleza, estética, cílios, sobrancelhas, unhas, bronzeamento e barbearias, no modelo **"Motor Único + Vitrine Sob Medida"**:

1. **Vitrine / Landing Page Sob Medida (Personalização Total):**
   - Cada cliente tem sua própria landing page criada sob medida pelo Antigravity (`tenants/<slug>/landing.html` + `public/tenants/<slug>/theme.css` e `public/tenants/<slug>/assets/`), permitindo layout, tipografia, paleta de cores, fotos e copy exclusivos — com aparência de site de agência feito sob encomenda.
   - Existe uma vitrine padrão (`tenants/_default/`) para que qualquer salão criado no `/superadmin` já funcione imediatamente antes mesmo da personalização.
2. **Motor Único Compartilhado (100% das funções do Grace Bronze & Nail preservadas):**
   - **Agendamento Online:** cálculo de horários (`computeSlots`), buffer entre atendimentos, horário de almoço, horários individuais por profissional, regras sazonais/dias especiais, abertura/fechamento manual de horários (`[EXTRA]` / `[SLOT_OFF]`) e bloqueios.
   - **PIX & Pagamentos:** PIX automático via Mercado Pago (com webhook isolado por tenant), expiração automática de reserva (`pending_pix`), pagamento no salão, sinal ou valor integral, fallback PIX manual e aprovação manual opcional.
   - **Painel Admin da Profissional (`#/admin`):** Agenda, CRM de clientes, Equipe, Serviços/Adicionais/Categorias (com **upload de fotos dos procedimentos salvo no Supabase Storage**), Pacotes/Fidelidade, Financeiro (incluindo lançamentos manuais), Exportação CSV, Configurações e aba WhatsApp (QR Code, Pairing Code, status, fila e templates).
   - **WhatsApp Resiliente:** Fila persistente no Supabase com RPCs atômicas (`FOR UPDATE SKIP LOCKED`), `pg_cron` único a cada 5 minutos disparando confirmações, lembretes, pós-atendimento e retorno/manutenção, além de alertas `ntfy`.
3. **Acesso Duplo:**
   - **Domínio próprio da cliente:** ex. `https://agendamento.studiomaria.com.br`
   - **Link por slug:** ex. `https://seusistema.vercel.app/s/studio-maria` (e `/s/studio-maria#/agendar`, `/s/studio-maria#/admin`)
4. **Painel `/superadmin` Privado:**
   - Gestão centralizada dos salões: criar cliente em 1 minuto, editar dados/domínio/instância/SEO, suspender/reativar inadimplentes com 1 clique e resetar PIN da profissional.

---

## 2. Os 9 Pontos Críticos de Engenharia (Lições da Auditoria)

A auditoria técnica do projeto de referência revelou 9 pontos obrigatórios para garantir isolamento real entre salões e escalabilidade na Vercel + Supabase + Docker:

1. **Separação de Mídias vs. Serverless Bundle:**
   - Imagens e CSS das vitrines ficam em `public/tenants/<slug>/assets/` e `public/tenants/<slug>/theme.css` (servidos pela **Edge CDN da Vercel**, peso zero na Serverless Function).
   - Apenas os HTMLs leves (`tenants/<slug>/landing.html`, ~15 KB) entram no `includeFiles` da função `api/index.js`.
2. **URLs Únicas por Tenant na API (Sem Vazamento de CDN):**
   - Rotas públicas com `Cache-Control: public, s-maxage=...` nunca podem depender apenas de headers como `X-Tenant-Slug`, pois a CDN da Vercel faz cache pela URL.
   - **Solução:** Todas as rotas de negócio usam o prefixo explícito **`/api/t/:slug/...`** (ex.: `/api/t/studio-maria/services`, `/api/t/studio-maria/slots`).
3. **Cache em Memória Particionado (`TenantLRU`):**
   - Proibido usar variáveis globais únicas (`memCache`, `securityAuthMemCache`, `recentlySentAutomations`).
   - Todo cache em memória deve ser indexado por `tenantId` (`Map<tenantId, Entry>`) com TTL e teto de entradas.
   - Em produção (`VERCEL=1` ou `SUPABASE_URL` configurada), **nunca** ler/escrever `database.json` local (fallback JSON local permitido apenas para `NODE_ENV=test`).
4. **Fim das "Linhas Mágicas" em `settings.working_hours`:**
   - No sistema antigo, `admin_security` e `worker_monitor_state` compartilhavam a tabela `settings` dentro da coluna `working_hours`.
   - **Solução:** Criar `tenant_settings` (`tenant_id` PK) com colunas JSONB próprias (`working_hours`, `booking_rules`, `whatsapp_automations`, `manual_transactions`) e `tenant_runtime_state` (`(tenant_id, state_key)` PK) para `admin_security`, `worker_monitor` e `automation_lock`.
5. **Chaves Primárias Compostas `(tenant_id, id)`:**
   - Todas as tabelas de negócio (`categories`, `services`, `staff`, `appointments`, `blocks`, `client_packages`) usam `PRIMARY KEY (tenant_id, id)` e Foreign Keys compostas (`FOREIGN KEY (tenant_id, staff_id) REFERENCES staff(tenant_id, id)`).
   - Isso permite IDs amigáveis/curtos por salão sem colisão e garante isolamento físico no PostgreSQL.
6. **Namespace no Navegador (`localStorage` / `sessionStorage`):**
   - Todas as chaves de sessão e tokens de agendamento no browser usam prefixo do salão: `mt:<slug>:admin_token`, `mt:<slug>:admin_expires`, `mt:<slug>:apt_tokens`. Abrir dois admins em abas diferentes no mesmo navegador não derruba a sessão do outro.
7. **Fotos dos Procedimentos no Supabase Storage:**
   - O frontend continua comprimindo a imagem no navegador (WebP <= 800px), mas o backend intercepta `data:image/...`, faz upload para o bucket `service-images` (`<tenant_id>/<service_id>-<hash>.webp`), remove a imagem anterior daquele serviço no Storage e grava apenas a URL pública da CDN em `services.image`.
8. **Automação de Retorno/Manutenção Universal:**
   - Remover o filtro hardcoded de unhas (`unha|fibra|gel|alongamento|molde`) presente na linha 2380 do `server.js` de referência.
   - Qualquer serviço com `maintenance_interval_days > 0` (independentemente do nicho: cílios, sobrancelha, cabelo, estética, barbearia ou unhas) dispara o lembrete de retorno no prazo configurado.
9. **Cron em Batch, Webhook Isolado e Worker Round-Robin:**
   - **Cron (`/api/cron/whatsapp-automations`):** executa no máximo **2 queries em batch** (tenants ativos + agendamentos da janela), processa em memória e insere na fila em lote — suporta dezenas/centenas de salões sem estourar o timeout da Vercel.
   - **Mercado Pago Webhook:** `external_reference = "<tenant_id>:<appointment_id>"` e `notification_url` com `?tenant=<tenant_id>` (ou `?slug=<slug>`). Valida `mercadopago_webhook_secret` do tenant (quando configurado) e consulta a API oficial usando o `mercadopago_token` daquele salão.
   - **Worker WhatsApp Único:** 1 container Docker executa loop **Round-Robin** entre todas as instâncias ativas (lotes curtos por instância para um salão com fila grande não atrasar o PIX de outro), com auto-criação opcional na Evolution API e alertas `ntfy` inteligentes (1 alerta global se o worker cair vs. alertas individuais por instância desconectada).

---

## 3. Estrutura Completa de Pastas (`salao-multitenant/`)

```text
salao-multitenant/
├── api/
│   └── index.js                         # Entrypoint Vercel Serverless (reexporta ../src/app)
├── src/
│   ├── app.js                           # Setup Express, segurança de paths, rotas SSR + API
│   ├── supabase.js                      # Cliente Supabase (service_role) + helper sb()
│   ├── cache.js                         # TenantLRU + invalidação por tenantId
│   ├── tenant-resolver.js               # Resolve tenant por :slug ou Host (custom_domain) + bloqueio suspended
│   ├── ssr-renderer.js                  # Monta landing.html + app-shell.html + SEO/OG + window.__TENANT__
│   ├── auth.js                          # PIN scrypt, lockout por (tenant_id, ip), HMAC token com tenantId + SuperAdmin auth
│   ├── storage.js                       # Upload/limpeza de imagens no Supabase Storage (service-images)
│   ├── slots.js                         # Motor computeSlots (portado integralmente + tenant_id)
│   ├── mercadopago.js                   # Criação PIX, polling, assinatura webhook e baixa atômica por tenant
│   ├── whatsapp.js                      # Enfileiramento, templates, automações em batch e monitor ntfy
│   └── routes/
│       ├── tenant-public.js             # /api/t/:slug/{settings,categories,services,staff,slots,appointments}
│       ├── tenant-admin.js              # /api/t/:slug/admin/*, CRUD catálogo, agenda, blocks, packages, whatsapp/*
│       ├── webhooks.js                  # /api/webhook/mercadopago & /api/cron/whatsapp-automations
│       └── superadmin.js                # /api/superadmin/* (CRUD tenants, suspender, resetar PIN, saúde worker)
├── public/
│   ├── app-shell.html                   # Shell compartilhado (#view-client, #view-admin, modais operacionais)
│   ├── superadmin.html                  # Interface privada de gestão de salões
│   ├── js/
│   │   ├── store.js                     # Cliente API dinâmico (window.__TENANT__.apiBase + namespace mt:<slug>:)
│   │   ├── app.js                       # Roteador SPA (#/home, #/agendar, #/admin) sem strings fixas
│   │   ├── booking.js                   # Funil de agendamento + PIX dinâmico
│   │   ├── admin.js                     # Painel Admin completo + upload de foto de serviço
│   │   ├── whatsapp-admin.js            # Controle de QR Code / Pairing Code / fila / templates
│   │   ├── superadmin.js                # Controlador UI do /superadmin
│   │   └── qrcode.js                    # Helper QR Code
│   ├── styles/
│   │   ├── main.css                     # Tokens base (sobrescritos pelo theme.css do tenant)
│   │   ├── home.css
│   │   ├── booking.css
│   │   └── admin.css
│   └── tenants/
│       ├── _default/
│       │   ├── theme.css
│       │   └── assets/                  # Logo/imagem placeholder padrão
│       └── studio-demo/
│           ├── theme.css
│           └── assets/
├── tenants/
│   ├── _default/
│   │   └── landing.html                 # Vitrine padrão funcional alimentada pelos dados do banco
│   └── studio-demo/
│       └── landing.html                 # Exemplo de vitrine sob medida
├── migrations/
│   ├── 001_multitenant_core.sql         # Tabelas core + PKs/FKs compostas + RLS
│   ├── 002_whatsapp_multitenant_queue.sql # Fila WhatsApp + heartbeat + comandos + RPCs com tenant_id
│   ├── 003_storage_and_cron.sql         # Bucket service-images + template pg_cron
│   └── 004_seed_demo.sql                # Seed opcional do tenant studio-demo para testes
├── queue-worker/
│   ├── index.js                         # Worker Node.js multi-instância (Round-Robin)
│   ├── package.json
│   ├── Dockerfile
│   ├── docker-compose.yml
│   └── .env.example
├── scripts/
│   └── test-multitenant-isolation.js    # Suíte de testes automatizados de isolamento e regressão
├── server.js                            # Entrypoint local (npm start)
├── vercel.json
├── package.json
├── .env.example
└── PLANO_ARQUITETURA.md                 # Este documento
```

---

## 4. Especificação do Banco de Dados (Supabase Único)

### 4.1 `migrations/001_multitenant_core.sql`

- **`public.tenants`**:
  - `id TEXT PRIMARY KEY` (ex.: `tnt_...` ou UUID)
  - `slug TEXT UNIQUE NOT NULL` (ex.: `studio-maria`, regex `^[a-z0-9-]+$`, reservando `superadmin`, `api`, `assets`, `tenants`)
  - `custom_domain TEXT UNIQUE` (ex.: `agendamento.studiomaria.com.br`, lowercase, sem protocolo)
  - `name TEXT NOT NULL`
  - `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'trial', 'suspended'))`
  - `landing_folder TEXT NOT NULL DEFAULT '_default'`
  - `evolution_instance TEXT UNIQUE`
  - `whatsapp_dispatch_enabled BOOLEAN NOT NULL DEFAULT TRUE`
  - `seo_title TEXT`, `seo_description TEXT`, `seo_image_url TEXT`
  - `plan_price NUMERIC DEFAULT 100.00`, `billing_due_day INTEGER DEFAULT 10`, `notes TEXT`
  - `created_at TIMESTAMPTZ DEFAULT NOW()`, `updated_at TIMESTAMPTZ DEFAULT NOW()`

- **`public.tenant_settings`** (`tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE`):
  - `studio_name`, `tagline`, `phone`, `phone_formatted`, `instagram`, `address`
  - `admin_pin TEXT NOT NULL` (hash `scrypt` gerado no provisionamento)
  - `require_manual_approval BOOLEAN DEFAULT TRUE`
  - `pix_required BOOLEAN DEFAULT TRUE`, `pix_mode TEXT DEFAULT 'automatic'`, `pix_type TEXT DEFAULT 'fixed'`, `pix_amount NUMERIC DEFAULT 30.00`
  - `mercadopago_token TEXT DEFAULT ''`, `mercadopago_webhook_secret TEXT DEFAULT ''`
  - `pix_key TEXT DEFAULT ''`, `pix_key_type TEXT DEFAULT 'Celular'`, `pix_holder TEXT DEFAULT ''`, `pix_bank TEXT DEFAULT ''`, `pix_city TEXT DEFAULT 'SAO PAULO'`
  - `reservation_hold_minutes INTEGER DEFAULT 15`, `buffer_minutes INTEGER DEFAULT 0`
  - `working_hours JSONB`, `booking_rules JSONB`, `whatsapp_automations JSONB`, `manual_transactions JSONB`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`

- **`public.tenant_runtime_state`**:
  - `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`
  - `state_key TEXT NOT NULL` (`'admin_security'`, `'worker_monitor'`, `'automation_lock'`)
  - `state JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `version INTEGER NOT NULL DEFAULT 0`
  - `updated_at TIMESTAMPTZ DEFAULT NOW()`
  - `PRIMARY KEY (tenant_id, state_key)`

- **Tabelas de Negócio com `PRIMARY KEY (tenant_id, id)` e FKs Compostas:**
  - `public.categories` (`tenant_id`, `id`, `name`, `display_order`, `active`, `created_at`)
  - `public.staff` (`tenant_id`, `id`, `name`, `role`, `phone`, `color`, `custom_hours_enabled`, `working_hours`, `active`, `created_at`)
  - `public.services` (`tenant_id`, `id`, `name`, `category`, `price`, `duration`, `description`, `image`, `popular`, `is_addon`, `is_package`, `sessions_count`, `included_service_ids JSONB`, `payment_rule`, `custom_deposit_type`, `custom_deposit_amount`, `maintenance_interval_days`, `assigned_staff_ids JSONB`, `date_range_enabled`, `start_date`, `end_date`, `advance_enabled`, `advance_days`, `special_days_enabled`, `special_days_mode`, `special_days_list JSONB`, `special_days_start`, `special_days_end`, `active`, `created_at`)
  - `public.appointments` (`tenant_id`, `id`, `client_name`, `client_phone`, `service_id`, `service_name`, `service_price`, `staff_id`, `staff_name`, `addons JSONB`, `total_price`, `date`, `time`, `duration`, `status`, `pix_deposit_amount`, `pix_status`, `pix_payment_data JSONB`, `notes`, `has_previous_nails`, `reminder_sent`, `maintenance_sent`, `followup_sent`, `completed_at`, `paid_at`, `expires_at`, `created_at`; FKs compostas opcionais/SET NULL para `services` e `staff`)
  - `public.blocks` (`tenant_id`, `id`, `date`, `start_time`, `end_time`, `reason`, `staff_id`, `created_at`)
  - `public.client_packages` (`tenant_id`, `id`, `client_name`, `client_phone`, `client_phone_formatted`, `service_id`, `package_name`, `total_sessions`, `used_sessions`, `remaining_sessions`, `status`, `created_at_text`, `expires_at_text`, `notes`, `history JSONB`, `created_at`)

- **Índices obrigatórios:**
  - `idx_appointments_tenant_date_staff ON appointments(tenant_id, date, staff_id)`
  - `idx_appointments_tenant_status ON appointments(tenant_id, status)`
  - `idx_blocks_tenant_date ON blocks(tenant_id, date)`
  - `idx_client_packages_tenant_phone ON client_packages(tenant_id, client_phone)`
  - `idx_tenants_custom_domain ON tenants(custom_domain) WHERE custom_domain IS NOT NULL`

- **Segurança RLS:**
  - `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` em todas as tabelas.
  - `REVOKE ALL ... FROM PUBLIC, anon, authenticated` e `GRANT ... TO service_role` + `CREATE POLICY service_role_all_* FOR ALL TO service_role USING (true) WITH CHECK (true)`.

### 4.2 `migrations/002_whatsapp_multitenant_queue.sql`
- `whatsapp_message_queue` com `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE` e `dedup_key TEXT` (unique por `(tenant_id, dedup_key)`).
- `whatsapp_worker_state` com `instance_name TEXT PRIMARY KEY` + `tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL`.
- `whatsapp_worker_commands` com `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE` e `instance_name TEXT NOT NULL`.
- RPCs atômicas (`claim_whatsapp_queue_messages`, `claim_whatsapp_worker_command`, `expire_whatsapp_queue_messages`, `cancel_whatsapp_queue_for_appointment`) atualizadas para operar por `p_instance_name` e `p_tenant_id`, mantendo `SET search_path = public, pg_temp` e `GRANT EXECUTE ... TO service_role` exclusivo.

### 4.3 `migrations/003_storage_and_cron.sql`
- Criação idempotente do bucket `service-images` (`public = true`, `file_size_limit = 2097152`, `allowed_mime_types = ['image/webp','image/jpeg','image/png']`).
- Policy de leitura pública apenas em `storage.objects` para `bucket_id = 'service-images'`; escrita/exclusão exclusiva via `service_role`.
- Job `pg_cron` único (`multitenant_whatsapp_automations_5m`) usando `vault.secrets` (`multitenant_cron_secret`) chamando `GET https://<DOMINIO_PRINCIPAL>/api/cron/whatsapp-automations` a cada 5 minutos.

---

## 5. Contrato de SSR, Roteamento e Segurança

### 5.1 Resolução do Tenant (`src/tenant-resolver.js`)
1. Se rota for `/s/:slug`, `/s/:slug/*` ou `/api/t/:slug/*` → busca tenant pelo `slug` (cache LRU de 60s).
2. Caso contrário, verifica `req.hostname` (removendo `:porta` e `www.` opcional) contra `tenants.custom_domain`.
3. Se `req.path` for `/superadmin` ou `/api/superadmin/*` → pula resolução de tenant e segue para auth de Super-Admin.
4. Se tenant não existir → `404` com página amigável.
5. Se `tenant.status === 'suspended'` → retorna página HTML elegante ("Atendimento temporariamente indisponível") nas rotas web, e `403 { ok: false, code: 'TENANT_SUSPENDED' }` nas rotas de API.

### 5.2 Renderização SSR (`src/ssr-renderer.js`)
Ao servir `GET /` (em domínio próprio) ou `GET /s/:slug`:
1. Lê `tenants/<landing_folder>/landing.html` (fallback para `tenants/_default/landing.html`) e `public/app-shell.html`.
2. Injeta:
   - `<link rel="stylesheet" href="/tenants/<landing_folder>/theme.css">`
   - Metatags dinâmicas: `<title>`, `og:title`, `og:description`, `og:image`, `og:url`.
   - Substitui `{{TENANT_ASSETS}}` → `/tenants/<landing_folder>/assets`.
   - Substitui `{{TENANT_BASE}}` → `""` (se domínio próprio) ou `"/s/<slug>"` (se via slug).
   - Injeta no `<head>`:
     ```html
     <script>
       window.__TENANT__ = {
         id: "...",
         slug: "...",
         name: "...",
         basePath: "/s/studio-maria", // ou "" em domínio próprio
         apiBase: "/api/t/studio-maria",
         storagePrefix: "mt:studio-maria:"
       };
     </script>
     ```

### 5.3 Sessão Admin Vinculada ao Tenant (`src/auth.js`)
- Payload do token HMAC-SHA256: `${tenantId}.${issuedAt}.${expiresAt}.${nonce}.${sig}`.
- `requireAdminAuth` valida assinatura, expiração, `minValidIssuedAt` daquele `tenantId` em `tenant_runtime_state` **e confirma `tokenTenantId === req.tenant.id`**. Um token de um salão **nunca** funciona em outro.

---

## 6. Roteiro Detalhado de Execução (6 Etapas)

### Etapa 1 — Fundação e Migrations SQL
- Inicializar `package.json`, `.env.example`, `.gitignore`, `vercel.json`.
- Criar `migrations/001_multitenant_core.sql`, `002_whatsapp_multitenant_queue.sql`, `003_storage_and_cron.sql` e `004_seed_demo.sql`.
- **Critério de conclusão:** `vercel.json` válido e migrations SQL idempotentes revisadas sem referências fixas à Grace.

### Etapa 2 — Backend Modular Multi-Tenant
- Portar toda a lógica de `projeto_salao_completo/server.js` dividindo nos módulos de `src/`.
- Implementar `src/storage.js` para upload/deleção de imagens de serviços no Supabase Storage.
- Implementar `src/mercadopago.js` com `external_reference` e `notification_url` por tenant.
- Implementar `src/whatsapp.js` com automações em batch (incluindo regra universal de `maintenance_interval_days > 0`).
- Implementar `src/routes/superadmin.js` (CRUD de tenants, suspensão/reativação, reset de PIN, saúde das instâncias).
- **Critério de conclusão:** Servidor sobe localmente (`node server.js`), todas as rotas respondem e passam na checagem de sintaxe/inicialização.

### Etapa 3 — Frontend Compartilhado + Vitrines (`_default` e `studio-demo`)
- Extrair `public/app-shell.html` do `index.html` de referência removendo 100% das strings hardcoded da Grace.
- Adaptar `public/js/store.js`, `app.js`, `booking.js`, `admin.js`, `whatsapp-admin.js` e `qrcode.js` para usar `window.__TENANT__`.
- Criar `tenants/_default/landing.html` + `public/tenants/_default/theme.css` (vitrine limpa e responsiva alimentada pela API `/api/t/:slug/settings` e `/services`).
- Criar `tenants/studio-demo/landing.html` + `public/tenants/studio-demo/theme.css` demonstrando uma vitrine exclusiva personalizada.
- **Critério de conclusão:** Fluxo completo (Home -> Agendamento -> PIX -> Admin) funciona via `/s/studio-demo` sem erros de console nem referências à Grace.

### Etapa 4 — Painel Privado `/superadmin`
- Criar `public/superadmin.html` e `public/js/superadmin.js`.
- Login com `SUPERADMIN_SECRET`, listagem de salões, modal de criação rápida (já provisionando `tenants` + `tenant_settings` + categorias iniciais), botão de suspender/reativar, editar domínio/SEO/instância e resetar PIN da cliente.
- **Critério de conclusão:** Criar um novo salão pelo `/superadmin` e acessar `/s/<novo-slug>` imediatamente funcionando.

### Etapa 5 — `queue-worker` Multi-Instância (Docker Único)
- Adaptar `queue-worker/index.js` a partir de `implantacao-servidor-grace/queue-worker/index.js`:
  - Sincroniza `tenants` ativos a cada 30s.
  - Loop **Round-Robin** por instância ativa (comandos admin + lote curto de fila + heartbeat individual em `whatsapp_worker_state`).
  - Auto-criação opcional da instância na Evolution API (`EVOLUTION_AUTO_CREATE_INSTANCE=true`).
  - Journal local anti-duplicidade particionado por instância.
- **Critério de conclusão:** Worker inicializa com `Dockerfile` e `docker-compose.yml` limpos, processando múltiplas instâncias sem bloqueio cruzado.

### Etapa 6 — Suíte de Testes Automatizados de Isolamento
- Criar `scripts/test-multitenant-isolation.js` cobrindo:
  1. Criação de 2 tenants (`salao-a` e `salao-b`) e verificação de isolamento de catálogo, profissionais, slots, agendamentos, bloqueios e pacotes.
  2. Tentativa de uso do token Admin de `salao-a` nas rotas de `salao-b` → deve retornar `401`.
  3. Suspensão de `salao-b` via Super-Admin → rotas de `salao-b` retornam `403 TENANT_SUSPENDED` enquanto `salao-a` continua normal.
  4. Reset de PIN de `salao-b` pelo Super-Admin e login com o novo PIN.
  5. Fluxo completo de agendamento + webhook PIX isolado + enfileiramento WhatsApp com `instance_name` correto.
- **Critério de conclusão:** 100% dos testes passando com exit code `0`.

---

## 7. Fluxo Operacional para Cada Nova Cliente (R\$ 100/mês)

1. **Cadastro (1 min):** Acessar `/superadmin` -> *Novo Salão* -> preencher nome, `slug`, instância WhatsApp e PIN inicial. (O link `/s/<slug>` já funciona na hora com a vitrine `_default`).
2. **Instância WhatsApp (1 min):** Criar a instância com o mesmo nome na Evolution API do servidor doméstico.
3. **Vitrine Personalizada (10–20 min, opcional):** Abrir `salao-multitenant` no Antigravity, colocar logo/fotos da cliente em `public/tenants/<slug>/assets/` e gerar `tenants/<slug>/landing.html` + `public/tenants/<slug>/theme.css` -> `git push`.
4. **Entrega à Cliente:** A cliente acessa `/s/<slug>#/admin`, troca o PIN, cadastra serviços com fotos (salvas no Supabase Storage), cola seu token do Mercado Pago e lê o QR Code do WhatsApp no próprio painel.
5. **Domínio Próprio (opcional, 3 min):** Adicionar o domínio na Vercel e preencher `custom_domain` no `/superadmin`.

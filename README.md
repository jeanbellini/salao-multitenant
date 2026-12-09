# Salao Multi-Tenant SaaS

Plataforma SaaS White-Label Multi-Tenant para salões de beleza, estética, cílios, sobrancelhas, unhas, bronzeamento e barbearias.

## URLs de Produção

- **Vitrine Demo:** https://salao-multitenant.vercel.app/s/studio-demo
- **Agendamento Demo:** https://salao-multitenant.vercel.app/s/studio-demo#/agendar
- **Painel Admin do Salão Demo:** https://salao-multitenant.vercel.app/s/studio-demo#/admin *(PIN padrão: `123456`)*
- **Painel Super-Admin:** https://salao-multitenant.vercel.app/superadmin *(autenticação via `SUPERADMIN_SECRET`)*
- **Healthcheck:** https://salao-multitenant.vercel.app/api/health

## Arquitetura

- **Backend & SSR (`src/`, `api/index.js`):** Express 5 serverless na Vercel com resolução de tenant por slug (`/s/:slug`, `/api/t/:slug/*`) ou domínio customizado (`Host`), sessões HMAC vinculadas por tenant, pagamentos Mercado Pago por tenant e Storage público `service-images`.
- **Banco & Segurança (`migrations/`):** PostgreSQL no Supabase com chaves primárias compostas `(tenant_id, id)`, RLS estrito (`service_role` apenas), segredo de cron no Supabase Vault e job único `pg_cron` (`multitenant_whatsapp_automations_5m`) executando a cada 5 minutos.
- **Frontend Compartilhado + Vitrines (`public/`, `tenants/`):** App shell único (`public/app-shell.html`) para agendamento e administração, combinado com vitrines exclusivas por salão (`tenants/<slug>/landing.html` + `public/tenants/<slug>/theme.css`, com fallback para `tenants/_default/`).
- **Worker WhatsApp (`queue-worker/`):** Container Docker único com processamento Round-Robin entre todos os salões ativos, diário local anti-duplicação, heartbeats e healthcheck HTTP na porta `8091`.

## Conectar ao GitHub (Deploy Automático na Vercel)

1. Crie um repositório privado no GitHub (ex.: `jeanbellini/salao-multitenant`).
2. Envie a branch `main` local:
   ```bash
   git remote add origin https://github.com/jeanbellini/salao-multitenant.git
   git push -u origin main
   ```
3. No painel da Vercel (**Project Settings → Git**), conecte o repositório `jeanbellini/salao-multitenant` para habilitar deploys automáticos a cada `git push`.

## Subir o Worker Docker de WhatsApp (`queue-worker`)

1. Copie a pasta `queue-worker/` para o servidor Linux onde roda a Evolution API.
2. Edite `queue-worker/.env` (baseado em `queue-worker/.env.example`), preenchendo `EVOLUTION_API_KEY` e alterando `QUEUE_DISPATCH_ENABLED=true`.
3. Suba o serviço na rede `servidor_net`:
   ```bash
   cd queue-worker
   docker compose up -d --build
   ```
4. Valide o healthcheck local:
   ```bash
   curl http://127.0.0.1:8091/health
   ```

## Onboarding de um Novo Salão

1. Acesse `/superadmin` e crie o tenant (slug, nome, PIN inicial e pasta de vitrine).
2. *(Opcional)* Para domínio próprio (ex.: `studiomaria.com.br`), adicione o domínio em **Project Settings → Domains** na Vercel e aponte o DNS.
3. *(Opcional)* Para vitrine exclusiva, crie `tenants/<slug>/landing.html` e `public/tenants/<slug>/theme.css`.
4. No painel `/s/<slug>#/admin`, cadastre serviços, profissionais, conecte o WhatsApp via QR Code e configure as credenciais do Mercado Pago do salão.

## Desenvolvimento Local e Testes

```bash
npm install
npm start
npm run test:isolation
```

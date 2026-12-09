const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { supabase, isTestMode } = require('./supabase');
const { createSlugResolver, resolveTenantByHost } = require('./tenant-resolver');
const { renderTenantSsr } = require('./ssr-renderer');
const tenantPublicRoutes = require('./routes/tenant-public');
const tenantAdminRoutes = require('./routes/tenant-admin');
const webhookRoutes = require('./routes/webhooks');
const superAdminRoutes = require('./routes/superadmin');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const app = express();
app.set('trust proxy', 1);

app.use(cors());
app.use(express.json({ limit: '6mb' }));
app.use(express.urlencoded({ extended: true, limit: '6mb' }));

// Proteger dotfiles, código-fonte, migrations e scripts contra acesso estático
app.use((req, res, next) => {
  const reqPath = (req.path || '').toLowerCase();
  if (reqPath.includes('/.') || reqPath.startsWith('.')) {
    return res.status(403).send('Acesso proibido.');
  }

  const forbiddenFiles = [
    '/server.js',
    '/database.json',
    '/package.json',
    '/package-lock.json',
    '/vercel.json',
    '/readme.md',
    '/plano_arquitetura.md'
  ];
  const forbiddenPrefixes = ['/src/', '/migrations/', '/scripts/', '/queue-worker/', '/api/index'];

  if (
    forbiddenFiles.some((file) => reqPath === file || reqPath.endsWith(file)) ||
    forbiddenPrefixes.some((prefix) => reqPath === prefix.slice(0, -1) || reqPath.startsWith(prefix))
  ) {
    return res.status(403).send('Acesso proibido.');
  }

  return next();
});

// Arquivos estáticos compartilhados e assets por tenant (servidos pela CDN da Vercel)
app.use('/styles', express.static(path.join(PUBLIC_DIR, 'styles')));
app.use('/js', express.static(path.join(PUBLIC_DIR, 'js')));
app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets')));
app.use('/tenants', express.static(path.join(PUBLIC_DIR, 'tenants')));

// Healthcheck da plataforma
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'salao-multitenant',
    supabaseConfigured: Boolean(supabase),
    testMode: isTestMode,
    timestamp: new Date().toISOString()
  });
});

// Rotas de Webhooks & Cron globais
app.use('/api', webhookRoutes);

// Rotas privadas do Super-Admin
app.use('/api/superadmin', superAdminRoutes);

// Rotas da API isoladas por Tenant (/api/t/:slug/*)
const resolveApiSlug = createSlugResolver({ isApi: true });
app.use('/api/t/:slug', resolveApiSlug, tenantPublicRoutes, tenantAdminRoutes);

// Painel Web Super-Admin
app.get('/superadmin', (req, res) => {
  const superAdminHtml = path.join(PUBLIC_DIR, 'superadmin.html');
  if (fs.existsSync(superAdminHtml)) {
    return res.sendFile(superAdminHtml);
  }
  return res.status(200).send('<h1>Super-Admin</h1><p>Interface em construção (Etapa 4).</p>');
});

// Rotas SSR por Slug (/s/:slug)
const resolveWebSlug = createSlugResolver({ isApi: false });
app.get('/s/:slug', resolveWebSlug, renderTenantSsr);
app.get('/s/:slug/admin', (req, res) => res.redirect(`/s/${encodeURIComponent(req.params.slug)}#/admin`));
app.get('/s/:slug/agendar', (req, res) => res.redirect(`/s/${encodeURIComponent(req.params.slug)}#/agendar`));
app.get('/s/:slug/booking', (req, res) => res.redirect(`/s/${encodeURIComponent(req.params.slug)}#/agendar`));

// Atalhos SPA em domínio próprio
app.get('/admin', (req, res) => res.redirect('/#/admin'));
app.get('/agendar', (req, res) => res.redirect('/#/agendar'));
app.get('/booking', (req, res) => res.redirect('/#/agendar'));

// Rota raiz via Domínio Customizado (Host)
app.get('/', resolveTenantByHost, renderTenantSsr);

// Middleware Global de Tratamento de Erros
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({
      ok: false,
      error: 'A imagem ou os dados enviados ultrapassam o limite de tamanho suportado (6MB).'
    });
  }
  console.error('[Global Error Handler]:', err);
  const status = Number(err?.status || err?.statusCode) || 500;
  return res.status(status).json({
    ok: false,
    error: err?.message || 'Ocorreu um erro interno no servidor.',
    code: err?.code || undefined
  });
});

module.exports = app;

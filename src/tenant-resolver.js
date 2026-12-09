const { getTenantBySlug, getTenantByDomain } = require('./data-access');
const { escapeHtml } = require('./utils');

function renderStatusHtmlPage({ title, heading, message, statusCode = 404 }) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #faf8f5;
      color: #1f2421;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      max-width: 460px;
      width: 100%;
      background: #ffffff;
      border: 1px solid rgba(0, 0, 0, 0.08);
      border-radius: 20px;
      padding: 36px 28px;
      text-align: center;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.06);
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #6b5b4e;
      background: #f3eee8;
      padding: 6px 12px;
      border-radius: 999px;
      margin-bottom: 16px;
    }
    h1 { font-size: 22px; font-weight: 700; margin-bottom: 10px; color: #171a18; }
    p { font-size: 15px; line-height: 1.55; color: #555b56; }
  </style>
</head>
<body>
  <main class="card" role="main" data-status="${statusCode}">
    <div class="badge">${statusCode === 403 ? 'Indisponível' : 'Não encontrado'}</div>
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(message)}</p>
  </main>
</body>
</html>`;
}

function sendNotFound(req, res, isApi) {
  if (isApi) {
    return res.status(404).json({ ok: false, code: 'TENANT_NOT_FOUND', error: 'Salão não encontrado.' });
  }
  return res.status(404).send(
    renderStatusHtmlPage({
      title: 'Página não encontrada',
      heading: 'Salão não encontrado',
      message: 'Verifique o endereço acessado. O link pode estar incorreto ou o espaço não está mais ativo.',
      statusCode: 404
    })
  );
}

function sendSuspended(req, res, tenant, isApi) {
  if (isApi) {
    return res.status(403).json({
      ok: false,
      code: 'TENANT_SUSPENDED',
      error: 'Atendimento temporariamente indisponível para este estabelecimento.'
    });
  }
  return res.status(403).send(
    renderStatusHtmlPage({
      title: `${tenant?.name || 'Atendimento'} — Indisponível`,
      heading: 'Atendimento temporariamente indisponível',
      message: 'O agendamento online deste espaço está temporariamente pausado. Entre em contato diretamente com o estabelecimento.',
      statusCode: 403
    })
  );
}

function createSlugResolver({ isApi = true } = {}) {
  return async function resolveTenantBySlugParam(req, res, next) {
    try {
      const slug = String(req.params?.slug || '').trim().toLowerCase();
      if (!slug) {
        return sendNotFound(req, res, isApi);
      }
      const tenant = await getTenantBySlug(slug);
      if (!tenant) {
        return sendNotFound(req, res, isApi);
      }
      if (tenant.status === 'suspended') {
        return sendSuspended(req, res, tenant, isApi);
      }
      req.tenant = tenant;
      req.tenantAccessMode = 'slug';
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

async function resolveTenantByHost(req, res, next) {
  try {
    const rawHost = String(req.headers?.['x-forwarded-host'] || req.hostname || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase()
      .replace(/:\d+$/, '')
      .replace(/^www\./, '');

    if (!rawHost) {
      return sendNotFound(req, res, false);
    }

    const tenant = await getTenantByDomain(rawHost);
    if (!tenant) {
      return sendNotFound(req, res, false);
    }
    if (tenant.status === 'suspended') {
      return sendSuspended(req, res, tenant, false);
    }

    req.tenant = tenant;
    req.tenantAccessMode = 'domain';
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createSlugResolver,
  resolveTenantByHost,
  renderStatusHtmlPage
};

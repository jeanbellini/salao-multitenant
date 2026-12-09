const fs = require('fs');
const path = require('path');
const { getTenantSettingsInternal } = require('./data-access');
const { escapeHtml, safeJsonForScript, sanitizeLandingFolder, getTenantPublicUrl } = require('./utils');

const PROJECT_ROOT = path.resolve(__dirname, '..');

function loadTenantLandingHtml(landingFolder) {
  const safeFolder = sanitizeLandingFolder(landingFolder);
  const candidates = [
    path.join(PROJECT_ROOT, 'tenants', safeFolder, 'landing.html'),
    path.join(PROJECT_ROOT, 'tenants', '_default', 'landing.html')
  ];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return {
        html: fs.readFileSync(filePath, 'utf8'),
        folderUsed: filePath.includes(`${path.sep}${safeFolder}${path.sep}`) ? safeFolder : '_default'
      };
    }
  }

  return {
    folderUsed: '_default',
    html: `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{{SEO_TITLE}}</title>
</head>
<body>
  <main id="landing-root" style="font-family:system-ui,sans-serif;max-width:720px;margin:64px auto;padding:24px;text-align:center;">
    <h1>{{STUDIO_NAME}}</h1>
    <p>{{SEO_DESCRIPTION}}</p>
    <p style="margin-top:20px;"><a href="{{TENANT_BASE}}#/agendar">Agendar Horário</a> · <a href="{{TENANT_BASE}}#/admin">Painel Admin</a></p>
  </main>
</body>
</html>`
  };
}

function loadAppShellHtml() {
  const shellPath = path.join(PROJECT_ROOT, 'public', 'app-shell.html');
  if (fs.existsSync(shellPath)) {
    return fs.readFileSync(shellPath, 'utf8');
  }
  return '<div id="app-shell-root"></div>';
}

async function renderTenantSsr(req, res) {
  const tenant = req.tenant;
  const settings = await getTenantSettingsInternal(tenant.id);
  const { html: rawLanding, folderUsed } = loadTenantLandingHtml(tenant.landingFolder);
  const appShell = loadAppShellHtml();

  const basePath = req.tenantAccessMode === 'domain' ? '' : `/s/${tenant.slug}`;
  const apiBase = `/api/t/${tenant.slug}`;
  const storagePrefix = `mt:${tenant.slug}:`;
  const assetsBase = `/tenants/${folderUsed}/assets`;
  const themeCssHref = `/tenants/${folderUsed}/theme.css`;

  const seoTitle = tenant.seoTitle || `${settings?.studioName || tenant.name} | Agendamento Online`;
  const seoDesc = tenant.seoDescription || settings?.tagline || 'Agende seu horário online com praticidade.';
  const seoImg = tenant.seoImageUrl || '';
  const publicUrl = getTenantPublicUrl(tenant, req);

  const tenantBootstrap = {
    id: tenant.id,
    slug: tenant.slug,
    name: settings?.studioName || tenant.name,
    basePath,
    apiBase,
    storagePrefix,
    assetsBase,
    landingFolder: folderUsed
  };

  const headInjection = `
  <title>${escapeHtml(seoTitle)}</title>
  <meta name="description" content="${escapeHtml(seoDesc)}" />
  <meta property="og:title" content="${escapeHtml(seoTitle)}" />
  <meta property="og:description" content="${escapeHtml(seoDesc)}" />
  ${seoImg ? `<meta property="og:image" content="${escapeHtml(seoImg)}" />` : ''}
  ${publicUrl ? `<meta property="og:url" content="${escapeHtml(publicUrl)}" />` : ''}
  <link rel="stylesheet" href="/styles/main.css" />
  <link rel="stylesheet" href="/styles/booking.css" />
  <link rel="stylesheet" href="/styles/admin.css" />
  <link rel="stylesheet" href="${escapeHtml(themeCssHref)}" />
  <script>window.__TENANT__ = ${safeJsonForScript(tenantBootstrap)};</script>`;

  let rendered = rawLanding
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/\{\{TENANT_ASSETS\}\}/g, assetsBase)
    .replace(/\{\{TENANT_BASE\}\}/g, basePath)
    .replace(/\{\{STUDIO_NAME\}\}/g, escapeHtml(settings?.studioName || tenant.name))
    .replace(/\{\{SEO_TITLE\}\}/g, escapeHtml(seoTitle))
    .replace(/\{\{SEO_DESCRIPTION\}\}/g, escapeHtml(seoDesc));

  if (/<\/head>/i.test(rendered)) {
    rendered = rendered.replace(/<\/head>/i, `${headInjection}\n</head>`);
  } else {
    rendered = `${headInjection}\n${rendered}`;
  }

  if (rendered.includes('{{APP_SHELL}}')) {
    rendered = rendered.replace('{{APP_SHELL}}', appShell);
  } else if (/<\/body>/i.test(rendered)) {
    rendered = rendered.replace(/<\/body>/i, `${appShell}\n</body>`);
  } else {
    rendered += `\n${appShell}`;
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).send(rendered);
}

module.exports = {
  renderTenantSsr
};

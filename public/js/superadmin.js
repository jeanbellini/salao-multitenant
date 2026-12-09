(function (window) {
  const TOKEN_KEY = 'mt_superadmin_token';

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMoney(val) {
    return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function slugify(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50);
  }

  class SuperAdminApp {
    constructor() {
      this.tenants = [];
      this.healthByTenantId = new Map();
      this.statusFilter = 'all';
      this.searchTerm = '';
      this.slugEditedManually = false;
    }

    getToken() {
      try {
        return sessionStorage.getItem(TOKEN_KEY) || '';
      } catch (_) {
        return '';
      }
    }

    setToken(token) {
      try {
        if (token) sessionStorage.setItem(TOKEN_KEY, token);
        else sessionStorage.removeItem(TOKEN_KEY);
      } catch (_) {}
    }

    toast(message, type = 'info') {
      const container = document.getElementById('sa-toast-container');
      if (!container) return;
      const el = document.createElement('div');
      el.className = `toast-item ${type}`;
      el.textContent = message;
      container.appendChild(el);
      setTimeout(() => el.remove(), 3500);
    }

    async api(path, options = {}) {
      const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
      const token = this.getToken();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(`/api/superadmin${path}`, { ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && path !== '/login') {
        this.setToken('');
        this.showLogin();
        throw new Error(data.error || 'Sessão expirada.');
      }
      if (!res.ok) {
        throw new Error(data.error || data.message || `Erro HTTP ${res.status}`);
      }
      return data;
    }

    showLogin() {
      document.getElementById('sa-login-view')?.classList.remove('hidden');
      document.getElementById('sa-dashboard-view')?.classList.add('hidden');
    }

    showDashboard() {
      document.getElementById('sa-login-view')?.classList.add('hidden');
      document.getElementById('sa-dashboard-view')?.classList.remove('hidden');
    }

    async init() {
      this.bindEvents();
      const token = this.getToken();
      if (!token) {
        this.showLogin();
        return;
      }
      try {
        const res = await this.api('/session');
        if (res.authenticated) {
          this.showDashboard();
          await this.loadData();
        } else {
          this.showLogin();
        }
      } catch (_) {
        this.showLogin();
      }
    }

    bindEvents() {
      const secretInput = document.getElementById('sa-secret-input');
      document.getElementById('sa-toggle-secret')?.addEventListener('click', () => {
        if (!secretInput) return;
        secretInput.type = secretInput.type === 'password' ? 'text' : 'password';
      });

      document.getElementById('sa-login-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = document.getElementById('sa-login-error');
        const btn = document.getElementById('sa-login-submit');
        errBox?.classList.add('hidden');
        if (btn) btn.disabled = true;
        try {
          const data = await this.api('/login', {
            method: 'POST',
            body: JSON.stringify({ secret: secretInput?.value || '' })
          });
          this.setToken(data.token);
          if (secretInput) secretInput.value = '';
          this.showDashboard();
          await this.loadData();
        } catch (err) {
          if (errBox) {
            errBox.textContent = err.message;
            errBox.classList.remove('hidden');
          }
        } finally {
          if (btn) btn.disabled = false;
        }
      });

      document.getElementById('sa-logout-btn')?.addEventListener('click', () => {
        this.setToken('');
        this.showLogin();
      });

      document.getElementById('sa-refresh-btn')?.addEventListener('click', () => this.loadData());
      document.getElementById('sa-new-tenant-btn')?.addEventListener('click', () => this.openTenantModal(null));

      document.getElementById('sa-search')?.addEventListener('input', (e) => {
        this.searchTerm = String(e.target.value || '').trim().toLowerCase();
        this.render();
      });

      document.querySelectorAll('.filter-pill[data-status]').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.filter-pill[data-status]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          this.statusFilter = btn.dataset.status || 'all';
          this.render();
        });
      });

      // Tenant Modal
      const nameInput = document.getElementById('tf-name');
      const slugInput = document.getElementById('tf-slug');
      const instInput = document.getElementById('tf-instance');

      slugInput?.addEventListener('input', () => {
        this.slugEditedManually = true;
      });
      nameInput?.addEventListener('input', () => {
        const idVal = document.getElementById('tf-id')?.value;
        if (!idVal && !this.slugEditedManually && slugInput) {
          const generated = slugify(nameInput.value);
          slugInput.value = generated;
          if (instInput && !instInput.dataset.manual) instInput.value = generated;
        }
      });
      instInput?.addEventListener('input', () => {
        instInput.dataset.manual = instInput.value ? '1' : '';
      });

      const closeTenantModal = () => document.getElementById('sa-tenant-modal')?.classList.add('hidden');
      document.getElementById('sa-modal-close')?.addEventListener('click', closeTenantModal);
      document.getElementById('sa-modal-cancel')?.addEventListener('click', closeTenantModal);
      document.getElementById('sa-tenant-form')?.addEventListener('submit', (e) => this.handleSaveTenant(e));

      // Reset PIN Modal
      const closePinModal = () => document.getElementById('sa-pin-modal')?.classList.add('hidden');
      document.getElementById('sa-pin-close')?.addEventListener('click', closePinModal);
      document.getElementById('sa-pin-cancel')?.addEventListener('click', closePinModal);
      document.getElementById('sa-pin-form')?.addEventListener('submit', (e) => this.handleResetPin(e));

      // Created Modal
      document.getElementById('sa-created-close')?.addEventListener('click', () => {
        document.getElementById('sa-created-modal')?.classList.add('hidden');
      });
      document.querySelectorAll('[data-copy-target]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const input = document.getElementById(btn.dataset.copyTarget);
          if (input?.value) {
            navigator.clipboard?.writeText(input.value).then(() => this.toast('Link copiado!', 'success'));
          }
        });
      });

      // Delegated row actions
      document.getElementById('sa-tenants-tbody')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        if (!btn) return;
        const id = btn.dataset.id;
        const action = btn.dataset.action;
        const tenant = this.tenants.find((t) => t.id === id);
        if (!tenant) return;

        if (action === 'edit') this.openTenantModal(tenant);
        else if (action === 'reset-pin') this.openResetPinModal(tenant);
        else if (action === 'toggle-status') this.toggleStatus(tenant);
      });
    }

    async loadData() {
      try {
        const [tenantsRes, healthRes] = await Promise.all([
          this.api('/tenants'),
          this.api('/workers/health').catch(() => ({ instances: [] }))
        ]);
        this.tenants = Array.isArray(tenantsRes.tenants) ? tenantsRes.tenants : [];
        this.healthByTenantId = new Map((healthRes.instances || []).map((i) => [i.tenantId, i]));
        this.render();
      } catch (err) {
        this.toast(err.message, 'error');
      }
    }

    render() {
      const total = this.tenants.length;
      const activeCount = this.tenants.filter((t) => t.status === 'active' || t.status === 'trial').length;
      const suspendedCount = this.tenants.filter((t) => t.status === 'suspended').length;
      const mrr = this.tenants
        .filter((t) => t.status === 'active')
        .reduce((acc, t) => acc + Number(t.planPrice || 0), 0);

      document.getElementById('kpi-total').textContent = String(total);
      document.getElementById('kpi-active').textContent = String(activeCount);
      document.getElementById('kpi-suspended').textContent = String(suspendedCount);
      document.getElementById('kpi-mrr').textContent = formatMoney(mrr);

      const filtered = this.tenants.filter((t) => {
        if (this.statusFilter !== 'all' && t.status !== this.statusFilter) return false;
        if (this.searchTerm) {
          const hay = `${t.name} ${t.slug} ${t.customDomain || ''} ${t.evolutionInstance || ''}`.toLowerCase();
          if (!hay.includes(this.searchTerm)) return false;
        }
        return true;
      });

      const tbody = document.getElementById('sa-tenants-tbody');
      if (!tbody) return;

      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-box">Nenhum salão encontrado para este filtro.</td></tr>`;
        return;
      }

      tbody.innerHTML = filtered
        .map((t) => {
          const stDot =
            t.status === 'active' ? 'dot-emerald' : t.status === 'trial' ? 'dot-amber' : 'dot-rose';
          const stLabel =
            t.status === 'active' ? 'Ativo' : t.status === 'trial' ? 'Trial' : 'Suspenso';

          const health = this.healthByTenantId.get(t.id);
          let waDot = 'dot-zinc';
          let waText = 'Sem registro';
          if (health) {
            if (health.connected) {
              waDot = 'dot-emerald';
              waText = 'Conectado';
            } else if (health.workerOnline) {
              waDot = 'dot-amber';
              waText = health.connectionState || 'Desconectado';
            } else {
              waDot = 'dot-rose';
              waText = 'Worker offline';
            }
          }

          const isSusp = t.status === 'suspended';
          const toggleLabel = isSusp ? 'Reativar' : 'Suspender';
          const toggleCls = isSusp ? 'btn-success' : 'btn-danger';

          return `
          <tr>
            <td>
              <div style="font-weight:700;">${escapeHtml(t.name)}</div>
              <div class="mono" style="font-size:12px;color:var(--text-secondary);">/s/${escapeHtml(t.slug)}</div>
              ${
                t.customDomain
                  ? `<div class="mono" style="font-size:11px;color:var(--accent);">${escapeHtml(t.customDomain)}</div>`
                  : ''
              }
            </td>
            <td>
              <span class="status-dot-wrap"><span class="dot ${stDot}"></span>${stLabel}</span>
            </td>
            <td><span class="mono" style="font-size:12px;">${escapeHtml(t.landingFolder || '_default')}</span></td>
            <td>
              <div class="mono" style="font-size:12px;">${escapeHtml(t.evolutionInstance || '—')}</div>
              <span class="status-dot-wrap" style="font-size:11px;color:var(--text-secondary);">
                <span class="dot ${waDot}"></span>${escapeHtml(waText)}
              </span>
            </td>
            <td class="mono">${formatMoney(t.planPrice)} <span style="color:var(--text-muted);font-size:11px;">(dia ${t.billingDueDay || 10})</span></td>
            <td>
              <div class="actions-cell">
                <a href="/s/${encodeURIComponent(t.slug)}" target="_blank" rel="noopener" class="btn btn-sm">Vitrine</a>
                <a href="/s/${encodeURIComponent(t.slug)}#/admin" target="_blank" rel="noopener" class="btn btn-sm">Admin</a>
                <button type="button" class="btn btn-sm" data-action="edit" data-id="${escapeHtml(t.id)}">Editar</button>
                <button type="button" class="btn btn-sm" data-action="reset-pin" data-id="${escapeHtml(t.id)}">Resetar PIN</button>
                <button type="button" class="btn btn-sm ${toggleCls}" data-action="toggle-status" data-id="${escapeHtml(t.id)}">${toggleLabel}</button>
              </div>
            </td>
          </tr>`;
        })
        .join('');
    }

    openTenantModal(tenant) {
      const isEdit = Boolean(tenant);
      this.slugEditedManually = isEdit;
      document.getElementById('sa-modal-title').textContent = isEdit ? `Editar: ${tenant.name}` : 'Novo Salão';
      document.getElementById('tf-id').value = tenant?.id || '';
      document.getElementById('tf-name').value = tenant?.name || '';
      document.getElementById('tf-slug').value = tenant?.slug || '';
      document.getElementById('tf-status').value = tenant?.status || 'active';
      document.getElementById('tf-domain').value = tenant?.customDomain || '';
      document.getElementById('tf-landing').value = tenant?.landingFolder || '_default';
      document.getElementById('tf-instance').value = tenant?.evolutionInstance || '';
      document.getElementById('tf-instance').dataset.manual = isEdit ? '1' : '';
      document.getElementById('tf-wa-enabled').value = tenant?.whatsappDispatchEnabled === false ? 'false' : 'true';
      document.getElementById('tf-price').value = tenant?.planPrice ?? 100;
      document.getElementById('tf-due-day').value = tenant?.billingDueDay ?? 10;
      document.getElementById('tf-seo-title').value = tenant?.seoTitle || '';
      document.getElementById('tf-seo-desc').value = tenant?.seoDescription || '';
      document.getElementById('tf-notes').value = tenant?.notes || '';

      document.getElementById('tf-pin-wrap')?.classList.toggle('hidden', isEdit);
      document.getElementById('tf-create-only-fields')?.classList.toggle('hidden', isEdit);
      document.getElementById('sa-tenant-error')?.classList.add('hidden');
      document.getElementById('sa-tenant-modal')?.classList.remove('hidden');
    }

    async handleSaveTenant(e) {
      e.preventDefault();
      const errBox = document.getElementById('sa-tenant-error');
      const saveBtn = document.getElementById('sa-modal-save');
      errBox?.classList.add('hidden');
      if (saveBtn) saveBtn.disabled = true;

      const id = document.getElementById('tf-id').value;
      const payload = {
        name: document.getElementById('tf-name').value.trim(),
        slug: document.getElementById('tf-slug').value.trim().toLowerCase(),
        status: document.getElementById('tf-status').value,
        customDomain: document.getElementById('tf-domain').value.trim() || null,
        landingFolder: document.getElementById('tf-landing').value.trim() || '_default',
        evolutionInstance: document.getElementById('tf-instance').value.trim() || undefined,
        whatsappDispatchEnabled: document.getElementById('tf-wa-enabled').value === 'true',
        planPrice: Number(document.getElementById('tf-price').value || 100),
        billingDueDay: Number(document.getElementById('tf-due-day').value || 10),
        seoTitle: document.getElementById('tf-seo-title').value.trim(),
        seoDescription: document.getElementById('tf-seo-desc').value.trim(),
        notes: document.getElementById('tf-notes').value.trim()
      };

      if (!id) {
        payload.adminPin = document.getElementById('tf-pin').value.trim();
        const phoneFmt = document.getElementById('tf-phone').value.trim();
        const digits = phoneFmt.replace(/\D/g, '');
        payload.phoneFormatted = phoneFmt;
        payload.phone = digits ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
        payload.instagram = document.getElementById('tf-instagram').value.trim();
      }

      try {
        if (id) {
          await this.api(`/tenants/${encodeURIComponent(id)}`, {
            method: 'PUT',
            body: JSON.stringify(payload)
          });
          document.getElementById('sa-tenant-modal')?.classList.add('hidden');
          this.toast('Salão atualizado com sucesso!', 'success');
        } else {
          const res = await this.api('/tenants', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          document.getElementById('sa-tenant-modal')?.classList.add('hidden');
          const t = res.tenant;
          const origin = window.location.origin;
          const pubUrl = t.customDomain ? `https://${t.customDomain}` : `${origin}/s/${t.slug}`;
          const admUrl = `${pubUrl}#/admin`;
          document.getElementById('created-public-url').value = pubUrl;
          document.getElementById('created-admin-url').value = admUrl;
          document.getElementById('created-open-link').href = pubUrl;
          document.getElementById('sa-created-modal')?.classList.remove('hidden');
        }
        await this.loadData();
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message;
          errBox.classList.remove('hidden');
        }
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    }

    openResetPinModal(tenant) {
      document.getElementById('rp-tenant-id').value = tenant.id;
      document.getElementById('rp-tenant-name').textContent = `${tenant.name} (/s/${tenant.slug})`;
      document.getElementById('rp-new-pin').value = '';
      document.getElementById('sa-pin-error')?.classList.add('hidden');
      document.getElementById('sa-pin-modal')?.classList.remove('hidden');
    }

    async handleResetPin(e) {
      e.preventDefault();
      const id = document.getElementById('rp-tenant-id').value;
      const newPin = document.getElementById('rp-new-pin').value.trim();
      const errBox = document.getElementById('sa-pin-error');
      const saveBtn = document.getElementById('sa-pin-save');
      errBox?.classList.add('hidden');
      if (saveBtn) saveBtn.disabled = true;

      try {
        await this.api(`/tenants/${encodeURIComponent(id)}/reset-pin`, {
          method: 'POST',
          body: JSON.stringify({ newPin })
        });
        document.getElementById('sa-pin-modal')?.classList.add('hidden');
        this.toast('PIN redefinido e sessões antigas revogadas.', 'success');
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message;
          errBox.classList.remove('hidden');
        }
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    }

    async toggleStatus(tenant) {
      const nextStatus = tenant.status === 'suspended' ? 'active' : 'suspended';
      try {
        await this.api(`/tenants/${encodeURIComponent(tenant.id)}/status`, {
          method: 'POST',
          body: JSON.stringify({ status: nextStatus })
        });
        this.toast(
          nextStatus === 'suspended' ? `${tenant.name} suspenso.` : `${tenant.name} reativado!`,
          'success'
        );
        await this.loadData();
      } catch (err) {
        this.toast(err.message, 'error');
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.SuperAdmin = new SuperAdminApp();
    window.SuperAdmin.init();
  });
})(window);

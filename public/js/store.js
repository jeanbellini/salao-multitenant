/**
 * Multi-Tenant Data Store & API Client
 * Uses window.__TENANT__ for isolated API routes and namespaced storage.
 */
(function(window) {
  class Store {
    constructor() {
      this.listeners = [];
      this.cachedSettings = null;
      this.cachedServices = [];
      this.cachedAppointments = [];
      this.cachedBlocks = [];
      this.cachedStaff = [];
      this.cachedCategories = [];
      this.cachedClientPackages = [];
      this.appointmentAccessTokens = {};
      this._bgSyncTimer = null;
      this._lastDynamicPollAt = 0;
      this._loadedOnce = false;
    }


    getTenant() {
      const t = (typeof window !== 'undefined' && window.__TENANT__) || {};
      const slug = t.slug || 'default';
      return {
        id: t.id || '',
        slug,
        name: t.name || 'Meu Studio',
        basePath: t.basePath || '',
        apiBase: t.apiBase || ('/api/t/' + slug),
        storagePrefix: t.storagePrefix || ('mt:' + slug + ':'),
        assetsBase: t.assetsBase || '/tenants/_default/assets'
      };
    }

    apiUrl(subPath) {
      const base = this.getTenant().apiBase.replace(/\/+$/, '');
      const clean = String(subPath || '').replace(/^\/api(?=(\/|\?|$))/, '');
      return base + (clean.startsWith('/') ? clean : '/' + clean);
    }

    storageKey(name) {
      return this.getTenant().storagePrefix + String(name || '');
    }

    getDefaultServiceImage() {
      const assetsBase = this.getTenant().assetsBase || '/tenants/_default/assets';
      return assetsBase + '/placeholder-service.svg';
    }

    setAdminSession(token, expiresAt) {
      try {
        if (token) {
          localStorage.setItem(this.storageKey('admin_token'), String(token));
          sessionStorage.setItem(this.storageKey('admin_token'), String(token));
        }
        if (expiresAt) {
          localStorage.setItem(this.storageKey('admin_expires'), String(expiresAt));
        }
      } catch (_) {}
    }

    clearAdminSession() {
      try {
        localStorage.removeItem(this.storageKey('admin_token'));
        localStorage.removeItem(this.storageKey('admin_expires'));
        sessionStorage.removeItem(this.storageKey('admin_token'));
      } catch (_) {}
    }

    getAdminExpires() {
      try {
        return Number(localStorage.getItem(this.storageKey('admin_expires')) || 0);
      } catch (_) {
        return 0;
      }
    }

    setAppointmentAccessToken(id, token) {
      if (!id || !token) return;
      const key = String(id);
      this.appointmentAccessTokens[key] = String(token);
      try {
        const stored = JSON.parse(sessionStorage.getItem(this.storageKey('apt_tokens')) || '{}');
        stored[key] = String(token);
        sessionStorage.setItem(this.storageKey('apt_tokens'), JSON.stringify(stored));
      } catch (_) {}
    }

    getAppointmentAccessToken(id) {
      if (!id) return '';
      const key = String(id);
      if (this.appointmentAccessTokens[key]) return this.appointmentAccessTokens[key];
      try {
        const stored = JSON.parse(sessionStorage.getItem(this.storageKey('apt_tokens')) || '{}');
        if (stored && stored[key]) {
          this.appointmentAccessTokens[key] = stored[key];
          return stored[key];
        }
      } catch (_) {}
      return '';
    }

    isAdminSessionActive() {
      const token = this.getAdminToken();
      if (!token) return false;
      try {
        const exp = Number(localStorage.getItem(this.storageKey('admin_expires')) || 0);
        if (exp && Date.now() > exp) return false;
      } catch (_) {}
      return true;
    }

    scheduleBackgroundSync(delayMs = 350, scope = 'all') {
      if (this._bgSyncTimer) clearTimeout(this._bgSyncTimer);
      this._bgSyncTimer = setTimeout(() => {
        this._bgSyncTimer = null;
        if (scope === 'dynamic') {
          this.pollDynamicData().catch(() => {});
        } else if (scope === 'services') {
          this.refreshPartial(['services', 'categories']).catch(() => {});
        } else if (scope === 'categories') {
          this.refreshPartial(['categories']).catch(() => {});
        } else if (scope === 'staff') {
          this.refreshPartial(['staff']).catch(() => {});
        } else {
          this.refresh().catch(() => {});
        }
      }, delayMs);
    }

    async refreshPartial(keys = []) {
      try {
        const hasToken = this.isAdminSessionActive();
        const fetcher = (url) => (hasToken ? this.authFetch(url) : fetch(url));
        const want = new Set(keys);
        const tasks = [];

        if (want.has('services')) {
          tasks.push(
            fetcher(this.apiUrl('/services')).then(r => r.json()).then(services => {
              if (Array.isArray(services) && services.length > 0) this.cachedServices = services;
            }).catch(() => {})
          );
        }
        if (want.has('categories')) {
          tasks.push(
            fetcher(this.apiUrl('/categories')).then(r => r.json()).then(categories => {
              if (Array.isArray(categories) && categories.length > 0) this.cachedCategories = categories;
            }).catch(() => {})
          );
        }
        if (want.has('staff')) {
          tasks.push(
            fetcher(this.apiUrl('/staff')).then(r => r.json()).then(staff => {
              if (Array.isArray(staff) && staff.length > 0) this.cachedStaff = staff;
            }).catch(() => {})
          );
        }
        if (want.has('clientPackages') && hasToken) {
          tasks.push(
            this.authFetch(this.apiUrl('/client-packages')).then(r => r.ok ? r.json() : null).then(pkgs => {
              if (Array.isArray(pkgs)) this.cachedClientPackages = pkgs;
            }).catch(() => {})
          );
        }

        if (tasks.length > 0) {
          await Promise.all(tasks);
          this._loadedOnce = true;
        this.notify();
        }
      } catch (e) {}
    }

    async init() {
      await this.refresh();
      // Polling leve APENAS quando o painel Admin estiver aberto, visível e com sessão ativa (a cada 60s)
      // Visitantes públicos não consomem polling em segundo plano (horários são consultados ao vivo em /api/slots)
      setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        const isAdminRoute = typeof window !== 'undefined' && (window.location.hash || '').startsWith('#/admin');
        if (!isAdminRoute || !this.isAdminSessionActive()) return;
        this.pollDynamicData();
      }, 60000);

      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) return;
          const isAdminRoute = typeof window !== 'undefined' && (window.location.hash || '').startsWith('#/admin');
          if (!isAdminRoute || !this.isAdminSessionActive()) return;
          if (Date.now() - (this._lastDynamicPollAt || 0) >= 3000) {
            this.pollDynamicData();
          }
        });
      }
    }

    handleAdminUnauthorized() {
      try {
        localStorage.removeItem(this.storageKey('admin_token'));
        localStorage.removeItem(this.storageKey('admin_expires'));
        sessionStorage.removeItem(this.storageKey('admin_token'));
      } catch (_) {}
      if (typeof window !== 'undefined' && window.AdminController && typeof window.AdminController.handleSessionExpired === 'function') {
        window.AdminController.handleSessionExpired();
      }
    }

    async pollDynamicData() {
      if (this._isPollingDynamic) return;
      this._isPollingDynamic = true;
      try {
        if (!this.isAdminSessionActive()) return;
        this._lastDynamicPollAt = Date.now();

        const aptRes = await this.authFetch(this.apiUrl('/appointments')).catch(() => null);
        if (aptRes && aptRes.status === 401) {
          this.handleAdminUnauthorized();
          return;
        }

        const [appointments, blocks] = await Promise.all([
          aptRes && aptRes.ok ? aptRes.json().catch(() => null) : Promise.resolve(null),
          this.authFetch(this.apiUrl('/blocks')).then(r => r.ok ? r.json() : null).catch(() => null)
        ]);

        let changed = false;
        if (Array.isArray(appointments)) {
          const prevStr = JSON.stringify(this.cachedAppointments || []);
          const nextStr = JSON.stringify(appointments);
          if (prevStr !== nextStr) {
            this.cachedAppointments = appointments;
            changed = true;
          }
        }

        if (Array.isArray(blocks)) {
          const prevStr = JSON.stringify(this.cachedBlocks || []);
          const nextStr = JSON.stringify(blocks);
          if (prevStr !== nextStr) {
            this.cachedBlocks = blocks;
            changed = true;
          }
        }

        if (changed) {
          this.notify();
        }
      } catch (e) {} finally {
        this._isPollingDynamic = false;
      }
    }

    getAdminToken() {
      try {
        return localStorage.getItem(this.storageKey('admin_token')) || sessionStorage.getItem(this.storageKey('admin_token')) || '';
      } catch (e) {
        return '';
      }
    }

    authFetch(url, options = {}) {
      const token = this.getAdminToken();
      const headers = { ...(options.headers || {}) };
      if (token && !headers['Authorization']) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      return fetch(url, { ...options, headers });
    }

    async requestJson(url, options = {}) {
      const res = await this.authFetch(url, options);
      let data = null;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        try {
          data = await res.json();
        } catch (_) {}
      } else {
        const text = await res.text();
        if (text) data = { message: text };
      }

      if (!res.ok) {
        if (res.status === 401) {
          this.handleAdminUnauthorized();
        }
        const errorMsg = (data && (data.error || data.message)) || `Erro na comunicação com o servidor (${res.status}).`;
        const err = new Error(errorMsg);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    }

    subscribe(fn) {
      this.listeners.push(fn);
      return () => {
        this.listeners = this.listeners.filter(l => l !== fn);
      };
    }

    notify() {
      const teamMode = this.isTeamMode();
      if (typeof document !== 'undefined' && document.body) {
        document.body.classList.toggle('team-mode', teamMode);
        document.body.classList.toggle('solo-mode', !teamMode);
      }
      this.listeners.forEach(fn => fn());
    }

    async refresh() {
      try {
        const hasToken = this.isAdminSessionActive();
        const fetcher = (url) => (hasToken ? this.authFetch(url) : fetch(url));
        const [settings, services, appointments, blocks, staff, categories, clientPackages] = await Promise.all([
          fetcher(this.apiUrl('/settings')).then(r => r.json()).catch(() => null),
          fetcher(this.apiUrl('/services')).then(r => r.json()).catch(() => null),
          hasToken
            ? this.authFetch(this.apiUrl('/appointments')).then(r => r.ok ? r.json() : []).catch(() => [])
            : Promise.resolve([]),
          fetcher(this.apiUrl('/blocks')).then(r => r.json()).catch(() => []),
          fetcher(this.apiUrl('/staff')).then(r => r.json()).catch(() => null),
          fetcher(this.apiUrl('/categories')).then(r => r.json()).catch(() => null),
          hasToken
            ? this.authFetch(this.apiUrl('/client-packages')).then(r => r.ok ? r.json() : []).catch(() => [])
            : Promise.resolve([])
        ]);

        if (settings && typeof settings === 'object' && !settings.error && settings.studioName) {
          this.cachedSettings = settings;
        }

        // Blindagem Absoluta: NUNCA substitui procedimentos conhecidos por array vazio ou erro!
        if (Array.isArray(services)) {
          this.cachedServices = services;
        }

        // Blindagem Absoluta: NUNCA substitui seções conhecidas por array vazio ou erro!
        if (Array.isArray(categories)) {
          this.cachedCategories = categories;
        }

        if (Array.isArray(staff)) {
          this.cachedStaff = staff;
        }

        if (Array.isArray(appointments)) {
          this.cachedAppointments = appointments;
        }

        if (Array.isArray(blocks)) {
          this.cachedBlocks = blocks;
        }

        if (Array.isArray(clientPackages)) {
          this.cachedClientPackages = clientPackages;
        }

        this._loadedOnce = true;
        this.notify();
      } catch (err) {
        console.warn("API offline, using local store fallback:", err);
      }
    }

    getSettings() {
      const tenantName = this.getTenant().name || 'Meu Studio';
      return this.cachedSettings || {
        studioName: tenantName,
        tagline: "Beleza, Cuidado e Bem-Estar",
        phoneFormatted: "",
        phone: "",
        address: "",
        instagram: "",
        requireManualApproval: true,
        pixRequired: true,
        pixMode: "automatic",
        pixType: "fixed",
        pixAmount: 30,
        hasMercadoPagoToken: false,
        mercadopagoTokenMasked: "",
        hasCustomPin: true,
        mustChangePin: false,
        pixKey: "",
        pixKeyType: "Celular",
        pixHolder: tenantName,
        pixBank: "",
        reservationHoldMinutes: 15,
        bufferMinutes: 15,
        workingHours: {
          0: { active: false, start: "09:00", end: "14:00", lunchStart: "12:00", lunchEnd: "13:00" },
          1: { active: false, start: "09:00", end: "18:00", lunchStart: "12:30", lunchEnd: "13:30" },
          2: { active: true, start: "08:30", end: "19:00", lunchStart: "12:30", lunchEnd: "13:30" },
          3: { active: true, start: "08:30", end: "19:00", lunchStart: "12:30", lunchEnd: "13:30" },
          4: { active: true, start: "08:30", end: "19:00", lunchStart: "12:30", lunchEnd: "13:30" },
          5: { active: true, start: "08:30", end: "19:30", lunchStart: "12:30", lunchEnd: "13:30" },
          6: { active: true, start: "08:30", end: "18:00", lunchStart: "12:30", lunchEnd: "13:30" }
        }
      };
    }

    async loginAdmin(pin) {
      const res = await fetch(this.apiUrl('/admin/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin })
      });
      const data = await res.json();
      return { status: res.status, ...data };
    }

    async verifyAdminSession(token) {
      const activeToken = token || this.getAdminToken();
      if (!activeToken) return { authenticated: false };
      try {
        const res = await fetch(this.apiUrl('/admin/session'), {
          headers: { 'Authorization': `Bearer ${activeToken}` }
        });
        if (!res.ok) return { authenticated: false };
        return await res.json();
      } catch (e) {
        return { authenticated: false };
      }
    }

    async changeAdminPin(currentPin, newPin) {
      try {
        const res = await this.authFetch(this.apiUrl('/admin/change-pin'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPin, newPin })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          await this.refresh();
        }
        return { status: res.status, ...data };
      } catch (e) {
        return { ok: false, message: 'Erro de conexão com o servidor.' };
      }
    }

    async logoutAdmin(token) {
      try {
        const activeToken = token || this.getAdminToken();
        if (activeToken) {
          await fetch(this.apiUrl('/admin/logout'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${activeToken}` },
            body: JSON.stringify({ token: activeToken })
          });
        }
      } catch (e) {}
    }

    async testMercadoPago(token = '') {
      try {
        const res = await this.authFetch(this.apiUrl('/mercadopago/test'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(token ? { token } : {})
        });
        return await res.json();
      } catch (e) {
        return { ok: false, message: 'Erro de conexão com o servidor.' };
      }
    }

    async saveSettings(newSettings) {
      try {
        const res = await this.authFetch(this.apiUrl('/settings'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newSettings)
        });
        const saved = await res.json();
        if (!res.ok) {
          throw new Error(saved.message || saved.error || 'Erro ao salvar configurações.');
        }
        this.cachedSettings = saved;
        this.notify();
        return saved;
      } catch (e) {
        console.error('Error saving settings:', e);
        throw e;
      }
    }

    async getWhatsAppAutomations() {
      try {
        const res = await this.authFetch(this.apiUrl('/whatsapp/automations'));
        if (!res.ok) return null;
        return await res.json();
      } catch (e) {
        return null;
      }
    }

    async saveWhatsAppAutomations(automations) {
      try {
        const res = await this.authFetch(this.apiUrl('/whatsapp/automations'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(automations)
        });
        const saved = await res.json();
        await this.refresh();
        return saved;
      } catch (e) {
        console.error('Error saving whatsapp automations:', e);
      }
    }

    getServices(onlyActive = true) {
      const list = this.cachedServices || [];
      return onlyActive ? list.filter(s => s.active !== false) : list;
    }

    async addService(service) {
      const created = await this.requestJson(this.apiUrl('/services'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(service)
      });
      if (created && created.id) {
        const list = [...(this.cachedServices || [])];
        const idx = list.findIndex(s => s.id === created.id);
        if (idx >= 0) list[idx] = created;
        else list.push(created);
        this.cachedServices = list;
        if (created.category) {
          const catExists = (this.cachedCategories || []).some(c => (c.name || '').trim().toLowerCase() === created.category.trim().toLowerCase());
          if (!catExists) {
            const nextOrder = (this.cachedCategories || []).length + 1;
            this.cachedCategories = [...(this.cachedCategories || []), { id: 'cat-' + Date.now(), name: created.category.trim(), order: nextOrder, active: true }];
          }
        }
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'services');
      return created;
    }

    async updateService(id, service) {
      const updated = await this.requestJson(this.apiUrl(`/services/${id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(service)
      });
      if (updated && updated.id) {
        const list = [...(this.cachedServices || [])];
        const idx = list.findIndex(s => s.id === id);
        if (idx >= 0) list[idx] = updated;
        else list.push(updated);
        this.cachedServices = list;
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'services');
      return updated;
    }

    async deleteService(id) {
      const res = await this.requestJson(this.apiUrl(`/services/${id}`), { method: 'DELETE' });
      this.cachedServices = (this.cachedServices || []).filter(s => s.id !== id);
      this.notify();
      this.scheduleBackgroundSync(350, 'services');
      return res;
    }

    getCategories(onlyActive = false) {
      let list = this.cachedCategories || [];
      if (list.length === 0 && this.cachedServices && this.cachedServices.length > 0) {
        const unique = [...new Set(this.cachedServices.map(s => (s.category || '').trim()).filter(Boolean))];
        if (unique.length > 0) {
          list = unique.map((name, idx) => ({
            id: 'cat-cache-' + (idx + 1),
            name: name,
            order: idx + 1,
            active: true
          }));
        }
      }
      list = [...list].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
      return onlyActive ? list.filter(c => c.active !== false) : list;
    }

    async saveCategory(category) {
      const saved = await this.requestJson(this.apiUrl('/categories'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(category)
      });
      if (saved && saved.id) {
        const list = [...(this.cachedCategories || [])];
        const idx = list.findIndex(c => c.id === saved.id || (c.name || '').toLowerCase() === (saved.name || '').toLowerCase());
        if (idx >= 0) list[idx] = saved;
        else list.push(saved);
        this.cachedCategories = list;
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'categories');
      return saved;
    }

    async updateCategoriesOrder(categoriesList) {
      const updated = await this.requestJson(this.apiUrl('/categories'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(categoriesList)
      });
      this.cachedCategories = updated;
      this.notify();
      return updated;
    }

    async deleteCategory(id) {
      const res = await this.requestJson(this.apiUrl(`/categories/${id}`), { method: 'DELETE' });
      this.cachedCategories = (this.cachedCategories || []).filter(c => c.id !== id);
      this.notify();
      this.scheduleBackgroundSync(350, 'categories');
      return res;
    }

    getStaff() {
      return this.cachedStaff && this.cachedStaff.length > 0 ? this.cachedStaff : [
        { id: "stf-1", name: (this.getTenant().name || "Profissional"), role: "Especialista", phone: "", active: true }
      ];
    }

    getActiveStaff() {
      const active = this.getStaff().filter(s => s.active !== false);
      return active.length > 0 ? active : [this.getStaff()[0]];
    }

    getPrimaryStaff() {
      return this.getActiveStaff()[0] || { id: "stf-1", name: (this.getTenant().name || "Profissional"), role: "Especialista", active: true };
    }

    isTeamMode() {
      return this.getActiveStaff().length >= 2;
    }

    async addStaff(staff) {
      const created = await this.requestJson(this.apiUrl('/staff'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(staff)
      });
      if (created && created.id) {
        this.cachedStaff = [...(this.cachedStaff || []).filter(s => s.id !== created.id), created];
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'staff');
      return created;
    }

    async updateStaff(id, staff) {
      const updated = await this.requestJson(this.apiUrl(`/staff/${id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(staff)
      });
      if (updated && updated.id) {
        const list = [...(this.cachedStaff || [])];
        const idx = list.findIndex(s => s.id === id);
        if (idx >= 0) list[idx] = updated;
        else list.push(updated);
        this.cachedStaff = list;
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'staff');
      return updated;
    }

    async deleteStaff(id) {
      const res = await this.requestJson(this.apiUrl(`/staff/${id}`), { method: 'DELETE' });
      this.cachedStaff = (this.cachedStaff || []).filter(s => s.id !== id);
      this.notify();
      this.scheduleBackgroundSync(350, 'staff');
      return res;
    }

    async getAvailableSlots(date, duration, staffId = '', serviceId = '') {
      try {
        const staffParam = staffId ? `&staffId=${encodeURIComponent(staffId)}` : '';
        const srvParam = serviceId ? `&serviceId=${encodeURIComponent(serviceId)}` : '';
        const res = await fetch(this.apiUrl(`/slots?date=${encodeURIComponent(date)}&duration=${encodeURIComponent(duration)}${staffParam}${srvParam}`));
        return await res.json();
      } catch (e) {
        console.error("Error fetching slots:", e);
        return [];
      }
    }

    async getDaySlotsOverview(date, duration = 60, staffId = '') {
      try {
        const staffParam = staffId ? `&staffId=${encodeURIComponent(staffId)}` : '';
        const res = await this.authFetch(this.apiUrl(`/slots?date=${encodeURIComponent(date)}&duration=${encodeURIComponent(duration)}&includeAllState=true${staffParam}`));
        if (!res.ok) return { date, isFullDayBlocked: false, dayActive: true, slots: [] };
        return await res.json();
      } catch (e) {
        console.error("Error fetching day slots overview:", e);
        return { date, isFullDayBlocked: false, dayActive: true, slots: [] };
      }
    }

    getAppointments() {
      return this.cachedAppointments || [];
    }

    async getAppointmentById(id, explicitToken = null) {
      try {
        const aptToken = explicitToken || this.getAppointmentAccessToken(id);
        const headers = aptToken ? { 'X-Appointment-Token': aptToken } : {};
        const res = await this.authFetch(this.apiUrl(`/appointments/${encodeURIComponent(id)}`), { headers });
        if (!res.ok) {
          return this.isAdminSessionActive() ? (this.cachedAppointments.find(a => a.id === id) || null) : null;
        }
        return await res.json();
      } catch (e) {
        return this.isAdminSessionActive() ? (this.cachedAppointments.find(a => a.id === id) || null) : null;
      }
    }

    async createAppointment(data) {
      const created = await this.requestJson(this.apiUrl('/appointments'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      if (created && created.id && created.accessToken) {
        this.setAppointmentAccessToken(created.id, created.accessToken);
      }
      if (created && created.id && this.isAdminSessionActive()) {
        this.cachedAppointments = [created, ...(this.cachedAppointments || []).filter(a => a.id !== created.id)];
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'dynamic');
      return created;
    }

    async updateAppointment(id, data) {
      const updated = await this.requestJson(this.apiUrl(`/appointments/${id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      if (updated && updated.id) {
        const list = [...(this.cachedAppointments || [])];
        const idx = list.findIndex(a => a.id === id);
        if (idx >= 0) list[idx] = updated;
        else list.unshift(updated);
        this.cachedAppointments = list;
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'dynamic');
      return updated;
    }

    async deleteAppointment(id) {
      const res = await this.requestJson(this.apiUrl(`/appointments/${id}`), { method: 'DELETE' });
      this.cachedAppointments = (this.cachedAppointments || []).filter(a => a.id !== id);
      this.notify();
      this.scheduleBackgroundSync(350, 'dynamic');
      return res;
    }

    async updateAppointmentStatus(id, status, pixStatus) {
      const updated = await this.requestJson(this.apiUrl(`/appointments/${id}/status`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, pixStatus })
      });
      if (updated && updated.id) {
        const list = [...(this.cachedAppointments || [])];
        const idx = list.findIndex(a => a.id === id);
        if (idx >= 0) list[idx] = updated;
        this.cachedAppointments = list;
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'dynamic');
      return updated;
    }

    async approveAppointment(id) {
      const res = await this.requestJson(this.apiUrl(`/appointments/${id}/approve`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const updated = res && res.appointment ? res.appointment : null;
      if (updated && updated.id) {
        const list = [...(this.cachedAppointments || [])];
        const idx = list.findIndex(a => a.id === id);
        if (idx >= 0) list[idx] = updated;
        else list.unshift(updated);
        this.cachedAppointments = list;
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'dynamic');
      return res;
    }

    async rejectAppointment(id, { reason = '', blockSlot = false, markPixRefunded = false } = {}) {
      const res = await this.requestJson(this.apiUrl(`/appointments/${id}/reject`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, blockSlot: Boolean(blockSlot), markPixRefunded: Boolean(markPixRefunded) })
      });
      const updated = res && res.appointment ? res.appointment : null;
      if (updated && updated.id) {
        const list = [...(this.cachedAppointments || [])];
        const idx = list.findIndex(a => a.id === id);
        if (idx >= 0) list[idx] = updated;
        this.cachedAppointments = list;
      }
      if (res && res.blockCreated) {
        this.cachedBlocks = [...(this.cachedBlocks || []), res.blockCreated];
      }
      this.notify();
      this.scheduleBackgroundSync(350, 'dynamic');
      return res;
    }

    async markAppointmentPixRefunded(id, refunded = true) {
      const res = await this.requestJson(this.apiUrl(`/appointments/${id}/mark-pix-refunded`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refunded: Boolean(refunded) })
      });
      const updated = res && res.appointment ? res.appointment : null;
      if (updated && updated.id) {
        const list = [...(this.cachedAppointments || [])];
        const idx = list.findIndex(a => a.id === id);
        if (idx >= 0) list[idx] = updated;
        this.cachedAppointments = list;
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'dynamic');
      return res;
    }

    async simulatePixPayment(id) {
      const result = await this.requestJson(this.apiUrl(`/appointments/${id}/simulate-pay`), { method: 'POST' });
      this.scheduleBackgroundSync(350, 'dynamic');
      return result;
    }

    getBlocks() {
      return this.cachedBlocks || [];
    }

    async addBlock(block) {
      const created = await this.requestJson(this.apiUrl('/blocks'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(block)
      });
      const items = Array.isArray(created) ? created : (created ? [created] : []);
      if (items.length > 0) {
        this.cachedBlocks = [...(this.cachedBlocks || []), ...items];
        this.notify();
      }
      this.scheduleBackgroundSync(350, 'dynamic');
      return created;
    }

    async removeBlock(id) {
      const res = await this.requestJson(this.apiUrl(`/blocks/${id}`), { method: 'DELETE' });
      this.cachedBlocks = (this.cachedBlocks || []).filter(b => b.id !== id);
      this.notify();
      this.scheduleBackgroundSync(350, 'dynamic');
      return res;
    }

    async excludeSingleSlot(date, time, staffId = '') {
      const [h, m] = time.split(':').map(Number);
      const endMins = h * 60 + (m || 0) + 30;
      const endH = String(Math.floor(endMins / 60)).padStart(2, '0');
      const endM = String(endMins % 60).padStart(2, '0');
      return this.addBlock({
        date,
        startTime: time,
        endTime: `${endH}:${endM}`,
        staffId: (staffId && staffId !== 'all') ? staffId : undefined,
        reason: `[SLOT_OFF] Horário ${time} fechado manualmente`
      });
    }

    async addExtraSlot(date, time, note = '', staffId = '') {
      const [h, m] = time.split(':').map(Number);
      const endMins = h * 60 + (m || 0) + 30;
      const endH = String(Math.floor(endMins / 60)).padStart(2, '0');
      const endM = String(endMins % 60).padStart(2, '0');
      const cleanNote = String(note || '').trim();
      return this.addBlock({
        date,
        startTime: time,
        endTime: `${endH}:${endM}`,
        staffId: (staffId && staffId !== 'all') ? staffId : undefined,
        reason: cleanNote ? `[EXTRA] ${cleanNote}` : `[EXTRA] Horário extra aberto (${time})`
      });
    }

    // =========================================================================
    // CLIENT PACKAGES METHODS
    // =========================================================================
    getClientPackages() {
      return this.cachedClientPackages || [];
    }

    async getClientPackagesByPhone(phone) {
      if (!phone) return [];
      const clean = String(phone).replace(/\D/g, '');
      if (!clean || clean.length < 10) return [];
      try {
        const data = await this.requestJson(this.apiUrl(`/client-packages?phone=${encodeURIComponent(clean)}`));
        return Array.isArray(data) ? data : [];
      } catch (e) {
        return (this.cachedClientPackages || []).filter(p => {
          const pClean = String(p.clientPhone || '').replace(/\D/g, '');
          return pClean.includes(clean) || clean.includes(pClean);
        });
      }
    }

    async createClientPackage(data) {
      const created = await this.requestJson(this.apiUrl('/client-packages'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      await this.refreshPartial(['clientPackages']);
      return created;
    }

    async consumePackageSession(packageId, appointmentId, details = {}) {
      const updated = await this.requestJson(this.apiUrl(`/client-packages/${packageId}/consume`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appointmentId, ...details })
      });
      await this.refreshPartial(['clientPackages']);
      return updated;
    }

    async updateClientPackage(id, data) {
      const updated = await this.requestJson(this.apiUrl(`/client-packages/${id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      await this.refreshPartial(['clientPackages']);
      return updated;
    }

    async deleteClientPackage(id) {
      const res = await this.requestJson(this.apiUrl(`/client-packages/${id}`), { method: 'DELETE' });
      await this.refreshPartial(['clientPackages']);
      return res;
    }
  }

  window.AppStore = new Store();
  window.AppStore.init();
})(window);

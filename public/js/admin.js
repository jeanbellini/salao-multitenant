/**
 * Admin Dashboard Controller (Clean, Modular & Integrated)
 * Manages Agenda, Day Slot Control, Bookings, Working Hours, Blocks, Services, Packages, Add-ons & Staff
 */
(function(window) {
  // Helpers padronizados para o fuso horário oficial (America/Sao_Paulo)
  function todayInSaoPaulo() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  function dateKeyInSaoPaulo(input) {
    if (!input) return '';
    if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
      return input.trim();
    }
    const d = (input instanceof Date) ? input : new Date(input);
    if (isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  }

  window.todayInSaoPaulo = todayInSaoPaulo;
  window.dateKeyInSaoPaulo = dateKeyInSaoPaulo;

  class AdminController {
    constructor() {
      this.isAuthenticated = false;
      this.activeTab = 'home';
      this.selectedDate = this.getTodayDateString();
      this.appointmentFilter = 'all'; // 'all', 'pending_pix', 'confirmed', 'completed', 'cancelled'
      this.serviceFilter = 'all'; // 'all', 'single', 'package'
      this.kpiCollapsed = false;
      this.isMetricsOpen = true;
      this.financePeriod = 'today'; // 'today', 'week', 'month'
      this.hideFinanceValues = false;
      this.appointmentsSearchQuery = '';
      this.uploadedServiceImageDataUrl = null;
      this.expandedSectionIds = new Set();
      this.expandedSectionIdsInitialized = false;
      this.catalogSearchQuery = '';
      this.activeSectionMenuId = null;
      this.agendaView = 'day'; // 'day', 'week', 'list'
      this.agendaStaffFilter = 'all'; // 'all' or staffId
      this.agendaListSearchQuery = '';
      this.agendaListStatusFilter = 'all';
      this.manualSelectedServiceIds = [];
      this.manualServiceSearch = '';
      this.manualPrefillStaffId = '';
      this.crmFilter = 'all'; // 'all', 'active', 'maintenance', 'away', 'package'
      this.crmSearchQuery = '';
    }

    getTodayDateString() {
      return todayInSaoPaulo();
    }

    parseEndTimeMins(timeStr, startMins = 0) {
      if (!timeStr) return 1440;
      const trimmed = String(timeStr).trim();
      if (trimmed === '00:00' || trimmed === '24:00') return 1440;
      const [h, m] = trimmed.split(':').map(Number);
      const mins = (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m);
      if (mins === 0 && startMins > 0) return 1440;
      return mins;
    }

    parseEndHour(timeStr) {
      if (!timeStr) return 19;
      const trimmed = String(timeStr).trim();
      if (trimmed === '00:00' || trimmed === '24:00') return 24;
      const [h, m] = trimmed.split(':').map(Number);
      if (isNaN(h)) return 19;
      return h + (m > 0 ? 1 : 0);
    }

    addMinutesToTime(timeStr, minutesToAdd = 30) {
      if (!timeStr) return '12:30';
      const [h, m] = String(timeStr).split(':').map(Number);
      const base = (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m);
      const total = Math.min(1440, base + minutesToAdd);
      if (total >= 1440) return '00:00';
      const hh = String(Math.floor(total / 60)).padStart(2, '0');
      const mm = String(total % 60).padStart(2, '0');
      return `${hh}:${mm}`;
    }

    openSlotActionMenu(timeStr, staffId = '') {
      this._pendingSlotAction = {
        timeStr: timeStr || '09:00',
        staffId: staffId || ((this.agendaStaffFilter && this.agendaStaffFilter !== 'all') ? this.agendaStaffFilter : '')
      };

      const titleEl = document.getElementById('slot-action-title');
      if (titleEl) titleEl.textContent = `Horário ${this._pendingSlotAction.timeStr}`;

      const subtitleEl = document.getElementById('slot-action-subtitle');
      if (subtitleEl) {
        const dateStr = this.selectedDate || this.getTodayDateString();
        const [y, m, d] = dateStr.split('-');
        const dateBr = (y && m && d) ? `${d}/${m}/${y}` : dateStr;
        const staffObj = this._pendingSlotAction.staffId
          ? (window.AppStore.getStaff() || []).find(s => s.id === this._pendingSlotAction.staffId)
          : null;
        subtitleEl.textContent = staffObj ? `${dateBr} • ${staffObj.name}` : dateBr;
      }

      if (window.openModal) {
        window.openModal('slot-action-modal');
      } else {
        document.getElementById('slot-action-modal')?.classList.add('active');
      }
    }

    shiftSelectedDate(days) {
      const d = new Date(this.selectedDate + "T12:00:00");
      d.setDate(d.getDate() + days);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      this.selectedDate = `${y}-${m}-${day}`;
      this.renderAgenda();
    }

    openPackageBooking(prefillTime = '', prefillStaffId = '') {
      try {
        this.manualSelectedServiceIds = [];
        this.manualServiceSearch = '';
        this.manualPrefillStaffId = prefillStaffId || ((this.agendaStaffFilter && this.agendaStaffFilter !== 'all') ? this.agendaStaffFilter : '');
        const searchEl = document.getElementById('pkg-service-search');
        if (searchEl) searchEl.value = '';
        this.populatePackageBookingSelect();
        this.updatePackageBookingStaffOptions(this.manualPrefillStaffId);
        const dateInput = document.getElementById('pkg-date');
        if (dateInput) dateInput.value = this.selectedDate || this.getTodayDateString();
        const timeInput = document.getElementById('pkg-time');
        if (timeInput && prefillTime) timeInput.value = prefillTime;
        const badgeEl = document.getElementById('pkg-client-pkg-badge');
        if (badgeEl) { badgeEl.style.display = 'none'; badgeEl.innerHTML = ''; }
        const suggestionsEl = document.getElementById('pkg-client-suggestions');
        if (suggestionsEl) { suggestionsEl.style.display = 'none'; suggestionsEl.innerHTML = ''; }
        const errorBannerEl = document.getElementById('pkg-booking-error');
        if (errorBannerEl) { errorBannerEl.style.display = 'none'; errorBannerEl.textContent = ''; }
        if (window.openModal) {
          window.openModal('package-booking-modal');
        } else {
          document.getElementById('package-booking-modal')?.classList.add('active');
        }
      } catch (err) {
        console.error('Error in openPackageBooking:', err);
      }
    }

    populateBlockScopeSelect(selectId, prefillStaffId = '', isExtra = false) {
      const sel = document.getElementById(selectId);
      if (!sel) return;
      const activeStaff = (window.AppStore.getStaff() || []).filter(s => s.active !== false);
      const allLabel = isExtra
        ? '🏢 Todas as Profissionais (Salão Inteiro)'
        : '🏢 Salão Inteiro (Todas as Profissionais / Feriado)';
      let html = `<option value="all">${allLabel}</option>`;
      activeStaff.forEach(st => {
        const suffix = isExtra ? 'Apenas na agenda dela' : 'Apenas a agenda dela';
        html += `<option value="${st.id}">👤 ${this.escapeHtml(st.name)} (${suffix})</option>`;
      });
      sel.innerHTML = html;

      const candidate = prefillStaffId || ((this.agendaStaffFilter && this.agendaStaffFilter !== 'all') ? this.agendaStaffFilter : '');
      if (candidate && activeStaff.some(s => s.id === candidate)) {
        sel.value = candidate;
      } else if (isExtra && activeStaff.length === 1) {
        sel.value = activeStaff[0].id;
      } else {
        sel.value = 'all';
      }
    }

    openBlock(prefillStaffId = '', prefillStartTime = '') {
      const dateInput = document.getElementById('block-date-input');
      const endDateInput = document.getElementById('block-end-date-input');
      const fullDayCheck = document.getElementById('block-full-day-check');
      const timeRangeWrap = document.getElementById('block-time-range-wrap');
      const startInput = document.getElementById('block-start-input');
      const endInput = document.getElementById('block-end-input');
      const reasonInput = document.getElementById('block-reason-input');
      if (dateInput) dateInput.value = this.selectedDate || this.getTodayDateString();
      if (endDateInput) endDateInput.value = '';
      if (fullDayCheck) fullDayCheck.checked = false;
      if (timeRangeWrap) timeRangeWrap.style.display = '';
      if (startInput) startInput.value = prefillStartTime || '12:00';
      if (endInput) endInput.value = prefillStartTime ? this.addMinutesToTime(prefillStartTime, 30) : '13:30';
      if (reasonInput) reasonInput.value = '';
      this.populateBlockScopeSelect('block-staff-select', prefillStaffId, false);
      if (window.openModal) {
        window.openModal('block-modal');
      } else {
        document.getElementById('block-modal')?.classList.add('active');
      }
    }

    openExtraSlotModal(prefillStaffId = '') {
      const dateInput = document.getElementById('extra-slot-date-input');
      if (dateInput) dateInput.value = this.selectedDate || this.getTodayDateString();
      const noteInput = document.getElementById('extra-slot-note-input');
      if (noteInput) noteInput.value = '';
      this.populateBlockScopeSelect('extra-slot-staff-select', prefillStaffId, true);
      if (window.openModal) {
        window.openModal('extra-slot-modal');
      } else {
        document.getElementById('extra-slot-modal')?.classList.add('active');
      }
    }

    openMobileDrawer() {
      const drawer = document.getElementById('admin-mobile-drawer');
      const overlay = document.getElementById('admin-drawer-overlay');
      if (drawer) drawer.classList.add('open');
      if (overlay) overlay.classList.add('open');
      document.body.style.overflow = 'hidden';
    }

    closeMobileDrawer() {
      const drawer = document.getElementById('admin-mobile-drawer');
      const overlay = document.getElementById('admin-drawer-overlay');
      if (drawer) drawer.classList.remove('open');
      if (overlay) overlay.classList.remove('open');
      document.body.style.overflow = '';
    }

    openCategoryModal() {
      try {
        const form = document.getElementById('category-create-form');
        if (form) form.reset();
        const idEl = document.getElementById('modal-cat-id');
        if (idEl) idEl.value = '';
        const titleEl = document.getElementById('cat-modal-title');
        if (titleEl) titleEl.textContent = 'Nova Seção do Catálogo';
        const cats = (window.AppStore && typeof window.AppStore.getCategories === 'function')
          ? (window.AppStore.getCategories() || [])
          : [];
        const maxOrder = cats.reduce((max, c) => Math.max(max, Number(c.order) || 0), 0);
        const orderEl = document.getElementById('modal-cat-order');
        if (orderEl) orderEl.value = maxOrder + 1;
        if (window.openModal) {
          window.openModal('category-modal');
        } else {
          document.getElementById('category-modal')?.classList.add('active');
        }
        const nameInput = document.getElementById('modal-cat-name');
        if (nameInput) {
          setTimeout(() => {
            try { nameInput.focus(); } catch (_) {}
          }, 80);
        }
      } catch (err) {
        console.error('Error opening category modal:', err);
      }
    }

    openServiceModal() {
      try {
        const form = document.getElementById('service-create-form');
        if (form) form.reset();
        const idEl = document.getElementById('modal-srv-id');
        if (idEl) idEl.value = '';
        const titleEl = document.getElementById('service-modal-title');
        if (titleEl) titleEl.textContent = 'Cadastrar Procedimento ou Pacote';
        const activeEl = document.getElementById('modal-srv-active');
        if (activeEl) activeEl.value = 'true';
        const customWrap = document.getElementById('modal-srv-custom-image-wrap');
        if (customWrap) customWrap.style.display = 'none';
        this.uploadedServiceImageDataUrl = null;

        const payRuleEl = document.getElementById('modal-srv-payment-rule');
        if (payRuleEl) payRuleEl.value = 'inherit';
        const customDepCheck = document.getElementById('modal-srv-custom-deposit-enabled');
        if (customDepCheck) customDepCheck.checked = false;
        const customDepWrap = document.getElementById('modal-srv-custom-deposit-wrap');
        if (customDepWrap) customDepWrap.style.display = 'none';
        const customDepAmt = document.getElementById('modal-srv-custom-deposit-amount');
        if (customDepAmt) customDepAmt.value = '';

        const pkgFields = document.getElementById('modal-package-fields');
        if (pkgFields) pkgFields.style.display = 'none';
        const singleDur = document.getElementById('modal-single-duration-field');
        if (singleDur) singleDur.style.display = 'block';

        this.populateServiceCategorySelect();

        const catSelect = document.getElementById('modal-srv-category');
        if (catSelect) {
          catSelect.style.pointerEvents = 'auto';
          catSelect.style.background = '#FFFFFF';
          catSelect.style.color = 'inherit';
        }
        const hint = document.getElementById('modal-srv-category-hint');
        if (hint) hint.style.display = 'none';

        const dateRangeCheck = document.getElementById('modal-srv-daterange-enabled');
        if (dateRangeCheck) dateRangeCheck.checked = false;
        const dateRangeWrap = document.getElementById('modal-srv-daterange-wrap');
        if (dateRangeWrap) dateRangeWrap.style.display = 'none';
        const startInput = document.getElementById('modal-srv-start-date');
        if (startInput) startInput.value = '';
        const endInput = document.getElementById('modal-srv-end-date');
        if (endInput) endInput.value = '';

        const specDaysCheck = document.getElementById('modal-srv-specialdays-enabled');
        if (specDaysCheck) specDaysCheck.checked = false;
        const specDaysWrap = document.getElementById('modal-srv-specialdays-wrap');
        if (specDaysWrap) specDaysWrap.style.display = 'none';
        const modeAllRadio = document.getElementById('modal-srv-specialdays-mode-all');
        if (modeAllRadio) modeAllRadio.checked = true;
        const specDaysListWrap = document.getElementById('modal-srv-specialdays-list-wrap');
        if (specDaysListWrap) specDaysListWrap.style.display = 'none';
        document.querySelectorAll('#modal-srv-specialdays-pills .specday-pill').forEach(p => p.classList.add('active'));
        const specStart = document.getElementById('modal-srv-specialdays-start');
        if (specStart) specStart.value = '08:30';
        const specEnd = document.getElementById('modal-srv-specialdays-end');
        if (specEnd) specEnd.value = '19:00';

        const advanceCheck = document.getElementById('modal-srv-advance-enabled');
        if (advanceCheck) advanceCheck.checked = false;
        const advanceWrap = document.getElementById('modal-srv-advance-wrap');
        if (advanceWrap) advanceWrap.style.display = 'none';
        const advanceDaysInput = document.getElementById('modal-srv-advance-days');
        if (advanceDaysInput) advanceDaysInput.value = '';

        this.catalogPkgSelectedServiceIds = [];
        this.catalogPkgSearchQuery = '';
        const pkgSearchEl = document.getElementById('modal-srv-pkg-search');
        if (pkgSearchEl) pkgSearchEl.value = '';
        this.populateCatalogPackageChecklist('');
        this.populateServiceStaffCheckboxes([]);
        if (window.openModal) {
          window.openModal('service-modal');
        } else {
          document.getElementById('service-modal')?.classList.add('active');
        }
        const nameInput = document.getElementById('modal-srv-name');
        if (nameInput) if (typeof window !== "undefined" && window.setTimeout) window.setTimeout(() => nameInput.focus(), 60);
      } catch (err) {
        console.error('Error opening service modal:', err);
      }
    }

    openStaffModal() {
      try {
        const form = document.getElementById('staff-create-form');
        if (form) form.reset();
        const idEl = document.getElementById('modal-staff-id');
        if (idEl) idEl.value = '';
        const titleEl = document.getElementById('staff-modal-title');
        if (titleEl) titleEl.textContent = 'Cadastrar Profissional na Equipe';
        if (window.openModal) {
          window.openModal('staff-modal');
        } else {
          document.getElementById('staff-modal')?.classList.add('active');
        }
        const nameInput = document.getElementById('modal-staff-name');
        if (nameInput) if (typeof window !== "undefined" && window.setTimeout) window.setTimeout(() => nameInput.focus(), 60);
      } catch (err) {
        console.error('Error opening staff modal:', err);
      }
    }

    openWhatsAppModal() {
      try {
        if (window.WhatsAppAdminController && typeof window.WhatsAppAdminController.openModal === 'function') {
          window.WhatsAppAdminController.openModal();
        } else if (window.openModal) {
          window.openModal('modal-whatsapp-connect');
        } else {
          document.getElementById('modal-whatsapp-connect')?.classList.add('active');
        }
      } catch (err) {
        console.error('Error opening whatsapp modal:', err);
      }
    }

    copyPublicLink() {
      const url = window.location.origin + window.location.pathname + '#/home';
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => {
          localStorage.setItem(window.AppStore.storageKey('link_tested'), 'true');
          window.AppRouter?.showToast('Link do Studio copiado!');
          this.renderOnboardingChecklist();
        }).catch(() => {
          window.prompt('Copie o link do Studio abaixo:', url);
        });
      } else {
        window.prompt('Copie o link do Studio abaixo:', url);
      }
    }

    shareWhatsAppLink() {
      const url = window.location.origin + window.location.pathname + '#/home';
      localStorage.setItem(window.AppStore.storageKey('link_tested'), 'true');
      this.renderOnboardingChecklist();
      const text = encodeURIComponent(
        `Olá! Nosso agendamento online está disponível no link:\n${url}\nEscolha o melhor dia e horário para você garantir seu atendimento.`
      );
      window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
    }

    toggleMaskValues() {
      this.hideFinanceValues = !this.hideFinanceValues;
      const iconVis = document.getElementById('fin-eye-icon-visible');
      const iconHid = document.getElementById('fin-eye-icon-hidden');
      if (this.hideFinanceValues) {
        if (iconVis) iconVis.style.display = 'none';
        if (iconHid) iconHid.style.display = 'block';
      } else {
        if (iconVis) iconVis.style.display = 'block';
        if (iconHid) iconHid.style.display = 'none';
      }
      this.renderFinance();
    }

    async logout(silent = false) {
      this.closeMobileDrawer();
      const token = (window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '');
      if (token && window.AppStore && typeof window.AppStore.logoutAdmin === 'function') {
        await window.AppStore.logoutAdmin(token);
      }
      try {
        window.AppStore?.clearAdminSession?.();
      } catch (_) {}
      if (this._sessionTimer) {
        clearInterval(this._sessionTimer);
        this._sessionTimer = null;
      }
      this.isAuthenticated = false;
      window.location.hash = '#/home';
      if (!silent && window.AppRouter) {
        window.AppRouter.showToast('Painel bloqueado com segurança.');
      }
    }

    handleSessionExpired() {
      const modal = document.getElementById('admin-login-modal');
      const alreadyPrompting = !this.isAuthenticated && modal && modal.classList.contains('active');

      try {
        window.AppStore?.clearAdminSession?.();
      } catch (_) {}

      if (this._sessionTimer) {
        clearInterval(this._sessionTimer);
        this._sessionTimer = null;
      }
      this.isAuthenticated = false;

      if (alreadyPrompting) return;

      if (window.AppRouter) {
        window.AppRouter.showToast('Sessão expirada por segurança. Digite o PIN para continuar.', 'error');
      }

      if (modal) {
        if (window.openModal) {
          window.openModal('admin-login-modal');
        } else {
          modal.classList.add('active');
        }
        setTimeout(() => document.getElementById('admin-pin-input')?.focus(), 50);
      }
    }

    startSessionWatcher() {
      if (this._sessionTimer) clearInterval(this._sessionTimer);
      this._sessionTimer = setInterval(() => {
        if (!this.isAuthenticated) return;
        const token = (window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '');
        const exp = Number((window.AppStore?.getAdminExpires ? window.AppStore.getAdminExpires() : 0) || 0);
        if (!token || (exp && Date.now() > exp)) {
          this.handleSessionExpired();
        }
      }, 60 * 1000);

      if (!this._visibilitySessionBound && typeof document !== 'undefined') {
        this._visibilitySessionBound = true;
        document.addEventListener('visibilitychange', () => {
          if (document.hidden || !this.isAuthenticated) return;
          const token = (window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '');
          const exp = Number((window.AppStore?.getAdminExpires ? window.AppStore.getAdminExpires() : 0) || 0);
          if (!token || (exp && Date.now() > exp)) {
            this.handleSessionExpired();
          }
        });
      }
    }

    init() {
      try {  } catch (_) {}
      this.bindEvents();
      this.listenStoreChanges();
      this.handleMercadoPagoOAuthReturn();
    }

    handleMercadoPagoOAuthReturn() {
      try {
        const params = new URLSearchParams(window.location.search || '');
        const status = params.get('mp_oauth');
        if (!status) return;
        params.delete('mp_oauth');
        const nextQuery = params.toString();
        const cleanUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash || ''}`;
        window.history.replaceState({}, document.title, cleanUrl);
        setTimeout(() => {
          if (status === 'connected') {
            window.AppRouter?.showToast?.('Mercado Pago conectado com sucesso!');
            window.AppStore?.refresh?.().catch?.(() => {});
          } else if (status === 'cancelled') {
            window.AppRouter?.showToast?.('Autorização do Mercado Pago cancelada.');
          } else {
            window.AppRouter?.showToast?.('Não foi possível concluir a conexão com o Mercado Pago.');
          }
        }, 350);
      } catch (_) {}
    }

    async startMercadoPagoOAuth(btnEl) {
      const token = window.AppStore?.getAdminToken?.() || '';
      if (!token) {
        window.AppRouter?.showToast?.('Faça login no painel para conectar o Mercado Pago.');
        return;
      }
      const prevText = btnEl ? btnEl.textContent : '';
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = 'Abrindo Mercado Pago...';
      }
      try {
        const apiBase = (window.__TENANT__ && window.__TENANT__.apiBase) || '/api';
        const res = await fetch(`${apiBase}/mercadopago/oauth/start`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.authUrl) {
          throw new Error(data?.error || 'OAuth do Mercado Pago indisponível no momento.');
        }
        window.location.href = data.authUrl;
      } catch (err) {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = prevText || 'Conectar com Mercado Pago';
        }
        window.AppRouter?.showToast?.(err.message || 'Erro ao iniciar conexão com Mercado Pago.');
      }
    }

    async disconnectMercadoPagoOAuth(btnEl) {
      const token = window.AppStore?.getAdminToken?.() || '';
      if (!token) return;
      const confirmed = window.confirm('Deseja desconectar a conta do Mercado Pago deste salão? O PIX automático será pausado até reconectar.');
      if (!confirmed) return;

      const prevText = btnEl ? btnEl.textContent : '';
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = 'Desconectando...';
      }
      try {
        const apiBase = (window.__TENANT__ && window.__TENANT__.apiBase) || '/api';
        const res = await fetch(`${apiBase}/mercadopago/oauth/disconnect`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Não foi possível desconectar.');
        }
        await window.AppStore?.refresh?.();
        this.renderSettingsForms();
        this.renderFinance?.();
        window.AppRouter?.showToast?.('Conta do Mercado Pago desconectada.');
      } catch (err) {
        window.AppRouter?.showToast?.(err.message || 'Erro ao desconectar Mercado Pago.');
      } finally {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = prevText || 'Desconectar';
        }
      }
    }

    updateMercadoPagoOAuthUI(settings) {
      const isOAuth = Boolean(settings?.mpOAuthConnected);
      const hasAny = Boolean(settings?.hasMercadoPagoToken);
      const labelName = settings?.mpOAuthNickname || settings?.mpOAuthEmail || (settings?.mpOAuthUserId ? `Conta #${settings.mpOAuthUserId}` : 'Conta vinculada');

      document.querySelectorAll('.js-mp-oauth-connect').forEach((btn) => {
        btn.textContent = isOAuth ? 'Reconectar Mercado Pago' : 'Conectar com Mercado Pago';
      });
      document.querySelectorAll('.js-mp-oauth-disconnect').forEach((btn) => {
        btn.style.display = hasAny ? '' : 'none';
      });

      const badgeText = isOAuth
        ? `✓ Conectado (${labelName})`
        : hasAny
          ? `✓ Token manual (${settings.mercadopagoTokenMasked || 'APP_USR-••••'})`
          : 'Não conectado';
      const badgeClass = hasAny ? 'badge badge-status-completed' : 'badge badge-status-pending';

      ['fin-mp-token-status-badge', 'mp-token-status-badge'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.textContent = badgeText;
          el.className = badgeClass;
        }
      });

      const titleText = isOAuth
        ? `Mercado Pago conectado: ${labelName}`
        : hasAny
          ? 'Token manual ativo no servidor'
          : 'Conecte em 1 clique com sua conta Mercado Pago';
      const descText = isOAuth
        ? 'PIX automático ativo e caindo direto na sua conta Mercado Pago (renovação automática habilitada).'
        : 'Autorize pelo app ou site do Mercado Pago. Os pagamentos PIX caem 100% direto na sua conta, sem copiar tokens.';

      ['fin-mp-oauth-title', 'set-mp-oauth-title'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = titleText;
      });
      ['fin-mp-oauth-desc', 'set-mp-oauth-desc'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = descText;
      });
    }

    listenStoreChanges() {
      window.AppStore.subscribe(() => {
        if (this.isAuthenticated) {
          this.renderKPIs();
          if (this.activeTab === 'home') this.renderHomeOverview();
          if (this.activeTab === 'agenda') this.renderAgenda();
          if (this.activeTab === 'appointments') {
        this.renderClientsCRM();
        this.renderAppointmentsList();
      }
          if (this.activeTab === 'finance') this.renderFinance();
          if (this.activeTab === 'hours') {
            this.renderWorkingHours();
            this.renderBlocks();
          }
          if (this.activeTab === 'services') {
            this.renderCategoriesList();
            this.renderServicesList();
          }
          if (this.activeTab === 'staff') this.renderStaffList();
        }
      });
    }

    bindEvents() {
      // PIN Login Form (Server-side validated with temporary lockout & session token)
      document.getElementById('pin-login-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pinInput = document.getElementById('admin-pin-input');
        const submitBtn = document.querySelector('#pin-login-form button[type="submit"]');
        const feedbackEl = document.getElementById('admin-login-feedback');
        const enteredPin = (pinInput?.value || '').trim();

        if (!enteredPin) return;

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Verificando...';
        }
        if (feedbackEl) {
          feedbackEl.style.display = 'none';
          feedbackEl.textContent = '';
        }

        const result = await window.AppStore.loginAdmin(enteredPin);

        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Entrar no Painel';
        }

        if (result && (result.ok || result.success) && result.token) {
          try {
            window.AppStore?.setAdminSession?.(result.token, result.expiresAt || (Date.now() + 24 * 3600 * 1000));
            
          } catch (_) {}
          if (pinInput) pinInput.value = '';
          this.isAuthenticated = true;
          this.startSessionWatcher();
          if (window.closeModal) {
            window.closeModal('admin-login-modal');
          } else {
            document.getElementById('admin-login-modal')?.classList.remove('active');
          }

          // Always refresh store data with admin authorization
          try { await window.AppStore.refresh(); } catch (_) {}

          this.renderDashboard();
          window.AppRouter.showToast('Login realizado com sucesso');
        } else {
          const errMsg = (result && (result.message || result.error)) ? (result.message || result.error) : 'PIN incorreto. Tente novamente.';
          if (feedbackEl) {
            feedbackEl.textContent = errMsg;
            feedbackEl.style.display = 'block';
          }
          if (pinInput) {
            pinInput.value = '';
            pinInput.focus();
          }
          window.AppRouter.showToast(errMsg);
        }
      });

      // Mandatory First-Access PIN Change Form
      document.getElementById('force-pin-change-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const curPinInput = document.getElementById('force-pin-current');
        const newPinInput = document.getElementById('force-pin-new');
        const confirmPinInput = document.getElementById('force-pin-confirm');
        const feedbackEl = document.getElementById('force-pin-feedback');
        const submitBtn = document.getElementById('force-pin-submit-btn');

        const curPin = this.temporaryCurrentPin || (curPinInput?.value || '').trim();
        const newPin = (newPinInput?.value || '').trim();
        const confirmPin = (confirmPinInput?.value || '').trim();

        if (feedbackEl) {
          feedbackEl.style.display = 'none';
          feedbackEl.textContent = '';
        }

        if (!curPin) {
          if (feedbackEl) {
            feedbackEl.textContent = 'Por favor, informe o PIN atual (ex: 1234).';
            feedbackEl.style.display = 'block';
          }
          curPinInput?.focus();
          return;
        }

        if (!/^\d{6,12}$/.test(newPin)) {
          if (feedbackEl) {
            feedbackEl.textContent = 'O novo PIN deve ser numérico e ter no mínimo 6 dígitos.';
            feedbackEl.style.display = 'block';
          }
          newPinInput?.focus();
          return;
        }

        if (newPin !== confirmPin) {
          if (feedbackEl) {
            feedbackEl.textContent = 'A confirmação do novo PIN não confere.';
            feedbackEl.style.display = 'block';
          }
          confirmPinInput?.focus();
          return;
        }

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Salvando novo PIN...';
        }

        const res = await window.AppStore.changeAdminPin(curPin, newPin);

        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Salvar Novo PIN e Acessar Painel';
        }

        if (res && res.success) {
          if (res.token) {
            try {
              window.AppStore?.setAdminSession?.(res.token, res.expiresAt);
            } catch (_) {}
          }
          if (window.closeModal) {
            window.closeModal('admin-force-pin-modal');
          } else {
            document.getElementById('admin-force-pin-modal')?.classList.remove('active');
          }
          this.temporaryCurrentPin = null;
          this.isAuthenticated = true;
          this.startSessionWatcher();
          try { await window.AppStore.refresh(); } catch (_) {}
          this.renderDashboard();
          window.AppRouter?.showToast?.('PIN alterado com sucesso! Guarde-o com segurança.');
        } else {
          if (feedbackEl) {
            feedbackEl.textContent = (res && res.message) || 'Erro ao alterar o PIN. Verifique os dados e tente novamente.';
            feedbackEl.style.display = 'block';
          }
        }
      });

      // Section Selector Dropdown
      document.getElementById('admin-section-select')?.addEventListener('change', (e) => {
        this.switchTab(e.target.value);
      });

      // Tabs click
      document.querySelectorAll('.admin-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.switchTab(btn.dataset.tab);
        });
      });

      // Navigation handler helper
      const handleNavigation = (tab) => {
        if (!tab) return;
        this.switchTab(tab);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        document.getElementById('mobile-drawer')?.classList.remove('open');
        document.getElementById('mobile-drawer-overlay')?.classList.remove('open');
        this.closeMobileDrawer();
      };

      // Admin Mobile Menu Drawer triggers
      document.getElementById('btn-admin-mobile-menu')?.addEventListener('click', () => {
        this.openMobileDrawer();
      });
      document.getElementById('admin-drawer-overlay')?.addEventListener('click', () => {
        this.closeMobileDrawer();
      });
      document.querySelectorAll('.admin-drawer-close').forEach(btn => {
        btn.addEventListener('click', () => this.closeMobileDrawer());
      });
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.closeMobileDrawer();
      });

      // Bottom Navigation items
      document.querySelectorAll('.admin-nav-item').forEach(btn => {
        btn.addEventListener('click', () => {
          handleNavigation(btn.dataset.tab);
        });
      });

      // Drawer navigation actions
      document.querySelectorAll('.admin-nav-action').forEach(link => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          handleNavigation(link.dataset.tab);
        });
      });

      // Filter Chips in Clientes & Histórico
      document.getElementById('appointments-filter-chips')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.filter-chip');
        if (!btn) return;
        document.querySelectorAll('#appointments-filter-chips .filter-chip').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        this.appointmentFilter = btn.dataset.filter || 'all';
        this.renderAppointmentsList();
      });

      // Period selector in Finance
      document.querySelectorAll('.fin-period-pill').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.fin-period-pill').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.financePeriod = btn.dataset.period || 'today';
          this.renderFinance();
        });
      });

      // Toggle Eye Mask for Finance Values
      document.getElementById('btn-toggle-mask-values')?.addEventListener('click', () => {
        this.hideFinanceValues = !this.hideFinanceValues;
        const iconVis = document.getElementById('fin-eye-icon-visible');
        const iconHid = document.getElementById('fin-eye-icon-hidden');
        if (this.hideFinanceValues) {
          if (iconVis) iconVis.style.display = 'none';
          if (iconHid) iconHid.style.display = 'block';
        } else {
          if (iconVis) iconVis.style.display = 'block';
          if (iconHid) iconHid.style.display = 'none';
        }
        this.renderFinance();
      });

      // Update label when PIX calculation mode changes
      document.getElementById('fin-set-pix-calc-type')?.addEventListener('change', (e) => {
        const lbl = document.getElementById('fin-set-pix-amount-label');
        if (lbl) {
          lbl.textContent = e.target.value === 'percentage'
            ? 'Percentual do Sinal (%)'
            : 'Valor Fixo do Sinal (R$)';
        }
      });

      // Fixed Search Input in Clientes & Histórico
      document.getElementById('appointments-search-input')?.addEventListener('input', (e) => {
        this.appointmentsSearchQuery = (e.target.value || '').toLowerCase().trim();
        this.renderAppointmentsList();
      });

      // Search Input in Pacotes de Clientes
      document.getElementById('admin-client-packages-search')?.addEventListener('input', (e) => {
        this.clientPackagesSearchQuery = (e.target.value || '').toLowerCase().trim();
        this.renderClientPackages();
      });

      // Quick Action: + Registrar Entrada Avulsa
      document.getElementById('btn-quick-income')?.addEventListener('click', () => {
        this.openManualTxModal('income');
      });

      // Quick Action: - Lançar Despesa
      document.getElementById('btn-quick-expense')?.addEventListener('click', () => {
        this.openManualTxModal('expense');
      });

      // Submit Manual Transaction Form
      document.getElementById('manual-transaction-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const type = document.getElementById('manual-tx-type').value;
        const desc = document.getElementById('manual-tx-desc').value.trim();
        const amount = parseFloat(document.getElementById('manual-tx-amount').value) || 0;
        const method = document.getElementById('manual-tx-method').value || 'PIX';

        if (!desc || amount <= 0) return;

        await this.addManualTransaction({
          type,
          description: desc,
          amount,
          method
        });

        document.getElementById('manual-transaction-modal')?.classList.remove('active');
        document.getElementById('manual-transaction-form')?.reset();
        window.AppRouter.showToast(type === 'income' ? 'Entrada avulsa registrada!' : 'Despesa lançada com sucesso!');
      });

      // Finance PIX Form submit
      document.getElementById('finance-pix-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleSaveFinancePix();
      });

      // KPI Minimize / Maximize Toggle (Accordion)
      const toggleKpis = () => {
        const card = document.getElementById('kpi-collapsible-card');
        const text = document.getElementById('kpi-toggle-text');
        this.isMetricsOpen = !this.isMetricsOpen;
        this.kpiCollapsed = !this.isMetricsOpen;
        if (!this.isMetricsOpen) {
          card?.classList.remove('open');
          card?.classList.add('collapsed');
          if (text) text.textContent = 'Expandir';
        } else {
          card?.classList.remove('collapsed');
          card?.classList.add('open');
          if (text) text.textContent = 'Recolher';
        }
      };

      document.getElementById('btn-toggle-kpi')?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleKpis();
      });
      document.getElementById('kpi-toggle-header')?.addEventListener('click', toggleKpis);

      // Agenda Day Stepper & Date Picker
      // Agenda Week Navigation (Autonomia de 4 Semanas)
      document.getElementById('agenda-prev-week')?.addEventListener('click', () => {
        this.shiftSelectedDate(-7);
      });

      document.getElementById('agenda-next-week')?.addEventListener('click', () => {
        this.shiftSelectedDate(7);
      });

      document.getElementById('agenda-prev-day')?.addEventListener('click', () => {
        this.shiftSelectedDate(-1);
      });

      document.getElementById('agenda-next-day')?.addEventListener('click', () => {
        this.shiftSelectedDate(1);
      });

      document.getElementById('agenda-today-btn')?.addEventListener('click', () => {
        this.selectedDate = this.getTodayDateString();
        this.renderAgenda();
      });

      document.getElementById('agenda-date-picker')?.addEventListener('change', (e) => {
        if (e.target.value) {
          this.selectedDate = e.target.value;
          this.renderAgenda();
        }
      });

      // CRM Clientes: Busca e Filtros
      document.getElementById('crm-search-input')?.addEventListener('input', (e) => {
        this.crmSearchQuery = e.target.value;
        this.renderClientsCRM();
      });

      document.querySelectorAll('#crm-filter-chips .filter-chip').forEach(btn => {
        btn.addEventListener('click', (e) => {
          document.querySelectorAll('#crm-filter-chips .filter-chip').forEach(b => b.classList.remove('active'));
          e.currentTarget.classList.add('active');
          this.crmFilter = e.currentTarget.dataset.crmFilter || 'all';
          this.renderClientsCRM();
        });
      });

      // Agenda View Switcher: [ Dia | Semana | Lista ]
      document.querySelectorAll('.agenda-view-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const view = e.currentTarget.dataset.view;
          if (view) this.setAgendaView(view);
        });
      });

      // Agenda Staff Filter Dropdown
      document.getElementById('agenda-staff-filter')?.addEventListener('change', (e) => {
        this.agendaStaffFilter = e.target.value;
        this.renderAgenda();
      });

      // Unified Agenda "+" Action Dropdown
      const actionMenuWrap = document.getElementById('agenda-actions-menu-wrap');
      document.getElementById('agenda-actions-menu-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        actionMenuWrap?.classList.toggle('active');
      });

      document.addEventListener('click', (e) => {
        if (actionMenuWrap && !actionMenuWrap.contains(e.target)) {
          actionMenuWrap.classList.remove('active');
        }
      });

      document.getElementById('btn-action-new-booking')?.addEventListener('click', () => {
        actionMenuWrap?.classList.remove('active');
        this.openPackageBooking();
      });

      document.getElementById('btn-action-block-period')?.addEventListener('click', () => {
        actionMenuWrap?.classList.remove('active');
        this.openBlock();
      });

      document.getElementById('btn-action-extra-slot')?.addEventListener('click', () => {
        actionMenuWrap?.classList.remove('active');
        this.openExtraSlotModal();
      });

      document.getElementById('btn-action-toggle-day')?.addEventListener('click', () => {
        actionMenuWrap?.classList.remove('active');
        this.toggleFullDayBlock();
      });

      // Toggle Full Day Block button in Agenda (backward compat)
      document.getElementById('btn-toggle-full-day-block')?.addEventListener('click', () => {
        this.toggleFullDayBlock();
      });

      // Extra Slot modal triggers
      document.getElementById('btn-open-extra-slot-modal')?.addEventListener('click', () => {
        this.openExtraSlotModal();
      });
      document.getElementById('btn-open-extra-slot-modal-2')?.addEventListener('click', () => {
        this.openExtraSlotModal();
      });

      // Extra Slot form submit
      document.getElementById('extra-slot-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const date = document.getElementById('extra-slot-date-input')?.value;
        const time = document.getElementById('extra-slot-time-input')?.value;
        const note = document.getElementById('extra-slot-note-input')?.value.trim() || '';
        const staffId = document.getElementById('extra-slot-staff-select')?.value || 'all';
        if (!date || !time) return;

        await window.AppStore.addExtraSlot(date, time, note, staffId);
        if (window.closeModal) {
          window.closeModal('extra-slot-modal');
        } else {
          document.getElementById('extra-slot-modal')?.classList.remove('active');
        }
        const stObj = staffId !== 'all' ? (window.AppStore.getStaff() || []).find(s => s.id === staffId) : null;
        const targetLabel = stObj ? `na agenda de ${stObj.name}` : 'para todas as profissionais';
        window.AppRouter.showToast(`Horário extra às ${time}h liberado ${targetLabel}!`);
        this.selectedDate = date;
        this.renderAgenda();
        this.renderBlocks();
      });

      // Reschedule / Edit Appointment form submit
      document.getElementById('reschedule-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this.handleRescheduleSubmit();
      });

      // Settings Form
      document.getElementById('pix-settings-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleSaveSettings();
      });

      // Mercado Pago OAuth 1-click connect / disconnect
      document.querySelectorAll('.js-mp-oauth-connect').forEach((btn) => {
        btn.addEventListener('click', () => this.startMercadoPagoOAuth(btn));
      });
      document.querySelectorAll('.js-mp-oauth-disconnect').forEach((btn) => {
        btn.addEventListener('click', () => this.disconnectMercadoPagoOAuth(btn));
      });

      // Save Working Hours Form
      document.getElementById('btn-save-working-hours')?.addEventListener('click', () => {
        this.handleSaveWorkingHours();
      });

      // Share Link Copy
      document.getElementById('btn-copy-public-link')?.addEventListener('click', () => {
        const url = window.location.origin + window.location.pathname + '#/home';
        navigator.clipboard.writeText(url).then(() => {
          localStorage.setItem(window.AppStore.storageKey('link_tested'), 'true');
          window.AppRouter.showToast('Link do Studio copiado!');
          this.renderOnboardingChecklist();
        });
      });

      // Share WhatsApp message
      document.getElementById('btn-share-whatsapp-link')?.addEventListener('click', () => {
        const url = window.location.origin + window.location.pathname + '#/home';
        localStorage.setItem(window.AppStore.storageKey('link_tested'), 'true');
        this.renderOnboardingChecklist();
        const text = encodeURIComponent(
          `Olá! Nosso agendamento online está disponível no link:\n${url}\nEscolha o melhor dia e horário para você garantir seu atendimento.`
        );
        window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
      });

      // Slot Action Menu triggers (click on free slot in agenda)
      document.getElementById('btn-slot-action-book')?.addEventListener('click', () => {
        const pending = this._pendingSlotAction || {};
        if (window.closeModal) window.closeModal('slot-action-modal');
        else document.getElementById('slot-action-modal')?.classList.remove('active');
        this.openPackageBooking(pending.timeStr || '', pending.staffId || '');
      });
      document.getElementById('btn-slot-action-block')?.addEventListener('click', () => {
        const pending = this._pendingSlotAction || {};
        if (window.closeModal) window.closeModal('slot-action-modal');
        else document.getElementById('slot-action-modal')?.classList.remove('active');
        this.openBlock(pending.staffId || '', pending.timeStr || '');
      });

      // Block slot modal triggers
      document.getElementById('btn-open-block-modal')?.addEventListener('click', () => this.openBlock());
      document.getElementById('btn-open-block-modal-2')?.addEventListener('click', () => this.openBlock());

      // Full-day checkbox inside Block Modal
      document.getElementById('block-full-day-check')?.addEventListener('change', (e) => {
        const wrap = document.getElementById('block-time-range-wrap');
        if (wrap) {
          wrap.style.display = e.target.checked ? 'none' : '';
        }
        if (e.target.checked) {
          const s = document.getElementById('block-start-input');
          const end = document.getElementById('block-end-input');
          if (s) s.value = '00:00';
          if (end) end.value = '23:59';
        }
      });

      // Block slot form submit
      document.getElementById('block-slot-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const date = document.getElementById('block-date-input').value;
        const endDate = document.getElementById('block-end-date-input')?.value || '';
        const fullDay = document.getElementById('block-full-day-check')?.checked || false;
        const start = fullDay ? '00:00' : document.getElementById('block-start-input').value;
        const end = fullDay ? '23:59' : document.getElementById('block-end-input').value;
        const reason = document.getElementById('block-reason-input').value.trim() || (fullDay ? 'Dia Fechado / Folga' : 'Bloqueio de Agenda');
        const staffId = document.getElementById('block-staff-select')?.value || 'all';

        if (!fullDay && start && end) {
          const [sh, sm] = start.split(':').map(Number);
          const sMins = (sh || 0) * 60 + (sm || 0);
          const eMins = this.parseEndTimeMins(end, sMins);
          if (eMins <= sMins) {
            window.AppRouter.showToast('O horário de término do bloqueio deve ser maior que o início.', 'error');
            return;
          }
        }

        try {
          await window.AppStore.addBlock({
            date,
            endDate: endDate || undefined,
            fullDay,
            startTime: start,
            endTime: end,
            reason,
            staffId: staffId !== 'all' ? staffId : undefined
          });
          if (window.closeModal) {
            window.closeModal('block-modal');
          } else {
            document.getElementById('block-modal')?.classList.remove('active');
          }
          const stObj = staffId !== 'all' ? (window.AppStore.getStaff() || []).find(s => s.id === staffId) : null;
          const targetLabel = stObj ? `na agenda de ${stObj.name}` : 'no salão inteiro';
          window.AppRouter.showToast(endDate && endDate > date ? `Período bloqueado ${targetLabel}!` : `Bloqueio registrado ${targetLabel}!`);
          this.renderAgenda();
          this.renderBlocks();
        } catch (err) {
          console.error('[Block Submit Error]:', err);
          window.AppRouter.showToast(err.message || 'Não foi possível salvar o bloqueio. Tente novamente.', 'error');
        }
      });

      // Category Section modal triggers
      const btnOpenCat = document.getElementById('btn-open-category-modal');
      if (btnOpenCat && !btnOpenCat.dataset.bound) {
        btnOpenCat.dataset.bound = 'true';
        btnOpenCat.addEventListener('click', (e) => {
          e.preventDefault();
          this.openCategoryModal();
        });
      }

      // Create / Edit Category Form submit
      document.getElementById('category-create-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = document.getElementById('modal-cat-id').value.trim();
        const name = document.getElementById('modal-cat-name').value.trim();
        const order = parseInt(document.getElementById('modal-cat-order').value, 10) || 1;

        if (!name) return;

        const submitBtn = e.target.querySelector('button[type="submit"]') || e.submitter;
        const originalText = submitBtn ? submitBtn.innerHTML : 'Salvar';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = 'Salvando...';
        }

        try {
          const res = await window.AppStore.saveCategory({
            id: id || ("cat-" + Date.now()),
            name,
            order,
            active: true
          });

          if (window.closeModal) {
            window.closeModal('category-modal');
          } else {
            document.getElementById('category-modal')?.classList.remove('active');
          }

          if (res && res.error) {
            window.AppRouter?.showToast?.(res.error, 'error');
            return;
          }

          window.AppRouter?.showToast?.(id ? 'Seção atualizada!' : 'Seção criada com sucesso!', 'success');
          this.renderCategoriesList();
          this.renderServicesList();
          this.populateServiceCategorySelect();
        } catch (err) {
          console.error('[Category Submit Error]:', err);
          window.AppRouter?.showToast?.(err.message || 'Erro ao salvar seção.', 'error');
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalText;
          }
        }
      });

      // Service & Package modal triggers
      document.getElementById('btn-open-service-modal')?.addEventListener('click', () => {
        document.getElementById('service-create-form')?.reset();
        const idEl = document.getElementById('modal-srv-id');
        if (idEl) idEl.value = '';
        const titleEl = document.getElementById('service-modal-title');
        if (titleEl) titleEl.textContent = 'Cadastrar Procedimento ou Pacote';
        const activeEl = document.getElementById('modal-srv-active');
        if (activeEl) activeEl.value = 'true';
        const customWrap = document.getElementById('modal-srv-custom-image-wrap');
        if (customWrap) customWrap.style.display = 'none';
        this.uploadedServiceImageDataUrl = null;

        const payRuleEl = document.getElementById('modal-srv-payment-rule');
        if (payRuleEl) payRuleEl.value = 'inherit';
        const customDepCheck = document.getElementById('modal-srv-custom-deposit-enabled');
        if (customDepCheck) customDepCheck.checked = false;
        const customDepWrap = document.getElementById('modal-srv-custom-deposit-wrap');
        if (customDepWrap) customDepWrap.style.display = 'none';
        const customDepAmt = document.getElementById('modal-srv-custom-deposit-amount');
        if (customDepAmt) customDepAmt.value = '';

        document.getElementById('modal-package-fields').style.display = 'none';
        document.getElementById('modal-single-duration-field').style.display = 'block';
        this.populateServiceCategorySelect();

        const catSelect = document.getElementById('modal-srv-category');
        if (catSelect) {
          catSelect.style.pointerEvents = 'auto';
          catSelect.style.background = '#FFFFFF';
          catSelect.style.color = 'inherit';
        }
        const hint = document.getElementById('modal-srv-category-hint');
        if (hint) {
          hint.style.display = 'none';
        }

        const dateRangeCheck = document.getElementById('modal-srv-daterange-enabled');
        if (dateRangeCheck) dateRangeCheck.checked = false;
        const dateRangeWrap = document.getElementById('modal-srv-daterange-wrap');
        if (dateRangeWrap) dateRangeWrap.style.display = 'none';
        const startInput = document.getElementById('modal-srv-start-date');
        if (startInput) startInput.value = '';
        const endInput = document.getElementById('modal-srv-end-date');
        if (endInput) endInput.value = '';

        const specDaysCheck = document.getElementById('modal-srv-specialdays-enabled');
        if (specDaysCheck) specDaysCheck.checked = false;
        const specDaysWrap = document.getElementById('modal-srv-specialdays-wrap');
        if (specDaysWrap) specDaysWrap.style.display = 'none';
        const modeAllRadio = document.getElementById('modal-srv-specialdays-mode-all');
        if (modeAllRadio) modeAllRadio.checked = true;
        const specDaysListWrap = document.getElementById('modal-srv-specialdays-list-wrap');
        if (specDaysListWrap) specDaysListWrap.style.display = 'none';
        document.querySelectorAll('#modal-srv-specialdays-pills .specday-pill').forEach(p => p.classList.add('active'));
        const specStart = document.getElementById('modal-srv-specialdays-start');
        if (specStart) specStart.value = '08:30';
        const specEnd = document.getElementById('modal-srv-specialdays-end');
        if (specEnd) specEnd.value = '19:00';

        const advanceCheck = document.getElementById('modal-srv-advance-enabled');
        if (advanceCheck) advanceCheck.checked = false;
        const advanceWrap = document.getElementById('modal-srv-advance-wrap');
        if (advanceWrap) advanceWrap.style.display = 'none';
        const advanceDaysInput = document.getElementById('modal-srv-advance-days');
        if (advanceDaysInput) advanceDaysInput.value = '';

        this.populateServiceStaffCheckboxes([]);
      if (window.openModal) {
        window.openModal('service-modal');
      } else {
        document.getElementById('service-modal')?.classList.add('active');
      }
      });

      document.getElementById('modal-srv-daterange-enabled')?.addEventListener('change', (e) => {
        const wrap = document.getElementById('modal-srv-daterange-wrap');
        if (wrap) wrap.style.display = e.target.checked ? 'block' : 'none';
      });

      document.getElementById('modal-srv-specialdays-enabled')?.addEventListener('change', (e) => {
        const wrap = document.getElementById('modal-srv-specialdays-wrap');
        if (wrap) wrap.style.display = e.target.checked ? 'block' : 'none';
      });

      document.querySelectorAll('input[name="modal-srv-specialdays-mode"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
          const listWrap = document.getElementById('modal-srv-specialdays-list-wrap');
          if (listWrap) listWrap.style.display = e.target.value === 'custom' ? 'block' : 'none';
        });
      });

      document.querySelectorAll('#modal-srv-specialdays-pills .specday-pill').forEach(pill => {
        pill.addEventListener('click', () => {
          pill.classList.toggle('active');
        });
      });

      document.getElementById('modal-srv-advance-enabled')?.addEventListener('change', (e) => {
        const wrap = document.getElementById('modal-srv-advance-wrap');
        if (wrap) wrap.style.display = e.target.checked ? 'block' : 'none';
      });

      document.getElementById('modal-srv-custom-deposit-enabled')?.addEventListener('change', (e) => {
        const wrap = document.getElementById('modal-srv-custom-deposit-wrap');
        if (wrap) wrap.style.display = e.target.checked ? 'block' : 'none';
      });

      document.getElementById('modal-srv-custom-deposit-type')?.addEventListener('change', (e) => {
        const lbl = document.getElementById('modal-srv-custom-deposit-label');
        if (lbl) lbl.textContent = e.target.value === 'percentage' ? 'Percentual (%)' : 'Valor Fixo (R$)';
      });

      document.getElementById('modal-srv-type')?.addEventListener('change', (e) => {
        const isPackage = e.target.value === 'package';
        document.getElementById('modal-package-fields').style.display = isPackage ? 'block' : 'none';
        document.getElementById('modal-single-duration-field').style.display = isPackage ? 'none' : 'block';
        if (isPackage) {
          this.populateCatalogPackageChecklist(document.getElementById('modal-srv-id')?.value || '');
        }
      });

      document.getElementById('modal-srv-pkg-search')?.addEventListener('input', (e) => {
        this.catalogPkgSearchQuery = (e.target.value || '').trim().toLowerCase();
        this.populateCatalogPackageChecklist(document.getElementById('modal-srv-id')?.value || '');
      });

      document.getElementById('modal-srv-pkg-clear-btn')?.addEventListener('click', () => {
        this.catalogPkgSelectedServiceIds = [];
        this.populateCatalogPackageChecklist(document.getElementById('modal-srv-id')?.value || '');
      });

      document.getElementById('modal-cpkg-service-search')?.addEventListener('input', (e) => {
        this.clientPkgSearchQuery = (e.target.value || '').trim().toLowerCase();
        this.populateClientPackageChecklist();
      });

      document.getElementById('modal-cpkg-clear-btn')?.addEventListener('click', () => {
        this.clientPkgSelectedServiceIds = [];
        const customNameEl = document.getElementById('modal-cpkg-custom-name');
        if (customNameEl) customNameEl.value = '';
        this.populateClientPackageChecklist();
      });

      document.getElementById('modal-srv-image')?.addEventListener('change', (e) => {
        const customWrap = document.getElementById('modal-srv-custom-image-wrap');
        if (customWrap) {
          customWrap.style.display = e.target.value === 'custom' ? 'block' : 'none';
        }
      });

      document.getElementById('modal-srv-image-file')?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            const maxDim = 560;
            let w = img.width;
            let h = img.height;
            if (w > maxDim || h > maxDim) {
              if (w > h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
              } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
              }
            }
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            this.uploadedServiceImageDataUrl = canvas.toDataURL('image/jpeg', 0.78);
            const urlInput = document.getElementById('modal-srv-image-url');
            if (urlInput) urlInput.value = 'Foto carregada do dispositivo ✓';
          };
          img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
      });

      // Create / Edit Service Form submit
      document.getElementById('service-create-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const existingId = document.getElementById('modal-srv-id')?.value.trim() || '';
        const type = document.getElementById('modal-srv-type').value;
        const isPackage = type === 'package';
        const active = document.getElementById('modal-srv-active')?.value !== 'false';
        const name = document.getElementById('modal-srv-name').value.trim();
        const category = document.getElementById('modal-srv-category').value.trim();
        const price = parseFloat(document.getElementById('modal-srv-price').value) || 0;
        const sessionsCount = isPackage ? Math.max(1, parseInt(document.getElementById('modal-srv-sessions').value, 10) || 1) : 1;
        const duration = isPackage 
          ? (parseInt(document.getElementById('modal-srv-pkg-duration').value, 10) || 60)
          : (parseInt(document.getElementById('modal-srv-duration').value, 10) || 60);
        const maintenanceIntervalDays = Math.max(0, parseInt(document.getElementById('modal-srv-maintenance-days')?.value, 10) || 0);
        const description = document.getElementById('modal-srv-desc').value.trim();
        if (!name) { window.AppRouter.showToast('Informe o nome do procedimento.', 'error'); return; }
        if (!category) { window.AppRouter.showToast('Escolha a seção do catálogo.', 'error'); return; }
        if (!(price >= 0)) { window.AppRouter.showToast('Informe um valor válido.', 'error'); return; }

        const paymentRule = document.getElementById('modal-srv-payment-rule')?.value || 'inherit';
        const customDepEnabled = document.getElementById('modal-srv-custom-deposit-enabled')?.checked;
        const customDepositType = customDepEnabled ? (document.getElementById('modal-srv-custom-deposit-type')?.value || 'percentage') : '';
        const customDepositAmount = customDepEnabled ? (parseFloat(document.getElementById('modal-srv-custom-deposit-amount')?.value) || 0) : 0;

        const imgSelectVal = document.getElementById('modal-srv-image')?.value || (window.AppStore?.getDefaultServiceImage?.() || '/tenants/_default/assets/placeholder-service.svg');
        let image = imgSelectVal;
        if (imgSelectVal === 'custom') {
          const customUrl = document.getElementById('modal-srv-image-url')?.value.trim() || '';
          image = this.uploadedServiceImageDataUrl || (customUrl.startsWith('http') || customUrl.startsWith('assets/') || customUrl.startsWith('data:') || (customUrl.startsWith('/api/t/') || customUrl.startsWith('/tenants/') || customUrl.startsWith('/mock-storage/')) ? customUrl : (window.AppStore?.getDefaultServiceImage?.() || '/tenants/_default/assets/placeholder-service.svg'));
        }

        const dateRangeEnabled = document.getElementById('modal-srv-daterange-enabled')?.checked || false;
        const startDate = dateRangeEnabled ? (document.getElementById('modal-srv-start-date')?.value || '') : '';
        const endDate = dateRangeEnabled ? (document.getElementById('modal-srv-end-date')?.value || '') : '';
        const specialDaysEnabled = dateRangeEnabled && (document.getElementById('modal-srv-specialdays-enabled')?.checked || false);
        const specialDaysMode = document.querySelector('input[name="modal-srv-specialdays-mode"]:checked')?.value || 'all';
        const specialDaysList = Array.from(document.querySelectorAll('#modal-srv-specialdays-pills .specday-pill.active'))
          .map(p => parseInt(p.dataset.dow, 10))
          .filter(n => !isNaN(n));
        const specialDaysStart = document.getElementById('modal-srv-specialdays-start')?.value || '08:30';
        const specialDaysEnd = document.getElementById('modal-srv-specialdays-end')?.value || '19:00';
        const advanceEnabled = document.getElementById('modal-srv-advance-enabled')?.checked || false;
        const advanceDays = advanceEnabled ? (parseInt(document.getElementById('modal-srv-advance-days')?.value, 10) || 0) : 0;

        const payload = {
          specialDaysEnabled,
          specialDaysMode,
          specialDaysList,
          specialDaysStart,
          specialDaysEnd,
          name,
          category,
          price,
          duration,
          maintenanceIntervalDays,
          isPackage,
          isAddon: false,
          sessionsCount,
          includedServiceIds: isPackage ? [...(this.catalogPkgSelectedServiceIds || [])] : [],
          description,
          image,
          paymentRule,
          customDepositType,
          customDepositAmount,
          dateRangeEnabled,
          startDate,
          endDate,
          advanceEnabled,
          advanceDays,
          assignedStaffIds: this.getSelectedServiceStaffIds(),
          active
        };

        const submitBtn = e.target.querySelector('button[type="submit"]') || e.submitter;
        const originalBtnText = submitBtn ? submitBtn.innerHTML : 'Salvar';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = 'Salvando no catálogo...';
        }

        try {
          if (existingId) {
            await window.AppStore.updateService(existingId, payload);
            window.AppRouter.showToast('Item atualizado no catálogo com sucesso!', 'success');
          } else {
            await window.AppStore.addService(payload);
            window.AppRouter.showToast(isPackage ? 'Pacote criado com sucesso!' : 'Procedimento cadastrado com sucesso!', 'success');
          }

          if (window.closeModal) {
            window.closeModal('service-modal');
          } else {
            document.getElementById('service-modal')?.classList.remove('active');
          }
          this.renderServicesList();
        } catch (err) {
          console.error('[Service Submit Error]:', err);
          window.AppRouter.showToast(err.message || 'Erro ao salvar procedimento. Verifique os dados e tente novamente.', 'error');
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalBtnText;
          }
        }
      });

      // Autocomplete inteligente de clientes (busca rápida por nome ou WhatsApp)
      this.setupClientAutocomplete('pkg-client-name', 'pkg-client-suggestions', 'pkg-client-phone', 'pkg-client-pkg-badge');
      this.setupClientAutocomplete('modal-cpkg-client-name', 'modal-cpkg-client-suggestions', 'modal-cpkg-client-phone');
      this.setupPhoneMask('pkg-client-phone');
      this.setupPhoneMask('modal-cpkg-client-phone');

      // Package / Manual Booking Session Modal triggers
      document.getElementById('btn-open-package-booking-modal')?.addEventListener('click', () => {
        this.openPackageBooking();
      });

      // Package / Manual Booking Multi-Service Search & Clear
      document.getElementById('pkg-service-search')?.addEventListener('input', (e) => {
        this.manualServiceSearch = (e.target.value || '').trim().toLowerCase();
        this.populatePackageBookingSelect();
      });

      document.getElementById('pkg-clear-services-btn')?.addEventListener('click', () => {
        this.manualSelectedServiceIds = [];
        this.populatePackageBookingSelect();
        this.updatePackageBookingStaffOptions(this.manualPrefillStaffId);
      });

      document.getElementById('package-booking-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (this._isSubmittingManualBooking) return;
        const errorBannerEl = document.getElementById('pkg-booking-error');
        if (errorBannerEl) {
          errorBannerEl.style.display = 'none';
          errorBannerEl.textContent = '';
        }

        const clientName = document.getElementById('pkg-client-name').value.trim();
        const clientPhone = document.getElementById('pkg-client-phone').value.trim();
        const selectedServices = this.getManualSelectedServices();

        if (selectedServices.length === 0) {
          const msg = 'Selecione pelo menos 1 procedimento para agendar.';
          if (errorBannerEl) {
            errorBannerEl.textContent = msg;
            errorBannerEl.style.display = 'block';
            errorBannerEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
          window.AppRouter.showToast(msg, 'error');
          return;
        }

        const primarySrv = selectedServices[0];
        const extraAddons = selectedServices.slice(1).map(s => ({
          id: s.id,
          name: s.name,
          price: Number(s.price || 0),
          duration: parseInt(s.duration, 10) || 60
        }));

        const combinedName = selectedServices.map(s => s.name).join(' + ');
        const duration = selectedServices.reduce((acc, s) => acc + (parseInt(s.duration, 10) || 60), 0);
        const totalPrice = Math.round(selectedServices.reduce((acc, s) => acc + (parseFloat(s.price) || 0), 0) * 100) / 100;
        const sessionNote = document.getElementById('pkg-session-note').value.trim();

        const staffSelect = document.getElementById('pkg-staff-select');
        const staffId = staffSelect?.value || '';
        const staffName = staffSelect?.options[staffSelect.selectedIndex]?.dataset.name || 'Profissional';

        const statusSelect = document.getElementById('pkg-status-select');
        const status = statusSelect?.value || 'confirmed';
        const pixStatus = status === 'confirmed' ? 'paid' : 'pending';

        const date = document.getElementById('pkg-date').value;
        const time = document.getElementById('pkg-time').value;

        const submitBtn = e.target.querySelector('button[type="submit"]');
        const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
        this._isSubmittingManualBooking = true;
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Registrando...';
        }

        try {
          await window.AppStore.createAppointment({
            clientName,
            clientPhone,
            serviceId: primarySrv.id,
            serviceName: sessionNote ? `${combinedName} (${sessionNote})` : combinedName,
            servicePrice: Number(primarySrv.price || 0),
            addons: extraAddons,
            totalPrice,
            date,
            time,
            duration,
            staffId,
            staffName,
            status,
            pixStatus,
            createdByAdmin: true,
            notes: sessionNote || 'Agendado manualmente pelo painel'
          });
        } catch (err) {
          const errMsg = (err && err.message) || 'Não foi possível registrar o agendamento.';
          if (errorBannerEl) {
            errorBannerEl.textContent = errMsg;
            errorBannerEl.style.display = 'block';
            errorBannerEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
          window.AppRouter.showToast(errMsg, 'error');
          if (err && err.status === 401) {
            this.handleSessionExpired();
          }
          return;
        } finally {
          this._isSubmittingManualBooking = false;
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalBtnHtml;
          }
        }

        if (window.closeModal) {
          window.closeModal('package-booking-modal');
        } else {
          document.getElementById('package-booking-modal')?.classList.remove('active');
        }
        this.manualSelectedServiceIds = [];
        this.manualServiceSearch = '';
        document.getElementById('package-booking-form')?.reset();
        const badgeResetEl = document.getElementById('pkg-client-pkg-badge');
        if (badgeResetEl) { badgeResetEl.style.display = 'none'; badgeResetEl.innerHTML = ''; }
        const suggestionsResetEl = document.getElementById('pkg-client-suggestions');
        if (suggestionsResetEl) { suggestionsResetEl.style.display = 'none'; suggestionsResetEl.innerHTML = ''; }
        window.AppRouter.showToast(selectedServices.length > 1
          ? `${selectedServices.length} procedimentos agendados com sucesso!`
          : 'Agendamento registrado na agenda!');
        this.selectedDate = date;
        this.renderAgenda();
        this.renderClientsCRM();
        this.renderAppointmentsList();
        this.renderKPIs();
      });

      // Filter tabs in Services
      document.getElementById('admin-filter-srv-all')?.addEventListener('click', () => {
        this.setServiceFilter('all');
      });
      document.getElementById('admin-filter-srv-single')?.addEventListener('click', () => {
        this.setServiceFilter('single');
      });
      document.getElementById('admin-filter-srv-packages')?.addEventListener('click', () => {
        this.setServiceFilter('package');
      });

      // Real-time catalog search
      document.getElementById('catalog-search-input')?.addEventListener('input', (e) => {
        this.catalogSearchQuery = (e.target.value || '').trim().toLowerCase();
        this.renderUnifiedCatalog();
      });

      // Close catalog section dropdown menus when clicking outside
      document.addEventListener('click', (e) => {
        if (!e.target.closest('.btn-section-menu-wrap')) {
          this.closeAllSectionMenus();
        }
      });

      // Staff Modal trigger
      document.getElementById('btn-open-staff-modal')?.addEventListener('click', () => {
        document.getElementById('staff-create-form')?.reset();
        const idEl = document.getElementById('modal-staff-id');
        if (idEl) idEl.value = '';
        const titleEl = document.getElementById('staff-modal-title');
        if (titleEl) titleEl.textContent = 'Cadastrar Profissional na Equipe';
        const colorEl = document.getElementById('modal-staff-color');
        if (colorEl) colorEl.value = '#1B3629';
        const customCheck = document.getElementById('modal-staff-custom-hours-enabled');
        if (customCheck) customCheck.checked = false;
        const wrap = document.getElementById('modal-staff-hours-wrap');
        if (wrap) wrap.style.display = 'none';
        this.renderStaffWorkingHoursEditor(null);
        document.getElementById('staff-modal')?.classList.add('active');
      });

      // Toggle horários personalizados de colaboradora
      document.getElementById('modal-staff-custom-hours-enabled')?.addEventListener('change', (e) => {
        const wrap = document.getElementById('modal-staff-hours-wrap');
        if (wrap) wrap.style.display = e.target.checked ? 'block' : 'none';
      });

      // Staff Form submit (Create or Update com validação e feedback de erro)
      document.getElementById('staff-create-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const existingId = document.getElementById('modal-staff-id')?.value.trim() || '';
        const name = document.getElementById('modal-staff-name').value.trim();
        const role = document.getElementById('modal-staff-role').value.trim();
        const phone = document.getElementById('modal-staff-phone').value.trim();
        const active = document.getElementById('modal-staff-active').value === 'true';
        const color = document.getElementById('modal-staff-color')?.value || '#1B3629';
        const customHoursEnabled = Boolean(document.getElementById('modal-staff-custom-hours-enabled')?.checked);

        let workingHours = null;
        if (customHoursEnabled) {
          workingHours = {};
          for (let d = 0; d <= 6; d++) {
            const actEl = document.getElementById(`staff-wh-active-${d}`);
            const sEl = document.getElementById(`staff-wh-start-${d}`);
            const eEl = document.getElementById(`staff-wh-end-${d}`);
            const lunchCheckEl = document.getElementById(`staff-wh-lunch-enabled-${d}`);
            const lsEl = document.getElementById(`staff-wh-ls-${d}`);
            const leEl = document.getElementById(`staff-wh-le-${d}`);
            const hasLunch = lunchCheckEl ? lunchCheckEl.checked : Boolean(lsEl?.value && leEl?.value);
            workingHours[d] = {
              active: actEl ? actEl.checked : false,
              start: sEl ? sEl.value : '08:00',
              end: eEl ? eEl.value : '18:00',
              lunchStart: (hasLunch && lsEl?.value && leEl?.value) ? lsEl.value : '',
              lunchEnd: (hasLunch && lsEl?.value && leEl?.value) ? leEl.value : ''
            };
          }
        }

        const submitBtn = e.target.querySelector('button[type="submit"]') || e.submitter;
        const originalBtnText = submitBtn ? submitBtn.innerHTML : 'Salvar Profissional';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = 'Salvando na equipe...';
        }

        try {
          const payload = { name, role, phone, color, active, customHoursEnabled, workingHours };
          if (existingId) {
            await window.AppStore.updateStaff(existingId, payload);
            window.AppRouter.showToast('Dados da colaboradora atualizados com sucesso!', 'success');
          } else {
            await window.AppStore.addStaff(payload);
            window.AppRouter.showToast('Profissional cadastrada na equipe com sucesso!', 'success');
          }
          if (window.closeModal) {
            window.closeModal('staff-modal');
          } else {
            document.getElementById('staff-modal')?.classList.remove('active');
          }
          this.renderStaffList();
        } catch (err) {
          console.error('[Staff Submit Error]:', err);
          window.AppRouter.showToast(err.message || 'Erro ao salvar colaboradora. Tente novamente.', 'error');
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalBtnText;
          }
        }
      });
    }

    switchTab(tabKey, subSection = '') {
      if (tabKey === 'clientPackages') tabKey = 'client-packages';
      this.activeTab = tabKey || 'home';
      this.activeSubSection = subSection || '';
      const activeKey = this.activeTab;

      // Update dropdown select if exists
      const select = document.getElementById('admin-section-select');
      if (select && select.value !== activeKey) {
        select.value = activeKey;
      }

      // Switch pane display
      document.querySelectorAll('.admin-tab-pane').forEach(pane => pane.style.display = 'none');
      let target = document.getElementById(`admin-pane-${activeKey}`);
      if (!target && activeKey === 'client-packages') {
        target = document.getElementById('admin-pane-clientPackages');
      }
      if (target) target.style.display = 'block';

      // Canonical 6-Area mapping for Desktop Sidebar (strictly 1 active item)
      const desktopAreaMap = {
        home: 'home',
        agenda: 'agenda',
        appointments: 'appointments',
        services: 'services',
        'client-packages': 'services',
        clientPackages: 'services',
        finance: 'finance',
        settings: 'settings',
        hours: 'settings',
        staff: 'settings',
        whatsapp: 'settings',
        more: 'settings'
      };
      const canonicalDesktopArea = desktopAreaMap[activeKey] || 'home';

      // Canonical 5-Tab mapping for Mobile Bottom Bar (strictly 1 active item)
      const mobileBottomMap = {
        home: 'home',
        agenda: 'agenda',
        appointments: 'appointments',
        services: 'services',
        'client-packages': 'services',
        clientPackages: 'services',
        finance: 'more',
        settings: 'more',
        hours: 'more',
        staff: 'more',
        whatsapp: 'more',
        more: 'more'
      };
      const canonicalMobileTab = mobileBottomMap[activeKey] || 'home';

      // Titles & Breadcrumbs dictionary
      const tabTitles = {
        home: 'Hoje',
        agenda: 'Agenda',
        appointments: 'Clientes',
        services: 'Serviços',
        'client-packages': 'Pacotes Vendidos',
        clientPackages: 'Pacotes Vendidos',
        finance: 'Financeiro',
        settings: 'Configurações',
        hours: 'Horários e Bloqueios',
        staff: 'Equipe de Profissionais',
        whatsapp: 'WhatsApp e Automações',
        more: 'Mais Opções'
      };

      const breadcrumbsMap = {
        'client-packages': { parentTab: 'services', parentLabel: 'Serviços', currentLabel: 'Pacotes Vendidos' },
        hours: { parentTab: 'settings', parentLabel: 'Configurações', currentLabel: 'Horários e Bloqueios' },
        staff: { parentTab: 'settings', parentLabel: 'Configurações', currentLabel: 'Equipe' },
        whatsapp: { parentTab: 'settings', parentLabel: 'Configurações', currentLabel: 'WhatsApp e Automações' },
        settings: subSection ? {
          parentTab: 'settings',
          parentLabel: 'Configurações',
          currentLabel: subSection === 'pix' ? 'Pagamento PIX' : (subSection === 'security' ? 'Segurança' : (subSection === 'rules' ? 'Regras da Agenda Online' : 'Estúdio'))
        } : null
      };

      // Update top header active title
      const topTitle = document.getElementById('admin-top-active-title');
      if (topTitle && tabTitles[activeKey]) {
        topTitle.textContent = tabTitles[activeKey];
      }

      // Update simple breadcrumb bar when inside a sub-screen
      const breadcrumbBar = document.getElementById('admin-top-breadcrumb');
      const bcInfo = breadcrumbsMap[activeKey];
      if (breadcrumbBar) {
        if (bcInfo) {
          breadcrumbBar.style.display = 'flex';
          breadcrumbBar.innerHTML = `
            <button type="button" class="admin-bc-link" onclick="AdminController.switchTab('${bcInfo.parentTab}')">${bcInfo.parentLabel}</button>
            <span class="admin-bc-sep" aria-hidden="true">›</span>
            <span class="admin-bc-current">${bcInfo.currentLabel}</span>
          `;
        } else {
          breadcrumbBar.style.display = 'none';
          breadcrumbBar.innerHTML = '';
        }
      }

      // Toggle contextual sub-navigation bars (Serviços & Configurações)
      const servicesSubnav = document.getElementById('admin-services-subnav');
      if (servicesSubnav) {
        const inServicesArea = (activeKey === 'services' || activeKey === 'client-packages');
        servicesSubnav.style.display = inServicesArea ? 'flex' : 'none';
        if (inServicesArea) {
          servicesSubnav.querySelectorAll('.admin-subnav-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.subtab === activeKey);
          });
        }
      }

      const settingsSubnav = document.getElementById('admin-settings-subnav');
      if (settingsSubnav) {
        const inSettingsArea = ['settings', 'hours', 'staff', 'whatsapp'].includes(activeKey);
        settingsSubnav.style.display = inSettingsArea ? 'flex' : 'none';
        if (inSettingsArea) {
          const activeSubKey = activeKey === 'settings' ? (subSection || 'studio') : activeKey;
          settingsSubnav.querySelectorAll('.admin-subnav-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.subtab === activeSubKey);
          });
        }
      }

      // Filter/scroll settings cards when inside #admin-pane-settings
      if (activeKey === 'settings') {
        const targetCardId = subSection === 'pix'
          ? 'settings-card-pix'
          : (subSection === 'security' ? 'settings-card-security' : (subSection === 'rules' ? 'settings-card-rules' : ''));
        if (targetCardId) {
          setTimeout(() => {
            document.getElementById(targetCardId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 60);
        }
      }

      if (['home', 'agenda', 'appointments', 'finance'].includes(activeKey) &&
          this.isAuthenticated &&
          window.AppStore &&
          typeof window.AppStore.pollDynamicData === 'function' &&
          (Date.now() - (window.AppStore._lastDynamicPollAt || 0) >= 3000)) {
        window.AppStore.pollDynamicData().catch(() => {});
      }

      if (activeKey === 'home') {
        this.renderHomeOverview();
      } else if (activeKey === 'agenda') {
        this.renderAgenda();
      } else if (activeKey === 'appointments') {
        this.renderClientsCRM();
        this.renderAppointmentsList();
      } else if (activeKey === 'finance') {
        this.renderFinance();
      } else if (activeKey === 'hours') {
        this.renderWorkingHours();
        this.renderBlocks();
      } else if (activeKey === 'services') {
        this.renderCategoriesList();
        this.renderServicesList();
      } else if (activeKey === 'staff') {
        this.renderStaffList();
      } else if (activeKey === 'clientPackages' || activeKey === 'client-packages') {
        this.renderClientPackages();
      } else if (activeKey === 'whatsapp') {
        if (window.WhatsAppAdmin && typeof window.WhatsAppAdmin.loadAutomations === 'function') {
          window.WhatsAppAdmin.loadAutomations();
        }
      } else if (activeKey === 'settings') {
        this.renderSettingsForms();
      }

      // Strictly ONE active item in Desktop Sidebar
      document.querySelectorAll('#admin-desktop-sidebar .admin-sidebar-item').forEach(item => {
        item.classList.toggle('active', item.dataset.tab === canonicalDesktopArea);
      });

      // Strictly ONE active item in Mobile Drawer
      const drawerItems = Array.from(document.querySelectorAll('#admin-mobile-drawer .admin-sidebar-item'));
      const exactDrawerMatch = drawerItems.some(i => i.dataset.tab === activeKey);
      drawerItems.forEach(item => {
        const match = exactDrawerMatch
          ? item.dataset.tab === activeKey
          : item.dataset.tab === canonicalDesktopArea;
        item.classList.toggle('active', match);
      });

      // Strictly ONE active item in Mobile Bottom Bar
      document.querySelectorAll('.admin-bottom-nav .admin-nav-item').forEach(item => {
        item.classList.toggle('active', item.dataset.tab === canonicalMobileTab);
      });
    }

    renderHomeOverview() {
      this.renderKPIs();
      this.renderOnboardingChecklist();
      const todayStr = this.getTodayDateString();
      const now = new Date();

      // Dynamic Studio Name
      const settings = window.AppStore.getSettings() || {};
      const studioName = settings.studioName || 'Studio';
      document.querySelectorAll('.brand-dynamic-name').forEach(el => el.textContent = studioName);

      // 1. Time-based Greeting
      const hour = now.getHours();
      let greeting = 'Olá!';
      if (hour >= 5 && hour < 12) greeting = 'Bom dia! ☀️';
      else if (hour >= 12 && hour < 18) greeting = 'Boa tarde! ☕';
      else greeting = 'Boa noite! 🌙';

      const greetingEl = document.getElementById('dash-greeting');
      if (greetingEl) greetingEl.textContent = greeting;

      // 2. Date Subtitle
      const subtitle = document.getElementById('home-today-date-subtitle');
      if (subtitle) {
        const dateObj = new Date(todayStr + "T12:00:00");
        const formattedDate = dateObj.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
        subtitle.textContent = formattedDate.charAt(0).toUpperCase() + formattedDate.slice(1);
      }

      // 3. Próximo Atendimento Hero Card
      const appointments = window.AppStore.getAppointments();
      const todayApts = appointments
        .filter(a => a.date === todayStr && a.status !== 'cancelled' && a.status !== 'rejected')
        .sort((a, b) => (a.time || '').localeCompare(b.time || ''));

      const nextCardEl = document.getElementById('dash-next-card');
      if (nextCardEl) {
        const currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const nextApt = todayApts.find(a => (a.time || '') >= currentTimeStr && a.status !== 'completed') || 
                        todayApts.find(a => a.status === 'confirmed');

        if (nextApt) {
          const cleanPhone = (nextApt.clientPhone || '').replace(/\D/g, '');
          const waPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
          const waMsg = encodeURIComponent(`Olá, ${nextApt.clientName}! Confirmando seu horário hoje às ${nextApt.time}h no ${studioName} para ${nextApt.serviceName}. Esperamos você! ✨`);

          nextCardEl.innerHTML = `
            <div class="dash-next-card">
              <div class="dash-next-time-box">
                ${nextApt.time}h
                <small>Hoje</small>
              </div>
              <div class="dash-next-info">
                <div class="dash-next-label">Próximo Atendimento</div>
                <div class="dash-next-client">${nextApt.clientName}</div>
                <div class="dash-next-service">${nextApt.serviceName}</div>
              </div>
              ${cleanPhone ? `
                <a href="https://api.whatsapp.com/send?phone=${waPhone}&text=${waMsg}" target="_blank" class="dash-next-wa-btn" title="Lembrar cliente no WhatsApp">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                </a>
              ` : ''}
            </div>
          `;
        } else if (todayApts.length > 0 && todayApts.every(a => a.status === 'completed')) {
          nextCardEl.innerHTML = `
            <div class="dash-next-card">
              <div class="dash-next-time-box" style="background:#10B981;color:#FFFFFF;">✓</div>
              <div class="dash-next-info">
                <div class="dash-next-label">Tudo pronto</div>
                <div class="dash-next-client">Atendimentos finalizados</div>
                <div class="dash-next-service">Todos os clientes atendidos hoje ✨</div>
              </div>
            </div>
          `;
        } else {
          nextCardEl.innerHTML = `
            <div class="dash-next-card">
              <div class="dash-next-time-box" style="background:rgba(255,255,255,0.2);color:#FFFFFF;">✨</div>
              <div class="dash-next-info">
                <div class="dash-next-label">Agenda Livre</div>
                <div class="dash-next-client">Nenhum agendamento</div>
                <div class="dash-next-service">Horários abertos para novos clientes</div>
              </div>
            </div>
          `;
        }
      }

      // 4. Seção "Precisa da sua atenção" (Sinais PIX Pendentes)
      const attentionCard = document.getElementById('dash-attention-card');
      const attentionList = document.getElementById('dash-attention-list');
      const attentionCount = document.getElementById('dash-attention-count');

      const pendingApprovalApts = appointments.filter(a => a.status === 'pending_approval');
      const pendingPixApts = appointments.filter(a => a.status === 'pending_pix');
      const pendingPkgApts = appointments.filter(a => a.status === 'pending_package_approval');
      const allAttention = [...pendingApprovalApts, ...pendingPkgApts, ...pendingPixApts];

      if (attentionCard && attentionList) {
        // Checar status da conexão do WhatsApp
        const isWaConnected = window.AppStore.isWhatsAppConnected ? window.AppStore.isWhatsAppConnected() : true;
        const waItems = !isWaConnected ? [{
          isWaAlert: true,
          title: 'WhatsApp Desconectado',
          desc: 'Os lembretes e confirmações automáticas estão pausados até a reconexão.',
          actionText: 'Conectar QR Code',
          actionTab: 'whatsapp'
        }] : [];

        const totalAttentionCount = allAttention.length + waItems.length;

        if (totalAttentionCount > 0) {
          attentionCard.style.display = 'block';
          if (attentionCount) attentionCount.textContent = totalAttentionCount;

          let html = '';

          // Alerta do WhatsApp se desconectado
          if (waItems.length > 0) {
            html += `
              <div class="dash-attention-item" style="border-left:3px solid #EF4444;background:#FEF2F2;margin-bottom:8px;">
                <div class="dash-attention-info">
                  <div class="dash-attention-client" style="color:#991B1B;font-weight:700;">⚠️ WhatsApp Desconectado</div>
                  <div class="dash-attention-service" style="color:#B91C1C;">Lembretes e avisos pausados até reconectar o QR Code.</div>
                </div>
                <div class="dash-attention-actions">
                  <button type="button" class="dash-btn-confirm-mini" style="background:#DC2626;border-color:#DC2626;" onclick="AdminController.switchTab('whatsapp')">
                    Conectar
                  </button>
                </div>
              </div>
            `;
          }

          html += allAttention.slice(0, 12).map(apt => {
            const dateFmt = this.formatBrazilianDate(apt.date, apt.time);

            if (apt.status === 'pending_approval') {
              const hasPixPaid = apt.pixStatus === 'paid' && Number(apt.pixDepositAmount || 0) > 0;
              const depFmt = Number(apt.pixDepositAmount || 0).toFixed(2).replace('.', ',');
              const totalFmt = Number(apt.totalPrice || 0).toFixed(2).replace('.', ',');
              const isFullPix = apt.chosenPaymentMode === 'full' || Number(apt.pixDepositAmount || 0) >= Number(apt.totalPrice || 0);
              return `
                <div class="dash-attention-item" style="border-left:3px solid ${hasPixPaid ? '#059669' : '#D97706'};background:#FFFBEB;">
                  <div class="dash-attention-info">
                    <div class="dash-attention-client" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span>${this.escapeHtml(apt.clientName)}</span>
                      <span class="badge" style="background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;font-size:0.65rem;font-weight:700;">⏳ EM ANÁLISE</span>
                      ${hasPixPaid ? `<span class="badge" style="background:#DCFCE7;color:#166534;border:1px solid #86EFAC;font-size:0.65rem;font-weight:700;">✓ PIX PAGO (R$ ${depFmt})</span>` : ''}
                    </div>
                    <div class="dash-attention-service">${this.escapeHtml(apt.serviceName)} • ${dateFmt} • ${this.escapeHtml(apt.staffName || 'Equipe')}</div>
                    <div class="dash-attention-amount" style="color:${hasPixPaid ? '#065F46' : '#92400E'};">
                      ${hasPixPaid
                        ? (isFullPix ? `100% quitado via PIX: R$ ${totalFmt}` : `PIX pago: R$ ${depFmt} • Total: R$ ${totalFmt}`)
                        : `Valor: R$ ${totalFmt} (Sem cobrança prévia)`}
                    </div>
                  </div>
                  <div class="dash-attention-actions" style="flex-wrap:wrap;">
                    <button type="button" class="dash-btn-confirm-mini" onclick="AdminController.approvePendingAppointment('${apt.id}', this)" title="Aceitar agendamento e confirmar no WhatsApp">
                      ✓ Aceitar
                    </button>
                    <button type="button" class="dash-btn-reject-mini" onclick="AdminController.openRejectModal('${apt.id}')" title="${hasPixPaid ? 'Não aceitar (cliente já pagou PIX)' : 'Não aceitar e convidar para escolher nova data'}">
                      ✕ Não aceitar
                    </button>
                  </div>
                </div>
              `;
            }

            if (apt.status === 'pending_package_approval') {
              return `
                <div class="dash-attention-item" style="border-left:3px solid #8B5CF6;">
                  <div class="dash-attention-info">
                    <div class="dash-attention-client" style="display:flex;align-items:center;gap:6px;">
                      <span>${apt.clientName}</span>
                      <span class="badge" style="background:#EDE9FE;color:#6D28D9;font-size:0.65rem;font-weight:700;">🎟️ PACOTE</span>
                    </div>
                    <div class="dash-attention-service">${apt.serviceName} • ${dateFmt}</div>
                    <div class="dash-attention-amount" style="color:#6D28D9;">Pacote: ${apt.packageName || 'Sessão pré-paga'} (R$ 0,00)</div>
                  </div>
                  <div class="dash-attention-actions">
                    <button type="button" class="dash-btn-confirm-mini" style="background:#6D28D9;border-color:#6D28D9;" onclick="AdminController.approvePackageSession('${apt.id}')" title="Aprovar sessão e abater do saldo">
                      ✓ Aprovar
                    </button>
                    <button type="button" class="dash-btn-wa-mini" onclick="AdminController.openWhatsApp('${apt.clientPhone}', '${apt.clientName}', '${apt.serviceName}')" title="Falar no WhatsApp">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                      WhatsApp
                    </button>
                  </div>
                </div>
              `;
            }

            const depositVal = Number(apt.pixDepositAmount) || Number(apt.pixAmount) || Number(settings.pixAmount) || 30;

            return `
              <div class="dash-attention-item">
                <div class="dash-attention-info">
                  <div class="dash-attention-client">${apt.clientName}</div>
                  <div class="dash-attention-service">${apt.serviceName} • ${dateFmt}</div>
                  <div class="dash-attention-amount">Sinal pendente: R$ ${depositVal.toFixed(2).replace('.', ',')}</div>
                </div>
                <div class="dash-attention-actions">
                  <button type="button" class="dash-btn-confirm-mini" onclick="AdminController.approvePix('${apt.id}')" title="Confirmar sinal PIX">
                    ✓ Confirmar
                  </button>
                  <button type="button" class="dash-btn-wa-mini" onclick="AdminController.chargePixWhatsApp('${apt.clientPhone}', '${apt.clientName}', '${apt.serviceName}', '${apt.date}', '${apt.time}', '${depositVal}')" title="Cobrar sinal no WhatsApp">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                    Cobrar
                  </button>
                </div>
              </div>
            `;
          }).join('');

          attentionList.innerHTML = html;
        } else {
          // Estado positivo quando tudo estiver 100% em dia
          attentionCard.style.display = 'block';
          if (attentionCount) attentionCount.textContent = '✓';
          attentionList.innerHTML = `
            <div style="padding:16px;text-align:center;background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;color:#166534;">
              <span style="font-size:1.3rem;display:block;margin-bottom:4px;">✨</span>
              <strong>Tudo em dia no estúdio!</strong>
              <p style="margin:2px 0 0 0;font-size:0.75rem;color:#15803D;">Nenhum sinal pendente, aprovação ou ação urgente necessária no momento.</p>
            </div>
          `;
        }
      }

      // 5. Atendimentos de Hoje (Lista)
      const container = document.getElementById('home-today-agenda-container');
      if (!container) return;

      if (todayApts.length === 0) {
        container.innerHTML = `
          <div style="text-align:center;padding:28px 12px;color:var(--text-muted);background:var(--bg-light,#FAF7F2);border-radius:10px;">
            <div style="font-size:2rem;margin-bottom:8px;">☕</div>
            <div style="font-weight:700;font-size:0.95rem;color:var(--text-main);">Nenhum agendamento para hoje</div>
            <p style="font-size:0.78rem;margin:4px 0 14px 0;">Sua agenda de hoje está livre até o momento.</p>
            <button type="button" class="btn btn-primary btn-sm" onclick="AdminController.switchTab('agenda')">
              Abrir Agenda Completa
            </button>
          </div>
        `;
        return;
      }

      container.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${todayApts.map(a => {
            const isConfirmed = a.status === 'confirmed';
            const isCompleted = a.status === 'completed';
            const isPendingApproval = a.status === 'pending_approval';
            const isPkgPending = a.status === 'pending_package_approval';
            const hasPaidPixPending = isPendingApproval && a.pixStatus === 'paid' && Number(a.pixDepositAmount || 0) > 0;
            const badgeClass = isCompleted ? 'badge-status-completed' : (isConfirmed ? 'badge-status-confirmed' : 'badge-status-pending');
            const badgeLabel = isCompleted ? 'Concluído' : (isConfirmed ? 'Confirmado' : (hasPaidPixPending ? '⏳ Em Análise • ✓ PIX' : (isPendingApproval ? '⏳ Em Análise' : (isPkgPending ? '🎟️ Pacote' : 'Aguardando PIX'))));

            return `
              <div class="appointment-row" style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:#FFFFFF;border-radius:10px;border:1px solid var(--border-soft,#E5E7EB);box-shadow:0 1px 2px rgba(0,0,0,0.03);">
                <div style="display:flex;align-items:center;gap:12px;">
                  <div style="font-weight:800;font-size:0.98rem;color:var(--color-forest,#0B2820);min-width:48px;">
                    ${a.time}h
                  </div>
                  <div>
                    <div style="font-weight:700;font-size:0.9rem;color:var(--text-main);">${a.clientName}</div>
                    <div style="font-size:0.76rem;color:var(--text-muted);margin-top:1px;">${a.serviceName} • <strong>R$ ${Number(a.totalPrice || 0).toFixed(2).replace('.', ',')}</strong></div>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <span class="badge ${badgeClass}" style="font-size:0.7rem;padding:3px 8px;">
                    ${badgeLabel}
                  </span>
                  <button type="button" class="btn btn-outline btn-sm" style="padding:4px 10px;font-size:0.74rem;" onclick="AdminController.openAppointmentDetails('${a.id}')">
                    Ver
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    renderOnboardingChecklist() {
      // Guia de inicialização removido completamente conforme solicitado
      return;
    }

    toggleOnboardingCollapse() {
      return;
    }

    toggleOnboardingDismiss() {
      return;
    }

    copyPublicBookingLinkFromChecklist() {
      return;
    }

    getManualTransactions() {
      const settings = window.AppStore.getSettings() || {};
      if (Array.isArray(settings.manualTransactions) && settings.manualTransactions.length > 0) {
        return settings.manualTransactions;
      }
      try {
        return JSON.parse(localStorage.getItem(window.AppStore.storageKey('manual_transactions')) || '[]');
      } catch (e) {
        return [];
      }
    }

    async addManualTransaction(tx) {
      const list = [...this.getManualTransactions()];
      list.unshift({
        id: 'tx-' + Date.now(),
        date: this.getTodayDateString(),
        time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        ...tx
      });
      localStorage.setItem(window.AppStore.storageKey('manual_transactions'), JSON.stringify(list));
      await window.AppStore.saveSettings({ manualTransactions: list });
      this.renderFinance();
    }

    async deleteManualTransaction(txId) {
      const list = this.getManualTransactions().filter(t => t.id !== txId);
      localStorage.setItem(window.AppStore.storageKey('manual_transactions'), JSON.stringify(list));
      await window.AppStore.saveSettings({ manualTransactions: list });
      window.AppRouter.showToast('Lançamento removido.');
      this.renderFinance();
    }

    openManualTxModal(type = 'income') {
      const modal = document.getElementById('manual-transaction-modal');
      const title = document.getElementById('manual-tx-modal-title');
      const typeInput = document.getElementById('manual-tx-type');
      const descLabel = document.getElementById('manual-tx-desc-label');
      const submitBtn = document.getElementById('btn-submit-manual-tx');

      if (typeInput) typeInput.value = type;
      if (title) title.textContent = type === 'income' ? '+ Registrar Entrada Avulsa' : '- Lançar Despesa';
      if (descLabel) descLabel.textContent = type === 'income' ? 'Descrição da Entrada' : 'Descrição da Despesa';
      if (submitBtn) submitBtn.textContent = type === 'income' ? 'Salvar Entrada' : 'Salvar Despesa';

      modal?.classList.add('active');
    }

    chargePixWhatsApp(phone, clientName, serviceName, date, time, amount) {
      const cleanPhone = (phone || '').replace(/\D/g, '');
      const fullPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
      const settings = window.AppStore.getSettings() || {};
      const studioName = settings.studioName || 'Studio';
      const pixHolder = settings.pixHolder || studioName;
      const pixKey = settings.pixKey || '';
      const formattedDate = this.formatBrazilianDate(date, time);

      const msg = encodeURIComponent(
        `Olá, ${clientName}! Aqui é da equipe ${studioName}.\n\n` +
        `Seu agendamento para *${serviceName}* (${formattedDate}) está pré-reservado!\n\n` +
        `Para garantir sua vaga na agenda, por gentileza realize o envio do sinal de *R$ ${Number(amount || 30).toFixed(2).replace('.', ',')}* via PIX:\n` +
        `🔑 Chave PIX: ${pixKey} (${pixHolder})\n\n` +
        `Assim que realizar o pagamento, nos envie o comprovante por aqui para confirmarmos imediatamente o seu horário!`
      );
      window.open(`https://api.whatsapp.com/send?phone=${fullPhone}&text=${msg}`, '_blank');
    }

    formatBrazilianDate(dateStr, timeStr) {
      if (!dateStr) return '';
      try {
        const [year, month, day] = dateStr.split('-');
        const monthNames = [
          'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
          'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
        ];
        const monthIndex = parseInt(month, 10) - 1;
        const monthName = monthNames[monthIndex] || month;
        return `${parseInt(day, 10)} de ${monthName} • ${timeStr || '08:30'}h`;
      } catch (e) {
        return `${dateStr} • ${timeStr}h`;
      }
    }

    renderFinance() {
      const appointments = window.AppStore.getAppointments();
      const settings = window.AppStore.getSettings();
      const manualTx = this.getManualTransactions();

      const todayStr = this.getTodayDateString();
      const now = new Date();

      const isInPeriod = (itemDate) => {
        if (!itemDate) return false;
        if (this.financePeriod === 'today') {
          return itemDate === todayStr;
        } else if (this.financePeriod === 'week') {
          const itemD = new Date(itemDate + 'T12:00:00');
          const diffDays = (now - itemD) / (1000 * 60 * 60 * 24);
          return diffDays >= -7 && diffDays <= 7;
        } else if (this.financePeriod === 'month') {
          return itemDate.startsWith(todayStr.substring(0, 7));
        }
        return true;
      };

      const periodAppointments = appointments.filter(a => isInPeriod(a.date));
      const periodManualTx = manualTx.filter(t => isInPeriod(t.date));

      const confirmedApts = periodAppointments.filter(a => a.status === 'confirmed' || a.status === 'completed');
      const allPendingPixApts = appointments.filter(a => a.status === 'pending_pix');

      const aptsGrossRevenue = confirmedApts.reduce((sum, a) => sum + (Number(a.totalPrice) || 0), 0);
      const manualIncomes = periodManualTx.filter(t => t.type === 'income').reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      const manualExpenses = periodManualTx.filter(t => t.type === 'expense').reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      const totalGross = Math.max(0, aptsGrossRevenue + manualIncomes - manualExpenses);

      const pixPaidCount = confirmedApts.filter(a => a.pixDepositPaid || a.pixStatus === 'paid' || a.status === 'confirmed' || a.status === 'completed').length;
      const pixPaidTotal = confirmedApts.reduce((sum, a) => {
        const val = Number(a.pixDepositAmount) || Number(a.pixAmount) || 0;
        return sum + val;
      }, 0);

      const toReceive = Math.max(0, aptsGrossRevenue - pixPaidTotal);
      const ticketMedio = confirmedApts.length > 0 ? (aptsGrossRevenue / confirmedApts.length) : 0;

      const mask = (val) => {
        if (this.hideFinanceValues) return '••••••';
        return `R$ ${Number(val || 0).toFixed(2).replace('.', ',')}`;
      };

      const elTotal = document.getElementById('fin-stat-total');
      if (elTotal) elTotal.textContent = mask(totalGross);
      const elTotalSub = document.getElementById('fin-stat-total-sub');
      if (elTotalSub) {
        const periodText = this.financePeriod === 'today' ? 'Hoje' : (this.financePeriod === 'week' ? 'Nesta semana' : 'Neste mês');
        elTotalSub.textContent = `${confirmedApts.length} atendimento(s) • ${periodText}`;
      }

      const elPixPaid = document.getElementById('fin-stat-pix-paid');
      if (elPixPaid) elPixPaid.textContent = mask(pixPaidTotal);
      const elPixPaidSub = document.getElementById('fin-stat-pix-paid-sub');
      if (elPixPaidSub) {
        elPixPaidSub.textContent = `${pixPaidCount} reserva(s) confirmada(s)`;
      }

      const elToReceive = document.getElementById('fin-stat-to-receive');
      if (elToReceive) elToReceive.textContent = mask(toReceive);
      const elToReceiveSub = document.getElementById('fin-stat-to-receive-sub');
      if (elToReceiveSub) {
        elToReceiveSub.textContent = 'Saldo restante a receber no studio';
      }

      const elTicket = document.getElementById('fin-stat-avg-ticket');
      if (elTicket) elTicket.textContent = mask(ticketMedio);
      const elTicketSub = document.getElementById('fin-stat-avg-ticket-sub');
      if (elTicketSub) {
        elTicketSub.textContent = confirmedApts.length > 0 ? `Base: ${confirmedApts.length} procedimento(s)` : 'Sem atendimentos no período';
      }

            // Renderização dos Gráficos SVG no Financeiro
      this.renderFinanceCharts({
        period: this.financePeriod,
        periodAppointments,
        confirmedApts,
        periodManualTx,
        allAppointments: appointments,
        totalGross,
        manualIncomes,
        manualExpenses,
        mask
      });

      // 2. Fila de Sinais Pendentes
      const pendingList = document.getElementById('fin-pending-signals-list');
      const pendingBadge = document.getElementById('fin-pending-count-badge');

      if (pendingBadge) pendingBadge.textContent = allPendingPixApts.length;

      if (pendingList) {
        if (allPendingPixApts.length === 0) {
          pendingList.innerHTML = `
            <div style="padding:14px;text-align:center;font-size:0.8rem;color:#92400E;background:#FFFFFF;border-radius:10px;border:1px dashed #FDE68A;">
              Nenhum sinal PIX pendente no momento. Todas as reservas estão confirmadas! ✨
            </div>
          `;
        } else {
          pendingList.innerHTML = allPendingPixApts.map(apt => {
            const depositVal = Number(apt.pixDepositAmount) || Number(apt.pixAmount) || Number(settings.pixAmount) || 30;
            const dateFmt = this.formatBrazilianDate(apt.date, apt.time);

            return `
              <div class="fin-pending-item">
                <div>
                  <div class="fin-pending-client">${apt.clientName}</div>
                  <div class="fin-pending-detail">${apt.serviceName} • ${dateFmt}</div>
                  <div style="font-size:0.75rem;font-weight:700;color:#D97706;margin-top:2px;">
                    Sinal Pendente: ${mask(depositVal)}
                  </div>
                </div>
                <div class="fin-pending-actions">
                  <button type="button" class="fin-btn-approve-pix" onclick="AdminController.approvePix('${apt.id}')" title="Confirmar recebimento do PIX manualmente">
                    ✓ Confirmar
                  </button>
                  <button type="button" class="fin-btn-charge-whatsapp" onclick="AdminController.chargePixWhatsApp('${apt.clientPhone}', '${apt.clientName}', '${apt.serviceName}', '${apt.date}', '${apt.time}', '${depositVal}')">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                    Cobrar WhatsApp
                  </button>
                </div>
              </div>
            `;
          }).join('');
        }
      }

      // 3. Extrato Recente
      const statementContainer = document.getElementById('fin-recent-statement-container');
      const statementPeriodLabel = document.getElementById('fin-statement-period-label');
      if (statementPeriodLabel) {
        statementPeriodLabel.textContent = this.financePeriod === 'today' ? 'Movimentações de Hoje' : (this.financePeriod === 'week' ? 'Movimentações desta semana' : 'Movimentações deste mês');
      }

      if (statementContainer) {
        const entries = [];

        periodAppointments.filter(a => a.status !== 'cancelled' && a.status !== 'rejected').forEach(apt => {
          const isPaid = apt.status === 'confirmed' || apt.status === 'completed';
          const [, mo, da] = (apt.date || '').split('-');
          const dayMonth = (da && mo) ? `${da}/${mo}` : 'Hoje';

          entries.push({
            id: apt.id,
            isManual: false,
            date: dayMonth,
            title: apt.clientName,
            sub: apt.serviceName,
            method: apt.pixDepositPaid ? 'PIX' : (apt.paymentMethod || 'PIX'),
            status: isPaid ? 'Confirmado' : 'Pendente',
            statusClass: isPaid ? 'badge-status-completed' : 'badge-status-pending',
            amount: Number(apt.totalPrice) || 0,
            isIncome: true
          });
        });

        periodManualTx.forEach(t => {
          const [, mo, da] = (t.date || '').split('-');
          const dayMonth = (da && mo) ? `${da}/${mo}` : 'Hoje';

          entries.push({
            id: t.id,
            isManual: true,
            date: dayMonth,
            title: t.description || 'Lançamento Avulso',
            sub: t.type === 'income' ? 'Entrada manual' : 'Despesa / Saída',
            method: t.method || 'Dinheiro',
            status: 'Lançado',
            statusClass: 'badge-status-completed',
            amount: Number(t.amount) || 0,
            isIncome: t.type === 'income'
          });
        });

        if (entries.length === 0) {
          statementContainer.innerHTML = `
            <div style="padding:24px 12px;text-align:center;font-size:0.8rem;color:var(--text-muted);">
              Nenhuma movimentação registrada no período selecionado.
            </div>
          `;
        } else {
          statementContainer.innerHTML = entries.slice(0, 20).map(item => `
            <div class="fin-statement-item">
              <div class="fin-statement-date">${item.date}</div>
              <div class="fin-statement-info">
                <div class="fin-statement-title">${item.title}</div>
                <div class="fin-statement-desc">${item.sub} • Método: <strong>${item.method}</strong></div>
              </div>
              <div style="display:flex;align-items:center;gap:10px;">
                <span class="badge ${item.statusClass}" style="font-size:0.68rem;padding:2px 6px;">
                  ${item.status}
                </span>
                <div class="fin-statement-amount-col">
                  <span class="fin-statement-val ${item.isIncome ? 'positive' : 'negative'}">
                    ${item.isIncome ? '+' : '-'} ${mask(item.amount)}
                  </span>
                </div>
                ${item.isManual ? `
                  <button type="button" class="btn btn-outline btn-sm" style="padding:2px 7px;color:#DC2626;border-color:#FCA5A5;" title="Excluir lançamento" onclick="AdminController.deleteManualTransaction('${item.id}')">&times;</button>
                ` : ''}
              </div>
            </div>
          `).join('');
        }
      }

      // 4. Preencher formulário de regras PIX
      const req = document.getElementById('fin-set-pix-required');
      if (req) req.checked = !!settings.pixRequired;

      const allowSalon = document.getElementById('fin-set-allow-salon');
      if (allowSalon) allowSalon.checked = settings.allowPayAtSalon !== false;

      const allowDeposit = document.getElementById('fin-set-allow-deposit');
      if (allowDeposit) allowDeposit.checked = settings.allowDeposit !== false;

      const allowFull = document.getElementById('fin-set-allow-full');
      if (allowFull) allowFull.checked = settings.allowFullPay !== false;

      const calcType = document.getElementById('fin-set-pix-calc-type');
      const resolvedCalcType = (settings.pixType === 'percentage' || settings.pixType === 'fixed') ? settings.pixType : 'percentage';
      if (calcType) calcType.value = resolvedCalcType;

      const lbl = document.getElementById('fin-set-pix-amount-label');
      if (lbl) {
        lbl.textContent = resolvedCalcType === 'percentage'
          ? 'Percentual do Sinal (%)'
          : 'Valor Fixo do Sinal (R$)';
      }

      const amt = document.getElementById('fin-set-pix-amount');
      if (amt) amt.value = settings.pixAmount || 30;

      const timeout = document.getElementById('fin-set-pix-timeout');
      if (timeout) timeout.value = settings.reservationHoldMinutes || 15;

      const kType = document.getElementById('fin-set-pix-key-type');
      if (kType) kType.value = settings.pixKeyType || 'phone';

      const key = document.getElementById('fin-set-pix-key');
      if (key) key.value = settings.pixKey || '';

      const holder = document.getElementById('fin-set-pix-holder');
      if (holder) holder.value = settings.pixHolder || '';

      const city = document.getElementById('fin-set-pix-city');
      if (city) city.value = settings.pixCity || 'SAO PAULO';

      const mpToken = document.getElementById('fin-set-mp-token');
      if (mpToken) {
        mpToken.value = '';
        mpToken.placeholder = settings.hasMercadoPagoToken
          ? `Configurado no servidor (${settings.mercadopagoTokenMasked || 'APP_USR-••••'}) • Preencha apenas para substituir`
          : 'APP_USR-xxxxxxxxxxxxxxxx-xxxxxx-xxxxxxxxxxxxxxxx-xxxxxxxxx';
      }
      this.updateMercadoPagoOAuthUI(settings);
    }

    renderFinanceCharts(data) {
      const {
        period,
        periodAppointments,
        confirmedApts,
        periodManualTx,
        allAppointments,
        totalGross,
        manualIncomes,
        manualExpenses,
        mask
      } = data;

      const revenueContainer = document.getElementById('fin-chart-revenue-container');
      const revenueTotalEl = document.getElementById('fin-chart-revenue-total');
      const revenueSubEl = document.getElementById('fin-chart-revenue-sub');
      const servicesContainer = document.getElementById('fin-chart-services-container');
      const servicesCountEl = document.getElementById('fin-chart-services-count');
      const balanceContainer = document.getElementById('fin-chart-balance-container');
      const marginEl = document.getElementById('fin-chart-net-margin');

      if (!revenueContainer || !servicesContainer || !balanceContainer) return;

      if (revenueTotalEl) revenueTotalEl.textContent = mask(totalGross);

      // ========================================================
      // 1. GRÁFICO DE EVOLUÇÃO TEMPORAL DE FATURAMENTO (SVG)
      // ========================================================
      let bars = [];
      const now = new Date();

      if (period === 'today') {
        if (revenueSubEl) revenueSubEl.textContent = 'Faturamento por turno hoje';
        const slots = [
          { label: 'Manhã (08h-12h)', start: '08:00', end: '12:00', total: 0, count: 0 },
          { label: 'Tarde (12h-18h)', start: '12:00', end: '18:00', total: 0, count: 0 },
          { label: 'Noite (18h-22h)', start: '18:00', end: '23:59', total: 0, count: 0 }
        ];

        confirmedApts.forEach(a => {
          const t = a.time || '12:00';
          const price = Number(a.totalPrice) || 0;
          if (t < '12:00') { slots[0].total += price; slots[0].count++; }
          else if (t < '18:00') { slots[1].total += price; slots[1].count++; }
          else { slots[2].total += price; slots[2].count++; }
        });

        bars = slots.map(s => ({
          label: s.label,
          shortLabel: s.label.split(' ')[0],
          value: s.total,
          count: s.count,
          isToday: true
        }));
      } else if (period === 'week') {
        if (revenueSubEl) revenueSubEl.textContent = 'Faturamento diário nos últimos 7 dias';
        const dayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
        bars = [];

        for (let i = 6; i >= 0; i--) {
          const d = new Date(now);
          d.setDate(d.getDate() - i);
          const dateStr = dateKeyInSaoPaulo(d);
          const dayApts = allAppointments.filter(a => a.date === dateStr && (a.status === 'confirmed' || a.status === 'completed'));
          const dayManualIncomes = (this.getManualTransactions() || []).filter(t => t.type === 'income' && t.date === dateStr);
          const dayTotal = dayApts.reduce((sum, a) => sum + (Number(a.totalPrice) || 0), 0) +
                           dayManualIncomes.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

          const isCurrentDay = i === 0;
          const [yr, mo, da] = dateStr.split('-');
          bars.push({
            label: dayNames[d.getDay()] + ' (' + da + '/' + mo + ')',
            shortLabel: dayNames[d.getDay()],
            value: dayTotal,
            count: dayApts.length,
            isToday: isCurrentDay
          });
        }
      } else {
        // Mês
        if (revenueSubEl) revenueSubEl.textContent = 'Faturamento por semana no mês atual';
        const todayStr = this.getTodayDateString();
        const curMonthPrefix = todayStr.substring(0, 7);
        const weeks = [
          { label: 'Sem 1 (1-7)', min: 1, max: 7, total: 0, count: 0 },
          { label: 'Sem 2 (8-14)', min: 8, max: 14, total: 0, count: 0 },
          { label: 'Sem 3 (15-21)', min: 15, max: 21, total: 0, count: 0 },
          { label: 'Sem 4 (22+)', min: 22, max: 31, total: 0, count: 0 }
        ];

        confirmedApts.forEach(a => {
          if (!a.date || !a.date.startsWith(curMonthPrefix)) return;
          const dayNum = parseInt(a.date.split('-')[2], 10) || 1;
          const w = weeks.find(item => dayNum >= item.min && dayNum <= item.max) || weeks[3];
          w.total += Number(a.totalPrice) || 0;
          w.count++;
        });

        bars = weeks.map(w => ({
          label: w.label,
          shortLabel: w.label.split(' ')[0] + ' ' + w.label.split(' ')[1],
          value: w.total,
          count: w.count,
          isToday: false
        }));
      }

      // Render Bar Chart SVG
      const maxVal = Math.max(...bars.map(b => b.value), 100);
      const chartWidth = 520;
      const chartHeight = 170;
      const padLeft = 35;
      const padRight = 15;
      const padBottom = 28;
      const padTop = 24;
      const plotWidth = chartWidth - padLeft - padRight;
      const plotHeight = chartHeight - padTop - padBottom;
      const barCount = bars.length;
      const barWidth = Math.min(46, Math.floor((plotWidth / barCount) * 0.65));
      const step = plotWidth / barCount;

      let barsSvg = '';
      bars.forEach((b, idx) => {
        const barHeight = Math.max(3, Math.round((b.value / maxVal) * plotHeight));
        const x = padLeft + idx * step + (step - barWidth) / 2;
        const y = padTop + (plotHeight - barHeight);
        const fill = b.isToday ? '#059669' : '#10B981';
        const formattedVal = mask(b.value);

        barsSvg += `
          <g class="fin-bar-group">
            <title>${b.label}: ${formattedVal} (${b.count} atendimentos)</title>
            <rect class="fin-bar-rect" x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" rx="4" ry="4" fill="${fill}" />
            ${b.isToday ? `
              <circle cx="${x + barWidth / 2}" cy="${padTop - 8}" r="3" fill="#D97706" />
            ` : ''}
            ${b.value > 0 ? `
              <text x="${x + barWidth / 2}" y="${y - 6}" text-anchor="middle" font-size="9" font-weight="700" fill="#064E3B">
                ${formattedVal}
              </text>
            ` : ''}
            <text x="${x + barWidth / 2}" y="${chartHeight - 8}" text-anchor="middle" font-size="10" font-weight="${b.isToday ? '800' : '600'}" fill="${b.isToday ? '#064E3B' : '#64748B'}">
              ${b.shortLabel}
            </text>
          </g>
        `;
      });

      const gridLevels = [0.25, 0.5, 0.75, 1];
      let gridLinesSvg = '';
      gridLevels.forEach(lvl => {
        const lineY = padTop + plotHeight * (1 - lvl);
        gridLinesSvg += `
          <line x1="${padLeft}" y1="${lineY}" x2="${chartWidth - padRight}" y2="${lineY}" stroke="#F1F5F9" stroke-width="1" stroke-dasharray="3 3" />
        `;
      });

      revenueContainer.innerHTML = `
        <svg class="fin-svg-chart" viewBox="0 0 ${chartWidth} ${chartHeight}">
          ${gridLinesSvg}
          <line x1="${padLeft}" y1="${padTop + plotHeight}" x2="${chartWidth - padRight}" y2="${padTop + plotHeight}" stroke="#CBD5E1" stroke-width="1.5" />
          ${barsSvg}
        </svg>
      `;

      // ========================================================
      // 2. TOP PROCEDIMENTOS MAIS LUCRATIVOS (SVG DONUT + RANKING)
      // ========================================================
      const serviceMap = {};
      const targetAptsForDonut = confirmedApts.length > 0 ? confirmedApts : allAppointments.filter(a => a.status === 'confirmed' || a.status === 'completed');

      targetAptsForDonut.forEach(a => {
        const sName = a.serviceName || 'Procedimento Avulso';
        if (!serviceMap[sName]) serviceMap[sName] = { count: 0, revenue: 0 };
        serviceMap[sName].count++;
        serviceMap[sName].revenue += Number(a.totalPrice) || 0;
      });

      const donutPalette = ['#059669', '#D97706', '#7C3AED', '#0284C7', '#64748B'];
      let sortedServices = Object.keys(serviceMap)
        .map(k => ({ name: k, count: serviceMap[k].count, revenue: serviceMap[k].revenue }))
        .sort((a, b) => b.revenue - a.revenue);

      if (servicesCountEl) {
        servicesCountEl.textContent = sortedServices.length + ' tipo(s)';
      }

      if (sortedServices.length === 0) {
        servicesContainer.innerHTML = `
          <div style="padding:28px 12px;text-align:center;color:var(--text-muted);font-size:0.8rem;">
            Nenhum procedimento concluído ou confirmado para gerar o gráfico de lucratividade.
          </div>
        `;
      } else {
        const top4 = sortedServices.slice(0, 4);
        const others = sortedServices.slice(4);
        if (others.length > 0) {
          top4.push({
            name: 'Outros Procedimentos',
            count: others.reduce((s, o) => s + o.count, 0),
            revenue: others.reduce((s, o) => s + o.revenue, 0)
          });
        }

        const totalRevenueServices = top4.reduce((s, o) => s + o.revenue, 0) || 1;
        const R = 54;
        const C = 2 * Math.PI * R;
        let accumOffset = 0;
        let donutSlicesSvg = '';

        top4.forEach((srv, i) => {
          srv.color = donutPalette[i % donutPalette.length];
          srv.pct = Math.round((srv.revenue / totalRevenueServices) * 100);
          const dash = (srv.pct / 100) * C;
          const gap = C - dash;

          donutSlicesSvg += `
            <circle cx="80" cy="80" r="${R}" fill="none" stroke="${srv.color}" stroke-width="20"
              stroke-dasharray="${dash} ${gap}" stroke-dashoffset="${-accumOffset}"
              transform="rotate(-90 80 80)">
              <title>${srv.name}: ${mask(srv.revenue)} (${srv.pct}%)</title>
            </circle>
          `;
          accumOffset += dash;
        });

        servicesContainer.innerHTML = `
          <div class="fin-donut-wrap">
            <div class="fin-donut-svg-wrap">
              <svg viewBox="0 0 160 160" width="150" height="150">
                <circle cx="80" cy="80" r="${R}" fill="none" stroke="#F1F5F9" stroke-width="20" />
                ${donutSlicesSvg}
                <text x="80" y="76" text-anchor="middle" font-size="12" font-weight="800" fill="#0F172A">
                  ${mask(totalRevenueServices)}
                </text>
                <text x="80" y="93" text-anchor="middle" font-size="9" font-weight="600" fill="#64748B">
                  Procedimentos
                </text>
              </svg>
            </div>
            <div class="fin-donut-legend">
              ${top4.map(s => `
                <div class="fin-donut-item">
                  <div class="fin-donut-item-left">
                    <span class="fin-donut-dot" style="background:${s.color};"></span>
                    <span class="fin-donut-name" title="${s.name}">${s.name}</span>
                  </div>
                  <div class="fin-donut-item-right">
                    <span>${mask(s.revenue)}</span>
                    <span class="fin-donut-pct">${s.pct}%</span>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }

      // ========================================================
      // 3. BALANÇO OPERACIONAL (RECEITAS VS DESPESAS E MARGEM LÍQUIDA)
      // ========================================================
      const aptsGross = confirmedApts.reduce((sum, a) => sum + (Number(a.totalPrice) || 0), 0);
      const totalIncomes = aptsGross + manualIncomes;
      const totalExpenses = manualExpenses;
      const netProfit = totalIncomes - totalExpenses;
      const marginPct = totalIncomes > 0 ? Math.round((netProfit / totalIncomes) * 100) : 100;

      if (marginEl) {
        marginEl.textContent = 'Margem Líquida: ' + marginPct + '%';
        marginEl.className = marginPct >= 50 ? 'fin-chart-badge success' : (marginPct > 0 ? 'fin-chart-badge gold' : 'fin-chart-badge neutral');
      }

      const maxBalance = Math.max(totalIncomes, totalExpenses, 100);
      const incomeBarWidth = Math.max(4, Math.round((totalIncomes / maxBalance) * 100));
      const expenseBarWidth = totalExpenses > 0 ? Math.max(4, Math.round((totalExpenses / maxBalance) * 100)) : 0;

      balanceContainer.innerHTML = `
        <div class="fin-balance-bars-wrap">
          <div class="fin-balance-bar-row">
            <div class="fin-balance-bar-info">
              <span style="font-weight:700;color:#065F46;">🟢 Entradas Brutas (Atendimentos + Lançamentos)</span>
              <strong style="color:#065F46;">+ ${mask(totalIncomes)}</strong>
            </div>
            <div class="fin-balance-bar-track">
              <div class="fin-balance-bar-fill" style="width: ${incomeBarWidth}%; background: linear-gradient(90deg, #10B981 0%, #059669 100%);"></div>
            </div>
          </div>

          <div class="fin-balance-bar-row">
            <div class="fin-balance-bar-info">
              <span style="font-weight:700;color:#991B1B;">🔴 Despesas &amp; Custos Operacionais</span>
              <strong style="color:#991B1B;">- ${mask(totalExpenses)}</strong>
            </div>
            <div class="fin-balance-bar-track">
              <div class="fin-balance-bar-fill" style="width: ${expenseBarWidth}%; background: linear-gradient(90deg, #F43F5E 0%, #E11D48 100%);"></div>
            </div>
          </div>
        </div>

        <div class="fin-balance-kpis">
          <div class="fin-balance-kpi-cell">
            <div class="fin-balance-kpi-label">Total Entradas</div>
            <div class="fin-balance-kpi-val" style="color:#059669;">+ ${mask(totalIncomes)}</div>
          </div>
          <div class="fin-balance-kpi-cell">
            <div class="fin-balance-kpi-label">Total Despesas</div>
            <div class="fin-balance-kpi-val" style="color:#E11D48;">- ${mask(totalExpenses)}</div>
          </div>
          <div class="fin-balance-kpi-cell" style="background:#ECFDF5;border-color:#A7F3D0;">
            <div class="fin-balance-kpi-label" style="color:#065F46;">Lucro Líquido Real</div>
            <div class="fin-balance-kpi-val" style="color:#065F46;">${mask(netProfit)}</div>
          </div>
        </div>
      `;
    }

    async handleSaveFinancePix() {
      const pixRequired = document.getElementById('fin-set-pix-required')?.checked ?? false;
      const allowPayAtSalon = document.getElementById('fin-set-allow-salon')?.checked ?? true;
      const allowDeposit = document.getElementById('fin-set-allow-deposit')?.checked ?? true;
      const allowFullPay = document.getElementById('fin-set-allow-full')?.checked ?? true;
      const pixType = document.getElementById('fin-set-pix-calc-type')?.value || 'percentage';
      const pixAmount = parseFloat(document.getElementById('fin-set-pix-amount')?.value) || 30;
      const reservationHoldMinutes = parseInt(document.getElementById('fin-set-pix-timeout')?.value, 10) || 15;
      const pixKeyType = document.getElementById('fin-set-pix-key-type')?.value || 'phone';
      const pixKey = document.getElementById('fin-set-pix-key')?.value.trim() || '';
      const pixHolder = document.getElementById('fin-set-pix-holder')?.value.trim() || '';
      const pixCity = document.getElementById('fin-set-pix-city')?.value.trim() || 'SAO PAULO';
      const newMpToken = document.getElementById('fin-set-mp-token')?.value.trim() || '';

      const payload = {
        pixRequired,
        allowPayAtSalon,
        allowDeposit,
        allowFullPay,
        pixType,
        pixAmount,
        reservationHoldMinutes,
        pixKeyType,
        pixKey,
        pixHolder,
        pixCity
      };

      if (newMpToken && !newMpToken.includes('••••')) {
        payload.mercadopagoToken = newMpToken;
      }

      await window.AppStore.saveSettings(payload);

      window.AppRouter.showToast('Regras de sinal PIX atualizadas com sucesso!');
      this.renderFinance();
      this.renderSettingsForms();
      this.renderKPIs();
    }

    setServiceFilter(filter) {
      this.serviceFilter = filter;
      document.querySelectorAll('#admin-pane-services .category-pill').forEach(b => b.classList.remove('active'));
      if (filter === 'all') document.getElementById('admin-filter-srv-all')?.classList.add('active');
      if (filter === 'single') document.getElementById('admin-filter-srv-single')?.classList.add('active');
      if (filter === 'package') document.getElementById('admin-filter-srv-packages')?.classList.add('active');
      this.renderServicesList();
    }

    getCommonStaffForServicesList(servicesList) {
      const allActiveStaff = (window.AppStore.getStaff() || []).filter(s => s.active !== false);
      let pool = allActiveStaff;
      for (const srv of (servicesList || [])) {
        if (srv && Array.isArray(srv.assignedStaffIds) && srv.assignedStaffIds.length > 0) {
          pool = pool.filter(st => srv.assignedStaffIds.includes(st.id));
        }
      }
      return pool;
    }

    getManualSelectedServices() {
      const allServices = window.AppStore.getServices(false);
      const ids = Array.isArray(this.manualSelectedServiceIds) ? this.manualSelectedServiceIds : [];
      return ids.map(id => allServices.find(s => s.id === id)).filter(Boolean);
    }

    toggleManualServiceSelection(serviceId) {
      if (!Array.isArray(this.manualSelectedServiceIds)) {
        this.manualSelectedServiceIds = [];
      }
      const idx = this.manualSelectedServiceIds.indexOf(serviceId);
      if (idx >= 0) {
        this.manualSelectedServiceIds.splice(idx, 1);
      } else {
        const allServices = window.AppStore.getServices(false);
        const candidate = allServices.find(s => s.id === serviceId);
        if (!candidate) return;
        const currentSelected = this.getManualSelectedServices();
        const commonStaff = this.getCommonStaffForServicesList([...currentSelected, candidate]);
        if (commonStaff.length === 0) {
          const candStaff = this.getCommonStaffForServicesList([candidate]);
          const msg = candStaff.length > 0
            ? `"${candidate.name}" é realizado exclusivamente por ${candStaff.map(st => st.name.split(' ')[0]).join(', ')}. Agende separadamente ou limpe a seleção.`
            : `"${candidate.name}" não possui profissional ativa disponível no momento.`;
          window.AppRouter?.showToast?.(msg, 'error');
          return;
        }
        this.manualSelectedServiceIds.push(serviceId);
      }

      const hiddenSelect = document.getElementById('pkg-service-select');
      if (hiddenSelect) hiddenSelect.value = this.manualSelectedServiceIds[0] || '';

      const currentStaffVal = document.getElementById('pkg-staff-select')?.value || this.manualPrefillStaffId || '';
      this.populatePackageBookingSelect();
      this.updatePackageBookingStaffOptions(currentStaffVal);
    }

    updatePackageBookingStaffOptions(targetStaffId = '') {
      const staffSelect = document.getElementById('pkg-staff-select');
      if (!staffSelect) return;

      const selectedServices = this.getManualSelectedServices();
      const allActiveStaff = (window.AppStore.getStaff() || []).filter(s => s.active !== false);

      let eligibleStaff = selectedServices.length > 0
        ? this.getCommonStaffForServicesList(selectedServices)
        : allActiveStaff;

      if (eligibleStaff.length === 0) eligibleStaff = allActiveStaff;

      staffSelect.innerHTML = eligibleStaff.map(st => `
        <option value="${st.id}" data-name="${this.escapeHtml(st.name)}">
          ${this.escapeHtml(st.name)} (${this.escapeHtml(st.role || 'Profissional')})
        </option>
      `).join('');

      if (targetStaffId && eligibleStaff.some(s => s.id === targetStaffId)) {
        staffSelect.value = targetStaffId;
      } else if (eligibleStaff.length > 0) {
        staffSelect.value = eligibleStaff[0].id;
      }
    }

    filterAgendaByStaff(staffId) {
      this.agendaStaffFilter = staffId;
      const select = document.getElementById('agenda-staff-filter');
      if (select) select.value = staffId;
      this.renderAgenda();
    }

    populatePackageBookingSelect() {
      const checklistEl = document.getElementById('pkg-services-checklist');
      const summaryEl = document.getElementById('pkg-services-summary');
      const clearBtn = document.getElementById('pkg-clear-services-btn');
      const hiddenSelect = document.getElementById('pkg-service-select');
      if (!checklistEl) return;

      const allServices = window.AppStore.getServices(false).filter(s => !s.isAddon && s.active !== false);
      const selectedIds = Array.isArray(this.manualSelectedServiceIds) ? this.manualSelectedServiceIds : [];
      const selectedServices = this.getManualSelectedServices();
      if (hiddenSelect) hiddenSelect.value = selectedIds[0] || '';
      if (clearBtn) clearBtn.style.display = selectedIds.length > 0 ? 'inline-block' : 'none';

      const query = (this.manualServiceSearch || '').toLowerCase();
      const filtered = query
        ? allServices.filter(s =>
            (s.name || '').toLowerCase().includes(query) ||
            (s.category || '').toLowerCase().includes(query)
          )
        : allServices;

      if (filtered.length === 0) {
        checklistEl.innerHTML = `
          <div style="padding:18px 12px;text-align:center;font-size:0.78rem;color:#64748B;">
            Nenhum procedimento encontrado para esta busca.
          </div>
        `;
      } else {
        const grouped = new Map();
        filtered.forEach(s => {
          const cat = (s.category || 'Outros').trim();
          if (!grouped.has(cat)) grouped.set(cat, []);
          grouped.get(cat).push(s);
        });

        let html = '';
        for (const [catName, list] of grouped.entries()) {
          html += `<div class="pkg-svc-cat-header">${this.escapeHtml(catName)}</div>`;
          list.forEach(s => {
            const isSel = selectedIds.includes(s.id);
            const isCompatible = isSel || this.getCommonStaffForServicesList([...selectedServices, s]).length > 0;
            const srvStaff = this.getCommonStaffForServicesList([s]);
            const staffHint = srvStaff.length === 1 ? ` • ${srvStaff[0].name.split(' ')[0]}` : '';
            const dur = parseInt(s.duration, 10) || 60;
            const durTxt = dur >= 60 ? (dur % 60 ? `${Math.floor(dur / 60)}h${dur % 60}` : `${Math.floor(dur / 60)}h`) : `${dur}min`;
            const labelName = s.isPackage ? `[Pacote] ${s.name}` : s.name;

            html += `
              <div class="pkg-svc-item ${isSel ? 'is-selected' : ''} ${!isCompatible ? 'is-incompatible' : ''}" data-svc-id="${s.id}">
                <div class="pkg-svc-left">
                  <span class="pkg-svc-check">${isSel ? '✓' : ''}</span>
                  <div class="pkg-svc-info">
                    <span class="pkg-svc-name">${this.escapeHtml(labelName)}</span>
                    <span class="pkg-svc-meta">⏱️ ${durTxt}${this.escapeHtml(staffHint)}</span>
                  </div>
                </div>
                <span class="pkg-svc-price">R$ ${(Number(s.price) || 0).toFixed(2).replace('.', ',')}</span>
              </div>
            `;
          });
        }
        checklistEl.innerHTML = html;

        checklistEl.querySelectorAll('.pkg-svc-item').forEach(row => {
          row.addEventListener('click', () => {
            this.toggleManualServiceSelection(row.dataset.svcId);
          });
        });
      }

      if (summaryEl) {
        if (selectedServices.length === 0) {
          summaryEl.className = 'pkg-services-summary';
          summaryEl.innerHTML = '<span>Toque nos procedimentos acima para marcar 1 ou mais</span>';
        } else {
          const totalDur = selectedServices.reduce((acc, s) => acc + (parseInt(s.duration, 10) || 60), 0);
          const totalPrice = selectedServices.reduce((acc, s) => acc + (parseFloat(s.price) || 0), 0);
          const h = Math.floor(totalDur / 60);
          const m = totalDur % 60;
          const durFormatted = h > 0 ? (m > 0 ? `${h}h${m}min` : `${h}h`) : `${m}min`;
          summaryEl.className = 'pkg-services-summary has-selection';
          summaryEl.innerHTML = `
            <span>✓ ${selectedServices.length} procedimento${selectedServices.length > 1 ? 's' : ''} • ⏱️ ${durFormatted}</span>
            <strong>Total: R$ ${totalPrice.toFixed(2).replace('.', ',')}</strong>
          `;
        }
      }
    }

    populateStaffSelect(selectId, selectedStaffId = '', serviceIdOrIds = '') {
      const select = document.getElementById(selectId);
      if (!select) return;
      // Somente profissionais ativas (mantém a atual selecionada, mesmo que desativada, para não esvaziar a lista)
      let staff = window.AppStore.getStaff().filter(st => st.active !== false || st.id === selectedStaffId);
      const ids = Array.isArray(serviceIdOrIds)
        ? serviceIdOrIds.filter(Boolean)
        : (serviceIdOrIds ? [serviceIdOrIds] : []);
      if (ids.length > 0) {
        const allSvcs = window.AppStore.getServices(false);
        for (const sid of ids) {
          const srv = allSvcs.find(s => s.id === sid);
          if (srv && Array.isArray(srv.assignedStaffIds) && srv.assignedStaffIds.length > 0) {
            const habilitated = staff.filter(st => srv.assignedStaffIds.includes(st.id) || st.id === selectedStaffId);
            if (habilitated.length > 0) staff = habilitated;
          }
        }
      }
      select.innerHTML = staff.map(st => `
        <option value="${st.id}" data-name="${st.name}" ${st.id === selectedStaffId ? 'selected' : ''}>
          ${st.name} (${st.role || 'Profissional'})
        </option>
      `).join('');
    }

    async checkAuthAndOpen() {
      if (this.isAuthenticated) {
        this.renderDashboard();
        if (window.AppStore && typeof window.AppStore.pollDynamicData === 'function' &&
            (Date.now() - (window.AppStore._lastDynamicPollAt || 0) >= 3000)) {
          window.AppStore.pollDynamicData().catch(() => {});
        }
        return;
      }

      // Check existing signed session token in storage
      const token = (window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '');
      const exp = Number((window.AppStore?.getAdminExpires ? window.AppStore.getAdminExpires() : 0) || 0);

      if (token && (!exp || Date.now() < exp) && window.AppStore && typeof window.AppStore.verifyAdminSession === 'function') {
        const check = await window.AppStore.verifyAdminSession(token);
        if (check && check.authenticated) {
          this.isAuthenticated = true;
          if (check.expiresAt) {
            try { window.AppStore?.setAdminSession?.(token, check.expiresAt); } catch (_) {}
          }
          this.startSessionWatcher();
          if (window.closeModal) {
            window.closeModal('admin-login-modal');
          } else {
            document.getElementById('admin-login-modal')?.classList.remove('active');
          }

          try { await window.AppStore.refresh(); } catch (_) {}

          this.renderDashboard();
          return;
        }
      }

      try {
        window.AppStore?.clearAdminSession?.();
      } catch (_) {}

      const modal = document.getElementById('admin-login-modal');
      if (modal) {
        if (window.openModal) {
          window.openModal('admin-login-modal');
        } else {
          modal.classList.add('active');
        }
        setTimeout(() => document.getElementById('admin-pin-input')?.focus(), 50);
      }
    }

    renderDashboard() {
      this.switchTab(this.activeTab || 'home');
      this.renderKPIs();
      this.renderOnboardingChecklist();
      this.renderWorkingHours();
      this.renderBlocks();
      this.renderStaffList();
      this.renderSettingsForms();
      this.renderCategoriesList();
      this.renderServicesList();
      if (window.WhatsAppAdmin && typeof window.WhatsAppAdmin.checkStatus === 'function') {
        window.WhatsAppAdmin.checkStatus();
      }
    }

    renderKPIs() {
      const appointments = window.AppStore.getAppointments();
      const todayStr = this.getTodayDateString();

      const todayApts = appointments.filter(a => a.date === todayStr && a.status !== 'cancelled' && a.status !== 'rejected');
      const confirmedCount = todayApts.filter(a => a.status === 'confirmed').length;
      const completedCount = todayApts.filter(a => a.status === 'completed').length;
      const pendingCount = todayApts.filter(a => a.status === 'pending_pix' || a.status === 'pending_approval').length;
      const totalPredicted = todayApts.reduce((acc, a) => acc + (Number(a.totalPrice) || 0), 0);

      // Caixa Real Recebido Hoje (Regime de Caixa por data de pagamento real):
      // 1. Sinal PIX pago HOJE (paidAt de hoje, independente de a reserva ser hoje ou futura).
      //    Se cancelado mas com sinal retido (pixStatus === 'paid' e pixRefunded !== true), permanece como receita no caixa de hoje.
      // 2. Atendimentos concluídos HOJE (completedAt de hoje): valor restante pago no balcão (totalPrice - sinalPIX).
      //    Se o atendimento foi realizado com sessão de pacote pré-pago (isPackageSession === true), o valor é R$ 0,00.
      // 3. Venda de novos pacotes ocorrida hoje (createdAt de hoje).
      // 4. Lançamentos manuais de receita (income) registrados hoje.

      const allAppointments = appointments || [];

      // 1. Sinais PIX pagos HOJE
      const pixDepositsToday = allAppointments.reduce((acc, a) => {
        if (a.pixStatus === 'paid' && a.pixRefunded !== true) {
          const paidDateStr = dateKeyInSaoPaulo(a.paidAt || a.createdAt);
          if (paidDateStr === todayStr) {
            return acc + (Number(a.pixDepositAmount) || 0);
          }
        }
        return acc;
      }, 0);

      // 2. Restante pago no balcão de atendimentos concluídos HOJE
      const counterCompletedToday = allAppointments.reduce((acc, a) => {
        if (a.status === 'completed') {
          // Sessões de pacote já quitadas no passado NÃO somam receita nova no balcão
          if (a.isPackageSession) return acc;

          const completedDateStr = dateKeyInSaoPaulo(a.completedAt || a.date);
          if (completedDateStr === todayStr) {
            const total = Number(a.totalPrice) || 0;
            // Se o sinal foi pago via PIX, subtrai para contabilizar somente o valor adicional do balcão
            const deposit = (a.pixStatus === 'paid') ? (Number(a.pixDepositAmount) || 0) : 0;
            const remainingAtCounter = Math.max(0, total - deposit);
            return acc + remainingAtCounter;
          }
        }
        return acc;
      }, 0);

      // 3. Venda de novos pacotes hoje (se houver vendas registradas hoje)
      const clientPackages = window.AppStore.getClientPackages?.() || [];
      const packagesSoldToday = clientPackages
        .filter(p => dateKeyInSaoPaulo(p.createdAt) === todayStr && p.status !== 'cancelled')
        .reduce((acc, p) => acc + (Number(p.pricePaid || p.totalPrice || p.price) || 0), 0);

      // 4. Transações manuais de entrada registradas hoje
      const manualIncomes = (window.AppStore.getManualTransactions?.() || [])
        .filter(t => t.type === 'income' && dateKeyInSaoPaulo(t.date || t.createdAt) === todayStr)
        .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);

      const totalReceivedToday = pixDepositsToday + counterCompletedToday + packagesSoldToday + manualIncomes;

      const kpiToday = document.getElementById('kpi-today-count');
      if (kpiToday) kpiToday.textContent = todayApts.length;

      const kpiTodaySub = document.getElementById('kpi-today-sub');
      if (kpiTodaySub) kpiTodaySub.textContent = `${confirmedCount + completedCount} confirmados hoje`;

      const kpiConfirmed = document.getElementById('kpi-confirmed-count');
      if (kpiConfirmed) kpiConfirmed.textContent = confirmedCount + completedCount;

      const kpiPending = document.getElementById('kpi-pending-count');
      if (kpiPending) kpiPending.textContent = pendingCount;

      const kpiRevenue = document.getElementById('kpi-today-revenue');
      if (kpiRevenue) kpiRevenue.textContent = `R$ ${totalPredicted.toFixed(2).replace('.', ',')}`;

      const kpiReceived = document.getElementById('kpi-today-received');
      if (kpiReceived) kpiReceived.textContent = `R$ ${totalReceivedToday.toFixed(2).replace('.', ',')}`;

      // Notification badge on Financeiro/Mais bottom nav (sinais PIX pendentes + solicitações em análise)
      const allPendingAttention = appointments.filter(a => a.status === 'pending_pix' || a.status === 'pending_approval').length;
      const navBadge = document.getElementById('nav-badge-finance');
      if (navBadge) {
        if (allPendingAttention > 0) {
          navBadge.textContent = allPendingAttention;
          navBadge.style.display = 'flex';
        } else {
          navBadge.style.display = 'none';
        }
      }
    }

    async renderDaySlotsPanel() {
      const panel = document.getElementById('agenda-day-slots-panel');
      if (!panel) return;

      const scopedStaffId = (this.agendaStaffFilter && this.agendaStaffFilter !== 'all') ? this.agendaStaffFilter : '';
      const scopedStaffObj = scopedStaffId ? (window.AppStore.getStaff() || []).find(s => s.id === scopedStaffId) : null;
      const scopeBadgeHtml = scopedStaffObj
        ? `<span style="padding:2px 8px;border-radius:99px;background:#EEF2FF;color:#3730A3;border:1px solid #C7D2FE;font-size:0.71rem;font-weight:700;">👤 Agenda de ${this.escapeHtml(scopedStaffObj.name)}</span>`
        : `<span style="padding:2px 8px;border-radius:99px;background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;font-size:0.71rem;font-weight:700;">🏢 Salão Inteiro</span>`;

      const overview = await window.AppStore.getDaySlotsOverview(this.selectedDate, 60, scopedStaffId);
      const slots = overview.slots || [];
      const fullDayBlocked = !!overview.fullDayBlocked;
      const fullDayBlockId = overview.fullDayBlockId || null;
      const dayActive = overview.dayActive !== false;

      // Update header toggle button
      const fullDayBtn = document.getElementById('btn-toggle-full-day-block');
      if (fullDayBtn) {
        fullDayBtn.dataset.blockId = fullDayBlockId || '';
        fullDayBtn.dataset.blocked = fullDayBlocked ? 'true' : 'false';
        if (fullDayBlocked) {
          fullDayBtn.textContent = scopedStaffObj ? `🔓 Reabrir Dia (${scopedStaffObj.name.split(' ')[0]})` : '🔓 Reabrir Dia Inteiro';
          fullDayBtn.style.background = '#FEF2F2';
          fullDayBtn.style.borderColor = '#DC2626';
          fullDayBtn.style.color = '#DC2626';
        } else {
          fullDayBtn.textContent = scopedStaffObj ? `🔒 Fechar Dia (${scopedStaffObj.name.split(' ')[0]})` : '🔒 Fechar Dia Inteiro';
          fullDayBtn.style.background = '';
          fullDayBtn.style.borderColor = '#DC2626';
          fullDayBtn.style.color = '#DC2626';
        }
      }

      if (fullDayBlocked) {
        panel.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;background:#FEF2F2;border:1px solid #FECACA;padding:12px 14px;border-radius:10px;">
            <div>
              <strong style="color:#991B1B;font-size:0.9rem;display:block;">🚫 ${scopedStaffObj ? `Agenda de ${this.escapeHtml(scopedStaffObj.name)} fechada nesta data` : 'Este dia está fechado para o salão inteiro'}</strong>
              <span style="color:#B91C1C;font-size:0.78rem;">Nenhum horário ${scopedStaffObj ? 'desta profissional' : ''} está visível para clientes nesta data.</span>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" style="background:#DC2626;border-color:#DC2626;" onclick="AdminController.toggleFullDayBlock()">
                🔓 Reabrir Agora
              </button>
            </div>
          </div>
        `;
        return;
      }

      if (!dayActive && slots.length === 0) {
        panel.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;background:#F8FAFC;border:1px dashed #CBD5E1;padding:12px 14px;border-radius:10px;">
            <div>
              <strong style="color:#334155;font-size:0.88rem;display:block;">Dia de folga no expediente ${scopedStaffObj ? `de ${this.escapeHtml(scopedStaffObj.name)}` : 'padrão'}</strong>
              <span style="color:#64748B;font-size:0.76rem;">Deseja atender neste dia? Inclua horários extras específicos ou ative o dia em Horários & Bloqueios.</span>
            </div>
            <button type="button" class="btn btn-outline btn-sm" style="border-color:#059669;color:#059669;" onclick="AdminController.openExtraSlotModal('${scopedStaffId}')">
              + Liberar Horário Extra Neste Dia
            </button>
          </div>
        `;
        return;
      }

      const freeCount = slots.filter(s => s.status === 'available').length;
      const busyCount = slots.filter(s => s.status === 'booked').length;
      const closedCount = slots.filter(s => s.status === 'blocked' || s.status === 'excluded').length;

      panel.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <div>
            <div style="font-weight:700;font-size:0.88rem;color:var(--text-main);display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span>Controle Rápido de Horários do Dia</span>
              ${scopeBadgeHtml}
            </div>
            <div style="font-size:0.74rem;color:var(--text-muted);margin-top:2px;">
              ${scopedStaffObj
                ? `Clique em um horário para fechar/reabrir <strong>apenas na agenda de ${this.escapeHtml(scopedStaffObj.name)}</strong>.`
                : 'Selecione o nome de uma profissional acima para fechar/reabrir horários apenas na agenda dela, ou clique abaixo para aplicar ao salão todo.'}
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;font-size:0.72rem;font-weight:600;flex-wrap:wrap;">
            <span style="padding:2px 8px;border-radius:99px;background:#ECFDF5;color:#047857;border:1px solid #A7F3D0;">${freeCount} livres</span>
            <span style="padding:2px 8px;border-radius:99px;background:#FEF3C7;color:#B45309;border:1px solid #FDE68A;">${busyCount} agendados</span>
            <span style="padding:2px 8px;border-radius:99px;background:#F1F5F9;color:#475569;border:1px solid #CBD5E1;">${closedCount} fechados</span>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${slots.map(slot => {
            if (slot.status === 'booked') {
              return `
                <button type="button"
                  onclick="AdminController.openAppointmentDetails('${slot.appointmentId || ''}')"
                  title="Ocupado: ${slot.clientName || 'Cliente'} - Clique para ver detalhes"
                  style="padding:6px 10px;border-radius:8px;font-size:0.76rem;font-weight:700;cursor:pointer;background:#FFFBEB;border:1px solid #FCD34D;color:#92400E;display:inline-flex;align-items:center;gap:4px;">
                  <span>${slot.time}</span>
                  <span style="font-size:0.65rem;font-weight:600;max-width:70px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">• ${slot.clientName ? slot.clientName.split(' ')[0] : 'Ocupado'}</span>
                </button>
              `;
            }
            if (slot.status === 'excluded' || slot.status === 'blocked') {
              return `
                <button type="button"
                  onclick="AdminController.toggleSingleSlot('${slot.time}', 'closed', '${slot.blockId || ''}')"
                  title="${slot.reason || 'Horário fechado'} — Clique para REABRIR este horário"
                  style="padding:6px 10px;border-radius:8px;font-size:0.76rem;font-weight:600;cursor:pointer;background:#FEF2F2;border:1px dashed #FCA5A5;color:#B91C1C;text-decoration:line-through;display:inline-flex;align-items:center;gap:4px;">
                  <span>${slot.time}</span>
                  <span style="text-decoration:none;font-size:0.65rem;">🔒</span>
                </button>
              `;
            }
            if (slot.isExtra) {
              return `
                <button type="button"
                  onclick="AdminController.toggleSingleSlot('${slot.time}', 'extra', '${slot.extraBlockId || ''}')"
                  title="Horário Extra Incluído — Clique para remover ou agendar"
                  style="padding:6px 10px;border-radius:8px;font-size:0.76rem;font-weight:700;cursor:pointer;background:#D1FAE5;border:1px solid #10B981;color:#065F46;display:inline-flex;align-items:center;gap:4px;">
                  <span>★ ${slot.time}</span>
                  <span style="font-size:0.65rem;">Extra</span>
                </button>
              `;
            }
            return `
              <button type="button"
                onclick="AdminController.toggleSingleSlot('${slot.time}', 'open', '')"
                title="Horário Livre (${slot.time}) — Clique para fechar/excluir este horário ou encaixar cliente"
                style="padding:6px 10px;border-radius:8px;font-size:0.76rem;font-weight:600;cursor:pointer;background:#ECFDF5;border:1px solid #A7F3D0;color:#047857;display:inline-flex;align-items:center;gap:4px;">
                <span>${slot.time}</span>
                <span style="font-size:0.65rem;opacity:0.75;">✓</span>
              </button>
            `;
          }).join('')}
          <button type="button"
            onclick="AdminController.openExtraSlotModal()"
            title="Adicionar um horário extra personalizado nesta data"
            style="padding:6px 11px;border-radius:8px;font-size:0.75rem;font-weight:700;cursor:pointer;background:#FFFFFF;border:1px dashed #059669;color:#059669;">
            + Incluir Horário
          </button>
        </div>
      `;
    }

    async toggleSingleSlot(time, currentState, blockId) {
      if (currentState === 'closed') {
        if (blockId) {
          await window.AppStore.removeBlock(blockId);
          window.AppRouter.showToast(`Horário ${time}h reaberto para agendamento!`);
          this.renderAgenda();
          this.renderBlocks();
        } else {
          window.AppRouter.showToast('Este horário faz parte de um bloqueio maior. Remova na lista abaixo.');
        }
        return;
      }

      if (currentState === 'extra') {
        if (confirm(`Deseja remover o horário extra das ${time}h desta data?`)) {
          if (blockId) await window.AppStore.removeBlock(blockId);
          window.AppRouter.showToast(`Horário extra ${time}h removido.`);
          this.renderAgenda();
          this.renderBlocks();
        }
        return;
      }

      // When clicking an open slot, exclude/close it with 1 click (scoped to selected professional if filtered)
      const scopedStaffId = (this.agendaStaffFilter && this.agendaStaffFilter !== 'all') ? this.agendaStaffFilter : '';
      const scopedStaffObj = scopedStaffId ? (window.AppStore.getStaff() || []).find(s => s.id === scopedStaffId) : null;
      await window.AppStore.excludeSingleSlot(this.selectedDate, time, scopedStaffId);
      window.AppRouter.showToast(scopedStaffObj
        ? `Horário ${time}h fechado apenas para ${scopedStaffObj.name}!`
        : `Horário ${time}h fechado para o salão inteiro!`);
      this.renderAgenda();
      this.renderBlocks();
    }

    async toggleFullDayBlock() {
      const btn = document.getElementById('btn-toggle-full-day-block');
      const isBlocked = btn?.dataset.blocked === 'true';
      const blockId = btn?.dataset.blockId || '';
      const scopedStaffId = (this.agendaStaffFilter && this.agendaStaffFilter !== 'all') ? this.agendaStaffFilter : '';
      const scopedStaffObj = scopedStaffId ? (window.AppStore.getStaff() || []).find(s => s.id === scopedStaffId) : null;

      if (isBlocked && blockId) {
        await window.AppStore.removeBlock(blockId);
        window.AppRouter.showToast(scopedStaffObj ? `Agenda de ${scopedStaffObj.name} reaberta!` : 'Dia reaberto para agendamentos!');
      } else {
        await window.AppStore.addBlock({
          date: this.selectedDate,
          fullDay: true,
          startTime: '00:00',
          endTime: '23:59',
          staffId: scopedStaffId || undefined,
          reason: scopedStaffObj ? `Folga — ${scopedStaffObj.name}` : 'Dia Fechado pelo Painel'
        });
        window.AppRouter.showToast(scopedStaffObj
          ? `Dia inteiro fechado apenas na agenda de ${scopedStaffObj.name}!`
          : 'Dia inteiro fechado para o salão todo!');
      }
      this.renderAgenda();
      this.renderBlocks();
    }

    setAgendaView(view) {
      if (!['day', 'week', 'list'].includes(view)) return;
      this.agendaView = view;

      // Update toggle buttons active state
      document.querySelectorAll('.agenda-view-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === view);
      });

      // Update view containers visibility
      const dayEl = document.getElementById('agenda-view-day');
      const weekEl = document.getElementById('agenda-view-week');
      const listEl = document.getElementById('agenda-view-list');

      if (dayEl) dayEl.style.display = (view === 'day') ? '' : 'none';
      if (weekEl) weekEl.style.display = (view === 'week') ? '' : 'none';
      if (listEl) listEl.style.display = (view === 'list') ? '' : 'none';

      this.renderAgenda();
    }

    selectDateAndSwitchToDay(dateStr) {
      this.selectedDate = dateStr;
      this.setAgendaView('day');
    }

    populateAgendaStaffFilter() {
      const select = document.getElementById('agenda-staff-filter');
      const pillsBar = document.getElementById('agenda-staff-pills');
      const staff = window.AppStore.getStaff().filter(s => s.active !== false);
      const curVal = this.agendaStaffFilter || 'all';

      if (select) {
        if (staff.length <= 1) {
          select.style.display = 'none';
        } else {
          select.style.display = '';
          let opts = '<option value="all">Todas as profissionais</option>';
          staff.forEach(st => {
            opts += '<option value="' + st.id + '" ' + (st.id === curVal ? 'selected' : '') + '>' + st.name + ' (' + (st.role || 'Profissional') + ')</option>';
          });
          select.innerHTML = opts;
        }
      }

      if (pillsBar) {
        if (staff.length <= 1) {
          pillsBar.innerHTML = '';
          pillsBar.style.display = 'none';
        } else {
          pillsBar.style.display = 'flex';
          const isAll = (curVal === 'all');
          let pillsHtml = '<button type="button" class="agenda-staff-pill ' + (isAll ? 'active' : '') + '" onclick="AdminController.filterAgendaByStaff(\'all\')" style="padding:6px 14px;border-radius:20px;font-size:0.8rem;font-weight:600;border:1px solid ' + (isAll ? 'var(--color-primary, #047857)' : 'var(--border-color, #E5E7EB)') + ';background:' + (isAll ? 'var(--color-primary, #047857)' : '#FFFFFF') + ';color:' + (isAll ? '#FFFFFF' : 'var(--text-main, #1F2937)') + ';cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;transition:all 0.15s ease;"><span>👥</span> Toda a Equipe (Multicolunas)</button>';
          
          staff.forEach((st) => {
            const isSelected = (curVal === st.id);
            const role = st.role || 'Profissional';
            let emoji = '👤';
            if (role.toLowerCase().includes('nail')) emoji = '💅';
            else if (role.toLowerCase().includes('lash') || role.toLowerCase().includes('cílios') || role.toLowerCase().includes('cilios')) emoji = '👁️';
            else if (role.toLowerCase().includes('bronz')) emoji = '☀️';
            else if (role.toLowerCase().includes('tranc') || role.toLowerCase().includes('cabelo')) emoji = '✂️';
            else if (role.toLowerCase().includes('estét') || role.toLowerCase().includes('estet')) emoji = '✨';

            pillsHtml += '<button type="button" class="agenda-staff-pill ' + (isSelected ? 'active' : '') + '" onclick="AdminController.filterAgendaByStaff(\'' + st.id + '\')" style="padding:6px 14px;border-radius:20px;font-size:0.8rem;font-weight:600;border:1px solid ' + (isSelected ? 'var(--color-primary, #047857)' : 'var(--border-color, #E5E7EB)') + ';background:' + (isSelected ? 'var(--color-primary, #047857)' : '#FFFFFF') + ';color:' + (isSelected ? '#FFFFFF' : 'var(--text-main, #1F2937)') + ';cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;transition:all 0.15s ease;"><span>' + emoji + '</span> Agenda ' + st.name.split(' ')[0] + ' (' + role + ')</button>';
          });
          pillsBar.innerHTML = pillsHtml;
        }
      }
    }

    renderAgenda() {
      const dateDisplay = document.getElementById('agenda-current-date-title');
      const dateObj = new Date(this.selectedDate + "T12:00:00");
      if (dateDisplay) {
        dateDisplay.textContent = dateObj.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
      }

      const datePicker = document.getElementById('agenda-date-picker');
      if (datePicker && datePicker.value !== this.selectedDate) {
        datePicker.value = this.selectedDate;
      }

      // Populate staff dropdown
      this.populateAgendaStaffFilter();

      // Render 4-Week Navigation Bar
      this.renderAgendaWeeksBar();

      // Render Week Strip
      this.renderWeekStrip();

      // Render Day Summary
      this.renderAgendaDaySummary();

      // Render Day Slots overview in background for fullDay toggle label
      this.renderDaySlotsPanel();

      // Dispatch to active view
      if (this.agendaView === 'week') {
        this.renderWeekGrid();
      } else if (this.agendaView === 'list') {
        this.renderListGrid();
      } else {
        this.renderDayGrid();
      }
    }

        renderDayGrid() {
      const container = document.getElementById('agenda-day-grid');
      if (!container) return;

      const dateObj = new Date(this.selectedDate + "T12:00:00");
      const dow = dateObj.getDay();
      const settings = window.AppStore.getSettings() || {};
      const studioWh = settings.workingHours?.[dow] || { active: true, start: "08:30", end: "19:00", lunchStart: "12:30", lunchEnd: "13:30" };
      const studioDayIsActive = studioWh.active !== false;

      // Staff filter & multi-column determination
      const allStaff = window.AppStore.getStaff();
      const activeStaff = allStaff.filter(s => s.active !== false);
      const isTeamMode = activeStaff.length > 1;
      const selectedStaffId = this.agendaStaffFilter || 'all';
      const isMultiColumn = isTeamMode && selectedStaffId === 'all';

      // Palettes for staff columns & avatars (Luxury Studio aesthetics)
      const staffPalettes = [
        { bg: '#ECFDF5', text: '#065F46', border: '#A7F3D0' },
        { bg: '#FDF2F8', text: '#9D174D', border: '#FBCFE8' },
        { bg: '#EEF2FF', text: '#3730A3', border: '#C7D2FE' },
        { bg: '#FEF3C7', text: '#92400E', border: '#FDE68A' },
        { bg: '#F3E8FF', text: '#6B21A8', border: '#E9D5FF' },
        { bg: '#F0FDFA', text: '#115E59', border: '#99F6E4' }
      ];

      // Determine bounding working hours across studio and all active staff
      let minH = 8;
      let maxH = 19;
      if (studioWh.start) {
        const parts = studioWh.start.split(':').map(Number);
        if (!isNaN(parts[0])) minH = Math.min(minH, parts[0]);
      }
      if (studioWh.end) {
        maxH = Math.max(maxH, this.parseEndHour(studioWh.end));
      }

      activeStaff.forEach(st => {
        if (st.customHoursEnabled && st.workingHours?.[dow] && st.workingHours[dow].active !== false) {
          const sWh = st.workingHours[dow];
          if (sWh.start) {
            const parts = sWh.start.split(':').map(Number);
            if (!isNaN(parts[0])) minH = Math.min(minH, parts[0]);
          }
          if (sWh.end) {
            maxH = Math.max(maxH, this.parseEndHour(sWh.end));
          }
        }
      });

      const minHour = Math.max(6, Math.min(8, minH));
      const maxHour = Math.min(24, Math.max(19, maxH));
      const totalHours = maxHour - minHour;
      const HOUR_HEIGHT = 70; // 70px per hour
      const totalGridHeight = totalHours * HOUR_HEIGHT;

      // Appointments on selectedDate (all non-cancelled/non-rejected)
      const allDayApts = window.AppStore.getAppointments().filter(a => a.date === this.selectedDate && a.status !== 'cancelled' && a.status !== 'rejected');
      const dayBlocks = window.AppStore.getBlocks().filter(b => b.date === this.selectedDate);
      const isBlkFullDay = (b) => Boolean(b.fullDay || (b.startTime === '00:00' && (b.endTime === '23:59' || b.endTime === '23:50')));
      const fullDayBlock = dayBlocks.find(b => isBlkFullDay(b) && !b.staffId);

      // Time Axis HTML (with aligned 58px header)
      let timeAxisHtml = `
        <div class="agenda-time-axis-header">Horário</div>
      `;
      for (let h = minHour; h <= maxHour; h++) {
        const hStr = h === 24 ? '00:00' : (String(h).padStart(2, '0') + ':00');
        timeAxisHtml += `
          <div class="agenda-time-axis-label" style="height:${HOUR_HEIGHT}px;">
            <span class="agenda-time-axis-text">${hStr}</span>
          </div>
        `;
      }

      // Shared Grid Lines HTML
      let gridLinesHtml = '';
      for (let h = minHour; h < maxHour; h++) {
        gridLinesHtml += `
          <div class="agenda-grid-hour-line" style="height:${HOUR_HEIGHT}px;">
            <div class="agenda-grid-half-line"></div>
          </div>
        `;
      }

      // Shared Current Time Line (Red)
      const now = new Date();
      const todayStr = this.getTodayDateString();
      const isToday = this.selectedDate === todayStr;
      let nowLineHtml = '';
      if (isToday) {
        const curMins = now.getHours() * 60 + now.getMinutes();
        if (curMins >= minHour * 60 && curMins <= maxHour * 60) {
          const topPx = ((curMins - minHour * 60) / 60) * HOUR_HEIGHT;
          nowLineHtml = `<div class="agenda-current-time-marker" style="top:${topPx}px;" title="Horário atual: ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}"></div>`;
        }
      }

      // Helper to render proportional continuous appointment blocks
      const buildAptBlocksHtml = (apts, hideStaffName = false) => {
        let html = '';
        apts.forEach(apt => {
          const [ah, am] = (apt.time || '09:00').split(':').map(Number);
          const aptStart = ah * 60 + am;
          const duration = parseInt(apt.duration, 10) || 60;
          const aptEnd = aptStart + duration;
          const endH = Math.floor(aptEnd / 60);
          const endM = aptEnd % 60;
          const endTimeStr = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;

          const topPx = ((aptStart - minHour * 60) / 60) * HOUR_HEIGHT;
          const heightPx = Math.max(46, (duration / 60) * HOUR_HEIGHT);

          let statusClass = 'agenda-block-confirmed';
          let statusBadge = '<span class="badge badge-status-confirmed" style="font-size:0.68rem;padding:2px 6px;">Confirmado</span>';
          if (apt.status === 'completed') {
            statusClass = 'agenda-block-completed';
            statusBadge = '<span class="badge badge-status-completed" style="font-size:0.68rem;padding:2px 6px;">Concluído</span>';
          } else if (apt.status === 'pending_approval') {
            statusClass = 'agenda-block-pending';
            const hasPaidPix = apt.pixStatus === 'paid' && Number(apt.pixDepositAmount || 0) > 0;
            statusBadge = hasPaidPix
              ? '<span class="badge badge-status-pending" style="font-size:0.68rem;padding:2px 6px;">⏳ Em Análise • ✓ PIX</span>'
              : '<span class="badge badge-status-pending" style="font-size:0.68rem;padding:2px 6px;">⏳ Em Análise</span>';
          } else if (apt.status === 'pending_pix' || apt.status === 'pending_package_approval') {
            statusClass = 'agenda-block-pending';
            statusBadge = '<span class="badge badge-status-pending" style="font-size:0.68rem;padding:2px 6px;">Aguardando Sinal</span>';
          } else if (apt.status === 'cancelled' || apt.status === 'rejected') {
            statusClass = 'agenda-block-cancelled';
            statusBadge = `<span class="badge badge-status-cancelled" style="font-size:0.68rem;padding:2px 6px;">${apt.status === 'rejected' ? 'Não Aceito' : 'Cancelado'}</span>`;
          }

          const staffText = (!hideStaffName && apt.staffName) ? ` • ${apt.staffName}` : '';
          const priceText = `R$ ${(apt.totalPrice || 0).toFixed(2).replace('.', ',')}`;

          html += `
            <div class="agenda-block ${statusClass}"
                 style="top:${topPx}px;height:${heightPx}px;"
                 onclick="AdminController.openAppointmentDetails('${apt.id}')"
                 title="Clique para ver detalhes, gerenciar ou reagendar ${apt.clientName}">
              <div class="agenda-block-header">
                <span class="agenda-block-time">${apt.time} - ${endTimeStr} (${duration} min)</span>
                ${statusBadge}
              </div>
              <div class="agenda-block-client">${apt.clientName}</div>
              <div class="agenda-block-service">${apt.serviceName}${staffText}</div>
              <div class="agenda-block-footer">
                <span>${priceText}</span>
                <span style="font-size:0.72rem;text-decoration:underline;cursor:pointer;">Ver detalhes &rarr;</span>
              </div>
            </div>
          `;
        });
        return html;
      };

      // Helper to render Column Body (Grid lines, lunch, custom blocks, free slots, appointments)
      const buildColumnBodyHtml = (colWh, colApts, colBlocks, targetStaffId, staffShortName = '') => {
        const isColActive = colWh.active !== false;
        const staffFullDayBlk = !fullDayBlock ? colBlocks.find(b => isBlkFullDay(b) && b.staffId && b.staffId === targetStaffId) : null;
        const hasStaffExtraToday = colBlocks.some(b => String(b.reason || '').startsWith('[EXTRA]'));

        // If this specific professional has a full-day block today (while salon is open)
        if (staffFullDayBlk && !hasStaffExtraToday && colApts.length === 0) {
          return `
            <div class="agenda-grid-lines">
              ${gridLinesHtml}
            </div>
            <div class="agenda-staff-off-overlay" style="background:rgba(254,242,242,0.88);">
              <span class="agenda-staff-off-badge" style="background:#FEE2E2;color:#991B1B;border-color:#FECACA;">🔒 Agenda Bloqueada</span>
              <span class="agenda-staff-off-text" style="color:#7F1D1D;">${this.escapeHtml(staffFullDayBlk.reason || 'Folga individual')}</span>
              <button type="button" class="btn btn-outline btn-sm" style="margin-top:10px;font-size:0.72rem;background:#FFFFFF;border-color:#FCA5A5;color:#B91C1C;"
                      onclick="AppStore.removeBlock('${staffFullDayBlk.id}')">
                🔓 Desbloquear ${this.escapeHtml(staffShortName || 'Agenda')}
              </button>
            </div>
            ${nowLineHtml}
          `;
        }

        // If whole column is OFF today (and no extra slots or appointments exist on this column)
        if (!isColActive && !hasStaffExtraToday && colApts.length === 0) {
          return `
            <div class="agenda-grid-lines">
              ${gridLinesHtml}
            </div>
            <div class="agenda-staff-off-overlay">
              <span class="agenda-staff-off-badge">Folga da Profissional</span>
              <span class="agenda-staff-off-text">Sem expediente nesta data</span>
              <button type="button" class="btn btn-outline btn-sm" style="margin-top:10px;font-size:0.72rem;background:#FFFFFF;"
                      onclick="AdminController.openExtraSlotModal('${targetStaffId || ''}')">
                + Abrir Horário Extra
              </button>
            </div>
            ${nowLineHtml}
          `;
        }

        // 1. Free slots clickable layer
        let freeSlotsHtml = '';
        for (let h = minHour; h < maxHour; h++) {
          for (let m = 0; m < 60; m += 30) {
            const slotMins = h * 60 + m;
            const topPx = ((slotMins - minHour * 60) / 60) * HOUR_HEIGHT;
            const heightPx = (30 / 60) * HOUR_HEIGHT;
            const timeStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

            // Working hours range check
            let inWorkingHours = true;
            if (colWh.start && colWh.end) {
              const [sh, sm] = colWh.start.split(':').map(Number);
              const startMins = sh * 60 + (sm || 0);
              const endMins = this.parseEndTimeMins(colWh.end, startMins);
              if (slotMins < startMins || slotMins + 30 > endMins) {
                inWorkingHours = false;
              }
            }

            // Check appointment overlap
            const hasAptOverlap = colApts.some(a => {
              const [ah, am] = (a.time || '00:00').split(':').map(Number);
              const aptStart = ah * 60 + am;
              const aptEnd = aptStart + (parseInt(a.duration, 10) || 60);
              return slotMins >= aptStart && slotMins < aptEnd;
            });

            // Check lunch overlap
            let isLunch = false;
            if (colWh.lunchStart && colWh.lunchEnd) {
              const [lh1, lm1] = colWh.lunchStart.split(':').map(Number);
              const [lh2, lm2] = colWh.lunchEnd.split(':').map(Number);
              const lStart = lh1 * 60 + (lm1 || 0);
              const lEnd = lh2 * 60 + (lm2 || 0);
              if (lEnd > lStart && slotMins >= lStart && slotMins < lEnd) isLunch = true;
            }

            const hasBlockOverlap = Boolean(staffFullDayBlk) || colBlocks.some(b => {
              if (String(b.reason || '').startsWith('[EXTRA]')) return false;
              const [bh1, bm1] = (b.startTime || '00:00').split(':').map(Number);
              const bStart = bh1 * 60 + (bm1 || 0);
              const bEnd = this.parseEndTimeMins(b.endTime || '23:59', bStart);
              return slotMins < bEnd && (slotMins + 30) > bStart;
            });

            if (inWorkingHours && !hasAptOverlap && !hasBlockOverlap && !isLunch && !fullDayBlock) {
              const hintLabel = staffShortName ? `${staffShortName} · ${timeStr}` : `+ Agendar / Bloquear (${timeStr})`;
              freeSlotsHtml += `
                <div class="agenda-free-slot-zone"
                     style="top:${topPx}px;height:${heightPx}px;"
                     onclick="AdminController.openSlotActionMenu('${timeStr}', '${targetStaffId || ''}')"
                     title="Horário livre. Clique para agendar ou bloquear às ${timeStr}">
                  <span class="agenda-free-slot-hint">${hintLabel}</span>
                </div>
              `;
            }
          }
        }

        // 2. Blocks HTML (Lunch and Custom Blocks)
        let blocksHtml = '';

        // Lunch block
        if (colWh.lunchStart && colWh.lunchEnd) {
          const [lh1, lm1] = colWh.lunchStart.split(':').map(Number);
          const [lh2, lm2] = colWh.lunchEnd.split(':').map(Number);
          const lStart = lh1 * 60 + (lm1 || 0);
          const lEnd = lh2 * 60 + (lm2 || 0);
          if (lEnd > lStart && lEnd > minHour * 60 && lStart < maxHour * 60) {
            const topPx = Math.max(0, ((lStart - minHour * 60) / 60) * HOUR_HEIGHT);
            const heightPx = Math.max(28, ((lEnd - lStart) / 60) * HOUR_HEIGHT);
            blocksHtml += `
              <div class="agenda-block agenda-block-lunch" style="top:${topPx}px;height:${heightPx}px;">
                <div class="agenda-block-header">
                  <span class="agenda-block-time">🍽️ ${colWh.lunchStart} - ${colWh.lunchEnd}</span>
                  <span style="font-size:0.72rem;font-weight:600;opacity:0.85;">Pausa de Almoço</span>
                </div>
              </div>
            `;
          }
        }

        // Custom day blocks
        colBlocks.forEach(b => {
          if (isBlkFullDay(b)) return;
          const isExtra = String(b.reason || '').startsWith('[EXTRA]');
          const cleanReason = String(b.reason || '').replace(/^\[(EXTRA|SLOT_OFF)\]\s*/, '') || (isExtra ? 'Horário Extra Liberado' : 'Horário Bloqueado');

          const [bh1, bm1] = (b.startTime || '12:00').split(':').map(Number);
          const bStart = bh1 * 60 + (bm1 || 0);
          const bEnd = this.parseEndTimeMins(b.endTime || '13:00', bStart);

          const topPx = Math.max(0, ((bStart - minHour * 60) / 60) * HOUR_HEIGHT);
          const heightPx = Math.max(34, ((bEnd - bStart) / 60) * HOUR_HEIGHT);

          if (isExtra) {
            blocksHtml += `
              <div class="agenda-block agenda-block-extra" style="top:${topPx}px;height:${heightPx}px;">
                <div class="agenda-block-header">
                  <span class="agenda-block-time">⏰ ${b.startTime} - ${b.endTime}</span>
                  <span class="badge" style="background:#CCFBF1;color:#0F766E;font-size:0.68rem;padding:2px 6px;">Extra</span>
                </div>
                <div class="agenda-block-client">${cleanReason}</div>
                <div class="agenda-block-footer">
                  <span style="font-size:0.70rem;color:#0F766E;">Disponível</span>
                  <button type="button" class="btn btn-outline btn-sm" style="padding:2px 6px;font-size:0.68rem;background:#FFFFFF;" onclick="event.stopPropagation();AppStore.removeBlock('${b.id}')">Excluir</button>
                </div>
              </div>
            `;
          } else {
            blocksHtml += `
              <div class="agenda-block agenda-block-lock" style="top:${topPx}px;height:${heightPx}px;">
                <div class="agenda-block-header">
                  <span class="agenda-block-time">🔒 ${b.startTime} - ${b.endTime}</span>
                  <span class="badge" style="background:#FEE2E2;color:#991B1B;font-size:0.68rem;padding:2px 6px;">Bloqueado</span>
                </div>
                <div class="agenda-block-client">${cleanReason}</div>
                <div class="agenda-block-footer">
                  <span style="font-size:0.70rem;color:#991B1B;">Fechado</span>
                  <button type="button" class="btn btn-outline btn-sm" style="padding:2px 6px;font-size:0.68rem;background:#FFFFFF;" onclick="event.stopPropagation();AppStore.removeBlock('${b.id}')">Desbloquear</button>
                </div>
              </div>
            `;
          }
        });

        // 3. Appointments blocks
        const aptsHtml = buildAptBlocksHtml(colApts, isMultiColumn);

        return `
          <div class="agenda-grid-lines">
            ${gridLinesHtml}
          </div>
          <div class="agenda-free-slots-layer">
            ${freeSlotsHtml}
          </div>
          <div class="agenda-blocks-layer">
            ${blocksHtml}
            ${aptsHtml}
          </div>
          ${nowLineHtml}
        `;
      };

      // Top Full Day Alert Banner
      let bannerHtml = '';
      if (fullDayBlock) {
        bannerHtml = `
          <div style="background:#FEE2E2;border:1px solid #FECACA;border-radius:10px;padding:12px 16px;color:#991B1B;font-size:0.84rem;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:1.2rem;">🔒</span>
              <div>
                <strong>Dia Fechado para Agendamentos Online</strong>
                <p style="margin:2px 0 0 0;font-size:0.74rem;">Nenhum horário novo está sendo aceito pelo site nesta data.</p>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" style="background:#DC2626;border-color:#DC2626;" onclick="AdminController.toggleFullDayBlock()">
              🔓 Reabrir Dia Inteiro
            </button>
          </div>
        `;
      } else if (!studioDayIsActive) {
        bannerHtml = `
          <div style="background:#FEF3C7;border:1px solid #FDE68A;border-radius:10px;padding:10px 14px;color:#92400E;font-size:0.82rem;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div>
              <strong>Horário de Folga:</strong> Este dia da semana está marcado como fechado no expediente geral das Configurações.
            </div>
            <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.openExtraSlotModal()">
              + Incluir Horário Extra
            </button>
          </div>
        `;
      }

      // Agendamentos de profissional desativada/removida não têm coluna: avisa para nunca ficarem invisíveis
      const orphanApts = allDayApts.filter(a => !activeStaff.some(st => st.id === a.staffId));
      if (orphanApts.length > 0 && isTeamMode) {
        bannerHtml += `
          <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:10px 14px;color:#991B1B;font-size:0.82rem;margin-bottom:14px;">
            <strong>⚠️ ${orphanApts.length} agendamento(s) sem profissional ativa nesta data</strong> (profissional desativada ou removida). Clique para abrir e remarcar:
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
              ${orphanApts.map(a => `<button type="button" class="btn btn-outline btn-sm" style="font-size:0.74rem;" onclick="AdminController.openAppointmentDetails('${a.id}')">${a.time} • ${this.escapeHtml(a.clientName)} (${this.escapeHtml(a.staffName || 'sem profissional')})</button>`).join('')}
            </div>
          </div>`;
      }

      // BRANCH 1: Team Mode - Parallel Columns by Professional
      if (isMultiColumn) {
        let columnsHtml = '';
        activeStaff.forEach((st, idx) => {
          const pal = staffPalettes[idx % staffPalettes.length];
          const stWh = (st.customHoursEnabled && st.workingHours?.[dow]) ? st.workingHours[dow] : studioWh;
          const stApts = allDayApts.filter(a => {
            if (a.staffId) return a.staffId === st.id;
            const srv = window.AppStore.getServices(false).find(s => s.id === a.serviceId);
            if (srv && Array.isArray(srv.assignedStaffIds) && srv.assignedStaffIds.length > 0) {
              return srv.assignedStaffIds.includes(st.id);
            }
            return st.id === activeStaff[0]?.id;
          });
          const stBlocks = dayBlocks.filter(b => !b.staffId || b.staffId === st.id);
          const shortName = st.name.split(' ')[0] || st.name;
          const initial = st.name ? st.name.charAt(0).toUpperCase() : 'P';

          const columnBody = buildColumnBodyHtml(stWh, stApts, stBlocks, st.id, shortName);

          columnsHtml += `
            <div class="agenda-staff-column" id="agenda-col-staff-${st.id}">
              <div class="agenda-staff-column-header">
                <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                  <div class="agenda-staff-avatar" style="background:${pal.bg};color:${pal.text};border:1.5px solid ${pal.border};">
                    ${initial}
                  </div>
                  <div class="agenda-staff-info">
                    <div class="agenda-staff-name" title="${st.name}">${st.name}</div>
                    <div class="agenda-staff-role" title="${st.role}">${st.role || 'Profissional'}</div>
                  </div>
                </div>
                <span class="agenda-staff-badge ${stApts.length > 0 ? 'has-appointments' : ''}">
                  ${stApts.length} ${stApts.length === 1 ? 'atendimento' : 'atendimentos'}
                </span>
              </div>
              <div class="agenda-staff-column-body" style="height:${totalGridHeight}px;">
                ${columnBody}
              </div>
            </div>
          `;
        });

        container.innerHTML = `
          ${bannerHtml}
          <div class="agenda-day-timeline-layout" style="min-height:${totalGridHeight + 58}px;">
            <div class="agenda-time-axis">
              ${timeAxisHtml}
            </div>
            <div class="agenda-columns-container is-team-view">
              ${columnsHtml}
            </div>
          </div>
        `;
        return;
      }

      // BRANCH 2: Solo Mode or Filtered to a Specific Professional
      const singleStaff = (selectedStaffId !== 'all') ? activeStaff.find(s => s.id === selectedStaffId) : activeStaff[0];
      const singleWh = (singleStaff && singleStaff.customHoursEnabled && singleStaff.workingHours?.[dow]) ? singleStaff.workingHours[dow] : studioWh;
      const singleApts = (selectedStaffId !== 'all')
        ? allDayApts.filter(a => {
            if (a.staffId) return a.staffId === selectedStaffId;
            const srv = window.AppStore.getServices(false).find(s => s.id === a.serviceId);
            if (srv && Array.isArray(srv.assignedStaffIds) && srv.assignedStaffIds.length > 0) {
              return srv.assignedStaffIds.includes(selectedStaffId);
            }
            return selectedStaffId === activeStaff[0]?.id;
          })
        : allDayApts;
      const singleBlocks = (selectedStaffId !== 'all') ? dayBlocks.filter(b => !b.staffId || b.staffId === selectedStaffId) : dayBlocks;

      const singleColumnBody = buildColumnBodyHtml(singleWh, singleApts, singleBlocks, selectedStaffId !== 'all' ? selectedStaffId : (singleStaff?.id || ''), singleStaff ? singleStaff.name.split(' ')[0] : '');

      let soloHeaderHtml = '';
      if (selectedStaffId !== 'all' && singleStaff) {
        soloHeaderHtml = `
          <div class="agenda-solo-column-header">
            <div style="display:flex;align-items:center;gap:10px;">
              <div class="agenda-staff-avatar" style="background:#ECFDF5;color:#065F46;border:1.5px solid #A7F3D0;">
                ${singleStaff.name.charAt(0).toUpperCase()}
              </div>
              <div>
                <div style="font-weight:700;font-size:0.88rem;color:var(--text-main);">${singleStaff.name}</div>
                <div style="font-size:0.72rem;color:var(--text-muted);">Visualizando agenda individual desta profissional</div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="agenda-staff-badge ${singleApts.length > 0 ? 'has-appointments' : ''}">
                ${singleApts.length} agendamento(s)
              </span>
              ${isTeamMode ? `<button type="button" class="btn btn-outline btn-sm" style="font-size:0.72rem;padding:3px 10px;" onclick="AdminController.filterAgendaByStaff('all')">✕ Ver toda a equipe</button>` : ''}
            </div>
          </div>
        `;
      } else {
        soloHeaderHtml = `
          <div class="agenda-solo-column-header">
            <div style="display:flex;align-items:center;gap:10px;">
              <div class="agenda-staff-avatar" style="background:#ECFDF5;color:#065F46;border:1.5px solid #A7F3D0;">
                ${settings.studioName ? settings.studioName.charAt(0).toUpperCase() : 'G'}
              </div>
              <div>
                <div style="font-weight:700;font-size:0.88rem;color:var(--text-main);">${settings.studioName || (window.__TENANT__?.name || 'Meu Studio')}</div>
                <div style="font-size:0.72rem;color:var(--text-muted);">Visão Geral do Estúdio</div>
              </div>
            </div>
            <span class="agenda-staff-badge ${singleApts.length > 0 ? 'has-appointments' : ''}">
              ${singleApts.length} agendamento(s) hoje
            </span>
          </div>
        `;
      }

      container.innerHTML = `
        ${bannerHtml}
        <div class="agenda-day-timeline-layout" style="min-height:${totalGridHeight + 58}px;">
          <div class="agenda-time-axis">
            ${timeAxisHtml}
          </div>
          <div class="agenda-columns-container">
            <div class="agenda-solo-column">
              ${soloHeaderHtml}
              <div class="agenda-staff-column-body" style="height:${totalGridHeight}px;">
                ${singleColumnBody}
              </div>
            </div>
          </div>
        </div>
      `;
    }

    renderWeekGrid() {
      const container = document.getElementById('agenda-week-grid-container');
      if (!container) return;

      const selDate = new Date(this.selectedDate + "T12:00:00");
      const dayOfWeek = selDate.getDay();
      const diffToMonday = (dayOfWeek === 0 ? -6 : 1) - dayOfWeek;
      const monday = new Date(selDate);
      monday.setDate(selDate.getDate() + diffToMonday);

      const appointments = window.AppStore.getAppointments().filter(a => a.status !== 'cancelled' && a.status !== 'rejected');
      const dowShort = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

      let columnsHtml = '';
      const todayStr = this.getTodayDateString();

      for (let i = 0; i < 7; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const dayNum = String(d.getDate()).padStart(2, '0');
        const dateStr = `${y}-${m}-${dayNum}`;

        let dayApts = appointments.filter(a => a.date === dateStr);
        if (this.agendaStaffFilter && this.agendaStaffFilter !== 'all') {
          dayApts = dayApts.filter(a => a.staffId === this.agendaStaffFilter);
        }
        dayApts.sort((a, b) => (a.time || '').localeCompare(b.time || ''));

        const isSelected = dateStr === this.selectedDate;
        const isToday = dateStr === todayStr;

        let aptsCardsHtml = '';
        if (dayApts.length === 0) {
          aptsCardsHtml = `
            <div style="padding:24px 8px;text-align:center;font-size:0.75rem;color:var(--text-muted);border:1px dashed #E2E8F0;border-radius:8px;margin-top:8px;">
              Sem atendimentos
            </div>
          `;
        } else {
          aptsCardsHtml = dayApts.map(a => {
            let dotColor = '#10B981';
            if (a.status === 'completed') dotColor = '#64748B';
            else if (a.status === 'pending_pix' || a.status === 'pending_approval') dotColor = '#F59E0B';

            return `
              <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-left:3px solid ${dotColor};border-radius:6px;padding:6px 8px;margin-bottom:6px;cursor:pointer;transition:transform 0.15s ease;"
                   onclick="AdminController.openAppointmentDetails('${a.id}')"
                   title="${a.clientName} - ${a.serviceName} às ${a.time}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                  <strong style="font-size:0.74rem;color:var(--text-main);">${a.time}h</strong>
                  <span style="font-size:0.68rem;color:var(--text-muted);">${a.duration || 60}m</span>
                </div>
                <div style="font-size:0.78rem;font-weight:600;color:var(--text-main);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  ${a.clientName}
                </div>
                <div style="font-size:0.68rem;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  ${a.serviceName}
                </div>
              </div>
            `;
          }).join('');
        }

        columnsHtml += `
          <div style="flex:1;min-width:140px;background:#F8FAFC;border:1px solid ${isSelected ? 'var(--gold-dark, #8C6A2D)' : '#E2E8F0'};border-radius:10px;padding:10px;display:flex;flex-direction:column;">
            <div style="padding-bottom:8px;border-bottom:1px solid #E2E8F0;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;">
              <div>
                <div style="font-size:0.74rem;font-weight:700;color:${isSelected ? 'var(--gold-dark, #8C6A2D)' : 'var(--text-main)'};text-transform:uppercase;">
                  ${dowShort[i]}
                </div>
                <div style="font-size:1.05rem;font-weight:800;color:var(--text-main);${isToday ? 'background:#1B362A;color:#FFF;padding:1px 6px;border-radius:4px;display:inline-block;' : ''}">
                  ${d.getDate()}
                </div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" style="padding:2px 6px;font-size:0.68rem;" onclick="AdminController.selectDateAndSwitchToDay('${dateStr}')">
                Ver Dia
              </button>
            </div>
            <div style="font-size:0.7rem;color:var(--text-muted);margin-bottom:6px;font-weight:600;">
              ${dayApts.length} atendimento${dayApts.length === 1 ? '' : 's'}
            </div>
            <div style="flex:1;overflow-y:auto;max-height:550px;">
              ${aptsCardsHtml}
            </div>
          </div>
        `;
      }

      container.innerHTML = `
        <div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:10px;">
          ${columnsHtml}
        </div>
      `;
    }

    renderListGrid() {
      const container = document.getElementById('agenda-list-grid-container');
      if (!container) return;

      let apts = window.AppStore.getAppointments();

      // Search filter
      const query = (this.agendaListSearchQuery || '').trim().toLowerCase();
      if (query) {
        apts = apts.filter(a => {
          const name = (a.clientName || '').toLowerCase();
          const phone = (a.clientPhone || '').toLowerCase();
          const service = (a.serviceName || '').toLowerCase();
          const id = String(a.id || '').toLowerCase();
          return name.includes(query) || phone.includes(query) || service.includes(query) || id.includes(query);
        });
      }

      // Staff filter
      if (this.agendaStaffFilter && this.agendaStaffFilter !== 'all') {
        apts = apts.filter(a => a.staffId === this.agendaStaffFilter);
      }

      // Status filter
      const stFilter = this.agendaListStatusFilter || 'all';
      if (stFilter !== 'all') {
        apts = apts.filter(a => a.status === stFilter);
      }

      // Sort by date desc, time desc
      apts.sort((a, b) => `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`));

      let rowsHtml = '';
      if (apts.length === 0) {
        rowsHtml = `
          <tr>
            <td colspan="9" style="text-align:center;padding:32px 16px;color:var(--text-muted);">
              Nenhum agendamento encontrado com os filtros aplicados.
            </td>
          </tr>
        `;
      } else {
        rowsHtml = apts.map(a => {
          const isPending = a.status === 'pending_pix';
          const isPendingApproval = a.status === 'pending_approval';
          const isCompleted = a.status === 'completed';
          const isCancelled = a.status === 'cancelled';
          const isRejected = a.status === 'rejected';

          let statusBadge = '<span class="badge badge-status-confirmed">Confirmado</span>';
          if (isCompleted) statusBadge = '<span class="badge badge-status-completed">Concluído</span>';
          else if (isPendingApproval) {
            const hasPaidPix = a.pixStatus === 'paid' && Number(a.pixDepositAmount || 0) > 0;
            statusBadge = hasPaidPix
              ? '<span class="badge badge-status-pending">⏳ Em Análise • ✓ PIX</span>'
              : '<span class="badge badge-status-pending">⏳ Em Análise</span>';
          }
          else if (isPending) statusBadge = '<span class="badge badge-status-pending">Aguardando Sinal</span>';
          else if (isRejected) statusBadge = '<span class="badge badge-status-cancelled">Não Aceito</span>';
          else if (isCancelled) statusBadge = '<span class="badge badge-status-cancelled">Cancelado</span>';

          const cleanPhone = (a.clientPhone || '').replace(/\D/g, '');
          const fullPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
          const waLink = `https://api.whatsapp.com/send?phone=${fullPhone}`;

          return `
            <tr style="border-bottom:1px solid #F1F5F9;transition:background 0.15s ease;">
              <td style="padding:10px 12px;font-weight:600;white-space:nowrap;">
                ${a.date ? a.date.split('-').reverse().join('/') : '-'}
              </td>
              <td style="padding:10px 12px;font-weight:700;color:var(--color-brand);white-space:nowrap;">
                ${a.time || '--:--'}h
              </td>
              <td style="padding:10px 12px;font-weight:700;color:var(--text-main);">
                ${a.clientName || 'Cliente'}
              </td>
              <td style="padding:10px 12px;white-space:nowrap;">
                <a href="${waLink}" target="_blank" style="display:inline-flex;align-items:center;gap:4px;color:#15803D;font-weight:600;text-decoration:none;font-size:0.8rem;">
                  <span>💬</span> ${a.clientPhone || '-'}
                </a>
              </td>
              <td style="padding:10px 12px;color:var(--text-main);">
                ${a.serviceName || 'Procedimento'}
              </td>
              <td style="padding:10px 12px;color:var(--text-muted);font-size:0.8rem;">
                ${a.staffName || 'Profissional'}
              </td>
              <td style="padding:10px 12px;font-weight:700;color:var(--text-main);white-space:nowrap;">
                R$ ${(a.totalPrice || 0).toFixed(2).replace('.', ',')}
              </td>
              <td style="padding:10px 12px;white-space:nowrap;">
                ${statusBadge}
              </td>
              <td style="padding:10px 12px;text-align:right;white-space:nowrap;">
                <button type="button" class="btn btn-outline btn-sm" style="padding:4px 8px;font-size:0.74rem;" onclick="AdminController.openAppointmentDetails('${a.id}')">
                  Gerenciar
                </button>
              </td>
            </tr>
          `;
        }).join('');
      }

      container.innerHTML = `
        <div style="background:#FFFFFF;border:1px solid var(--border-soft);border-radius:12px;padding:16px;box-shadow:0 1px 3px rgba(0,0,0,0.02);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px;">
            <div style="display:flex;gap:10px;flex-wrap:wrap;flex:1;">
              <input type="text" id="agenda-list-search" class="form-input" style="max-width:320px;font-size:0.82rem;" placeholder="🔍 Buscar por cliente, serviço ou telefone..." value="${this.agendaListSearchQuery || ''}">
              <select id="agenda-list-status" class="form-input form-input-sm" style="width:auto;">
                <option value="all" ${stFilter === 'all' ? 'selected' : ''}>Todos os status</option>
                <option value="pending_approval" ${stFilter === 'pending_approval' ? 'selected' : ''}>Em Análise</option>
                <option value="confirmed" ${stFilter === 'confirmed' ? 'selected' : ''}>Confirmados</option>
                <option value="pending_pix" ${stFilter === 'pending_pix' ? 'selected' : ''}>Aguardando Sinal</option>
                <option value="completed" ${stFilter === 'completed' ? 'selected' : ''}>Concluídos</option>
                <option value="rejected" ${stFilter === 'rejected' ? 'selected' : ''}>Não Aceitos</option>
                <option value="cancelled" ${stFilter === 'cancelled' ? 'selected' : ''}>Cancelados</option>
              </select>
            </div>
            <div style="display:flex;align-items:center;gap:10px;">
              <span style="font-size:0.8rem;color:var(--text-muted);font-weight:600;">${apts.length} registro${apts.length === 1 ? '' : 's'}</span>
              <button type="button" class="btn btn-outline btn-sm" id="btn-export-agenda-csv" style="display:inline-flex;align-items:center;gap:6px;font-weight:600;">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                Exportar CSV
              </button>
            </div>
          </div>

          <div style="overflow-x:auto;">
            <table style="width:100%;border-collapse:collapse;font-size:0.84rem;text-align:left;">
              <thead>
                <tr style="border-bottom:2px solid #E2E8F0;background:#F8FAFC;color:var(--text-muted);font-size:0.76rem;text-transform:uppercase;letter-spacing:0.5px;">
                  <th style="padding:10px 12px;">Data</th>
                  <th style="padding:10px 12px;">Hora</th>
                  <th style="padding:10px 12px;">Cliente</th>
                  <th style="padding:10px 12px;">WhatsApp</th>
                  <th style="padding:10px 12px;">Procedimento</th>
                  <th style="padding:10px 12px;">Profissional</th>
                  <th style="padding:10px 12px;">Valor</th>
                  <th style="padding:10px 12px;">Status</th>
                  <th style="padding:10px 12px;text-align:right;">Ações</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </div>
        </div>
      `;

      // Attach search and filter listeners
      document.getElementById('agenda-list-search')?.addEventListener('input', (e) => {
        this.agendaListSearchQuery = e.target.value;
        this.renderListGrid();
      });
      document.getElementById('agenda-list-status')?.addEventListener('change', (e) => {
        this.agendaListStatusFilter = e.target.value;
        this.renderListGrid();
      });
      document.getElementById('btn-export-agenda-csv')?.addEventListener('click', () => {
        this.exportAgendaCSV();
      });
    }

    exportAgendaCSV() {
      let appointments = window.AppStore.getAppointments();
      if (this.agendaStaffFilter && this.agendaStaffFilter !== 'all') {
        appointments = appointments.filter(a => a.staffId === this.agendaStaffFilter);
      }
      if (this.agendaListStatusFilter && this.agendaListStatusFilter !== 'all') {
        appointments = appointments.filter(a => a.status === this.agendaListStatusFilter);
      }

      const headers = ['Data', 'Horario', 'Cliente', 'WhatsApp', 'Procedimento', 'Profissional', 'Duracao_Min', 'Valor_Total', 'Sinal_Pix', 'Status_Pagamento', 'Status_Geral', 'Observacoes'];
      const rows = appointments.map(a => [
        `"${a.date || ''}"`,
        `"${a.time || ''}"`,
        `"${(a.clientName || '').replace(/"/g, '""')}"`,
        `"${(a.clientPhone || '').replace(/"/g, '""')}"`,
        `"${(a.serviceName || '').replace(/"/g, '""')}"`,
        `"${(a.staffName || '').replace(/"/g, '""')}"`,
        `"${a.duration || 60}"`,
        `"R$ ${(a.totalPrice || 0).toFixed(2).replace('.', ',')}"`,
        `"R$ ${(a.pixDepositAmount || 0).toFixed(2).replace('.', ',')}"`,
        `"${a.pixStatus || 'pending'}"`,
        `"${a.status || ''}"`,
        `"${(a.notes || '').replace(/"/g, '""')}"`
      ]);

      const csvContent = '\uFEFF' + [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `agenda-${window.__TENANT__?.slug || "studio"}-${this.selectedDate}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.AppRouter?.showToast?.('Relatório CSV exportado com sucesso!');
    }

    renderAgendaWeeksBar() {
      const pillsContainer = document.getElementById('agenda-weeks-pills');
      if (!pillsContainer) return;

      const today = new Date();
      today.setHours(12, 0, 0, 0);
      const todayDow = today.getDay();
      const diffToTodayMon = (todayDow === 0 ? -6 : 1) - todayDow;
      const baseMonday = new Date(today);
      baseMonday.setDate(today.getDate() + diffToTodayMon);

      const selDate = new Date(this.selectedDate + "T12:00:00");
      const selDow = selDate.getDay();
      const diffToSelMon = (selDow === 0 ? -6 : 1) - selDow;
      const selMonday = new Date(selDate);
      selMonday.setDate(selDate.getDate() + diffToSelMon);

      const weekTitles = ['Semana Atual', 'Próx. Semana', 'Semana 3', 'Semana 4'];
      const pad = n => String(n).padStart(2, '0');

      let html = '';
      for (let w = 0; w < 4; w++) {
        const wStart = new Date(baseMonday);
        wStart.setDate(baseMonday.getDate() + w * 7);
        const wEnd = new Date(wStart);
        wEnd.setDate(wStart.getDate() + 6);

        const isWeekActive = selMonday.getFullYear() === wStart.getFullYear() &&
                             selMonday.getMonth() === wStart.getMonth() &&
                             selMonday.getDate() === wStart.getDate();

        const startDay = wStart.getDate();
        const endDay = wEnd.getDate();
        const startMonth = wStart.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
        const endMonth = wEnd.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');

        const rangeStr = startMonth === endMonth
          ? `${startDay} a ${endDay} ${startMonth}`
          : `${startDay} ${startMonth} a ${endDay} ${endMonth}`;

        // When clicking a week pill, jump to the same day-of-week in that week, or Monday
        const targetD = new Date(wStart);
        const targetDowOffset = (selDow === 0 ? 6 : selDow - 1);
        targetD.setDate(wStart.getDate() + targetDowOffset);
        const targetDate = `${targetD.getFullYear()}-${pad(targetD.getMonth() + 1)}-${pad(targetD.getDate())}`;

        html += `
          <button type="button" class="agenda-week-pill-btn ${isWeekActive ? 'active' : ''}" data-target-date="${targetDate}" title="Ver semana de ${rangeStr}">
            <span class="pill-title">${weekTitles[w]}</span>
            <span class="pill-sub">${rangeStr}</span>
          </button>
        `;
      }

      pillsContainer.innerHTML = html;

      pillsContainer.querySelectorAll('.agenda-week-pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.selectedDate = btn.dataset.targetDate;
          this.renderAgenda();
        });
      });
    }

    renderWeekStrip() {
      const stripEl = document.getElementById('agenda-week-strip');
      if (!stripEl) return;

      const selDate = new Date(this.selectedDate + "T12:00:00");
      const dayOfWeek = selDate.getDay();
      const diffToMonday = (dayOfWeek === 0 ? -6 : 1) - dayOfWeek;
      const monday = new Date(selDate);
      monday.setDate(selDate.getDate() + diffToMonday);

      const appointments = window.AppStore.getAppointments();
      const dowNames = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

      let html = '';
      for (let i = 0; i < 7; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const dayNum = String(d.getDate()).padStart(2, '0');
        const dateStr = `${y}-${m}-${dayNum}`;

        const isActive = dateStr === this.selectedDate;
        const hasApts = appointments.some(a => a.date === dateStr && a.status !== 'cancelled' && a.status !== 'rejected');

        html += `
          <button type="button" class="week-strip-day ${isActive ? 'active' : ''} ${hasApts ? 'has-apts' : ''}" data-date="${dateStr}">
            <span class="week-strip-dow">${dowNames[i]}</span>
            <span class="week-strip-num">${d.getDate()}</span>
            <span class="week-strip-dot">${hasApts ? `<span class="week-strip-count">${appointments.filter(a => a.date === dateStr && a.status !== 'cancelled' && a.status !== 'rejected').length}</span>` : ''}</span>
          </button>
        `;
      }

      stripEl.innerHTML = html;

      stripEl.querySelectorAll('.week-strip-day').forEach(btn => {
        btn.addEventListener('click', () => {
          this.selectedDate = btn.dataset.date;
          this.renderAgenda();
        });
      });
    }

    renderAgendaDaySummary() {
      const summaryEl = document.getElementById('agenda-day-summary');
      if (!summaryEl) return;

      const appointments = window.AppStore.getAppointments().filter(a => a.date === this.selectedDate && a.status !== 'cancelled' && a.status !== 'rejected');
      const confirmed = appointments.filter(a => a.status === 'confirmed');
      const pendingApproval = appointments.filter(a => a.status === 'pending_approval');
      const pendingPix = appointments.filter(a => a.status === 'pending_pix');
      const completed = appointments.filter(a => a.status === 'completed');
      const totalRev = appointments.reduce((sum, a) => sum + (Number(a.totalPrice) || 0), 0);

      summaryEl.innerHTML = `
        <span class="agenda-kpi-chip">
          <strong>${appointments.length}</strong> atendimento${appointments.length === 1 ? '' : 's'}
        </span>
        ${pendingApproval.length > 0 ? `<span class="agenda-kpi-chip" style="background:#FFFBEB;color:#92400E;border-color:#FDE68A;">⏳ ${pendingApproval.length} em análise</span>` : ''}
        ${confirmed.length > 0 ? `<span class="agenda-kpi-chip" style="background:#F0FDF4;color:#166534;border-color:#BBF7D0;">✓ ${confirmed.length} confirmado${confirmed.length === 1 ? '' : 's'}</span>` : ''}
        ${pendingPix.length > 0 ? `<span class="agenda-kpi-chip" style="background:#FFFBEB;color:#92400E;border-color:#FDE68A;">⏳ ${pendingPix.length} aguardando sinal</span>` : ''}
        ${completed.length > 0 ? `<span class="agenda-kpi-chip" style="background:#F1F5F9;color:#334155;border-color:#CBD5E1;">🏁 ${completed.length} concluído${completed.length === 1 ? '' : 's'}</span>` : ''}
        <span class="agenda-kpi-chip highlight">
          Previsão: R$ ${totalRev.toFixed(2).replace('.', ',')}
        </span>
      `;
    }


setupPhoneMask(inputId) {
      const el = document.getElementById(inputId);
      if (!el || el._hasPhoneMask) return;
      el._hasPhoneMask = true;
      el.addEventListener('input', (e) => {
        let val = e.target.value.replace(/\D/g, '');
        if (val.length > 11) val = val.substring(0, 11);
        if (val.length > 10) {
          e.target.value = `(${val.substring(0, 2)}) ${val.substring(2, 7)}-${val.substring(7)}`;
        } else if (val.length > 6) {
          e.target.value = `(${val.substring(0, 2)}) ${val.substring(2, 6)}-${val.substring(6)}`;
        } else if (val.length > 2) {
          e.target.value = `(${val.substring(0, 2)}) ${val.substring(2)}`;
        } else {
          e.target.value = val;
        }
      });
    }

    setupClientAutocomplete(inputId, dropdownId, phoneInputId, badgeContainerId = null) {
      const input = document.getElementById(inputId);
      const dropdown = document.getElementById(dropdownId);
      const phoneInput = document.getElementById(phoneInputId);
      if (!input || !dropdown || input._hasAutocomplete) return;
      input._hasAutocomplete = true;

      let selectedIndex = -1;
      let currentMatches = [];

      const closeDropdown = () => {
        dropdown.style.display = 'none';
        dropdown.innerHTML = '';
        selectedIndex = -1;
        currentMatches = [];
      };

      const norm = (str) => String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

      const formatPhone = (val) => {
        const d = String(val || '').replace(/\D/g, '');
        const clean = (d.startsWith('55') && d.length > 11) ? d.slice(2) : d;
        if (clean.length === 11) {
          return `(${clean.slice(0, 2)}) ${clean.slice(2, 7)}-${clean.slice(7)}`;
        } else if (clean.length === 10) {
          return `(${clean.slice(0, 2)}) ${clean.slice(2, 6)}-${clean.slice(6)}`;
        }
        return val || '';
      };

      const selectClient = (client) => {
        if (!client) return;
        input.value = client.primaryName;
        if (phoneInput) {
          phoneInput.value = formatPhone(client.rawPhone || client.cleanPhone);
          phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
        }

        if (badgeContainerId) {
          const badgeEl = document.getElementById(badgeContainerId);
          if (badgeEl) {
            if (client.hasActivePackage) {
              const activePkgs = (client.packages || []).filter(p => (Number(p.remainingSessions) || 0) > 0);
              const pkgSummary = activePkgs.map(p => `${p.packageName} (${p.remainingSessions} sessões restantes)`).join(', ');
              badgeEl.innerHTML = `
                <div style="background:#FAF5FF;border:1px solid #DDD6FE;border-radius:8px;padding:6px 10px;font-size:0.74rem;color:#6D28D9;display:flex;align-items:center;gap:6px;">
                  <span>🎟️</span>
                  <div><strong>Cliente VIP possui pacote:</strong> ${this.escapeHtml(pkgSummary)}</div>
                </div>
              `;
              badgeEl.style.display = 'block';
            } else {
              badgeEl.style.display = 'none';
              badgeEl.innerHTML = '';
            }
          }
        }

        closeDropdown();
      };

      const renderMatches = () => {
        if (currentMatches.length === 0) {
          closeDropdown();
          return;
        }

        dropdown.innerHTML = currentMatches.map((c, idx) => {
          const initials = (c.primaryName || 'C').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
          const phoneFmt = formatPhone(c.rawPhone || c.cleanPhone);
          const pkgBadge = c.hasActivePackage ? `<span class="badge" style="background:#EDE9FE;color:#6D28D9;font-size:0.68rem;padding:2px 6px;">🎟️ Pacote Ativo</span>` : '';
          const visitsBadge = c.completedVisits > 0 ? `<span class="badge" style="background:#F1F5F9;color:#475569;font-size:0.68rem;padding:2px 6px;">⭐ ${c.completedVisits} visita${c.completedVisits > 1 ? 's' : ''}</span>` : '';
          const isSelected = idx === selectedIndex;

          return `
            <div class="client-suggestion-item ${isSelected ? 'active' : ''}" data-idx="${idx}" style="padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;border-bottom:1px solid #F1F5F9;background:${isSelected ? '#F8FAFC' : '#FFFFFF'};transition:background 0.15s ease;">
              <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                <div class="client-suggestion-avatar">
                  ${initials}
                </div>
                <div style="min-width:0;">
                  <strong class="client-suggestion-name">
                    ${this.escapeHtml(c.primaryName)}
                  </strong>
                  <span class="client-suggestion-phone">
                    💬 ${phoneFmt || 'Sem WhatsApp'}
                  </span>
                </div>
              </div>
              <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
                ${pkgBadge}
                ${visitsBadge}
              </div>
            </div>
          `;
        }).join('');

        dropdown.style.display = 'block';

        dropdown.querySelectorAll('.client-suggestion-item').forEach(item => {
          item.addEventListener('mouseenter', () => {
            dropdown.querySelectorAll('.client-suggestion-item').forEach(i => i.classList.remove('active'));
            item.classList.add('active');
            selectedIndex = parseInt(item.dataset.idx, 10);
          });
          item.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const idx = parseInt(item.dataset.idx, 10);
            selectClient(currentMatches[idx]);
          });
        });
      };

      input.addEventListener('input', () => {
        const val = input.value.trim();
        if (val.length < 2) {
          closeDropdown();
          if (badgeContainerId) {
            const badgeEl = document.getElementById(badgeContainerId);
            if (badgeEl) badgeEl.style.display = 'none';
          }
          return;
        }

        const allClients = this.getClientsCRMList() || [];
        const valNorm = norm(val);
        const searchTerms = valNorm.split(/\s+/).filter(Boolean);
        const digitsOnly = val.replace(/\D/g, '');

        currentMatches = allClients.filter(c => {
          const primaryNorm = norm(c.primaryName);
          const variantsNorm = (c.nameVariants || []).map(v => norm(v));
          const allNamesNorm = [primaryNorm, ...variantsNorm].join(' ');

          const namesMatch = searchTerms.every(term => allNamesNorm.includes(term));
          const phoneDigits = String(c.rawPhone || c.cleanPhone || '').replace(/\D/g, '');
          const phoneMatch = digitsOnly.length >= 2 && phoneDigits.includes(digitsOnly);

          return namesMatch || phoneMatch;
        }).slice(0, 5);

        selectedIndex = -1;
        renderMatches();
      });

      input.addEventListener('keydown', (e) => {
        if (dropdown.style.display === 'none' || currentMatches.length === 0) return;

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          selectedIndex = (selectedIndex + 1) % currentMatches.length;
          renderMatches();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          selectedIndex = (selectedIndex - 1 + currentMatches.length) % currentMatches.length;
          renderMatches();
        } else if (e.key === 'Enter') {
          if (selectedIndex >= 0 && selectedIndex < currentMatches.length) {
            e.preventDefault();
            selectClient(currentMatches[selectedIndex]);
          } else if (currentMatches.length === 1) {
            e.preventDefault();
            selectClient(currentMatches[0]);
          }
        } else if (e.key === 'Escape') {
          closeDropdown();
        }
      });

      input.addEventListener('blur', () => {
        setTimeout(closeDropdown, 200);
      });
    }

    getClientsCRMList() {
      const appointments = window.AppStore.getAppointments() || [];
      const packages = window.AppStore.getClientPackages() || [];
      const now = new Date();

      const clientsMap = new Map();

      appointments.forEach(apt => {
        const rawPhone = (apt.clientPhone || '').replace(/\D/g, '');
        const cleanPhone = (rawPhone.startsWith('55') && rawPhone.length > 11) ? rawPhone.slice(2) : rawPhone;
        const key = cleanPhone || (apt.clientName || 'desconhecido').toLowerCase().trim();

        if (!clientsMap.has(key)) {
          clientsMap.set(key, {
            id: key,
            cleanPhone: cleanPhone,
            rawPhone: apt.clientPhone || '',
            primaryName: apt.clientName || 'Cliente',
            namesSet: new Set(),
            appointments: [],
            packages: [],
            totalSpent: 0,
            completedVisits: 0,
            lastVisitDate: null,
            nextMaintenanceDate: null,
            hasNailsService: false,
            notes: []
          });
        }

        const client = clientsMap.get(key);
        if (apt.clientName) client.namesSet.add(apt.clientName.trim());
        if (!client.rawPhone && apt.clientPhone) client.rawPhone = apt.clientPhone;
        if (!client.cleanPhone && cleanPhone) client.cleanPhone = cleanPhone;
        client.appointments.push(apt);

        const isCompleted = apt.status === 'completed';
        const isPaid = apt.pixStatus === 'paid';

        if (isCompleted) {
          client.completedVisits++;
          client.totalSpent += Number(apt.totalPrice) || 0;
        } else if (isPaid) {
          client.totalSpent += Number(apt.pixDepositAmount) || 0;
        }

        if (apt.date && (isCompleted || apt.status === 'confirmed')) {
          if (!client.lastVisitDate || apt.date > client.lastVisitDate) {
            client.lastVisitDate = apt.date;
          }
        }

        const srvName = (apt.serviceName || '').toLowerCase();
        if (srvName.includes('unha') || srvName.includes('fibra') || srvName.includes('gel') || srvName.includes('alongamento')) {
          client.hasNailsService = true;
        }

        if (apt.notes && !client.notes.includes(apt.notes)) {
          client.notes.push(apt.notes);
        }
      });

      // Also correlate packages
      packages.forEach(pkg => {
        const rawPhone = (pkg.clientPhone || '').replace(/\D/g, '');
        const cleanPhone = rawPhone.startsWith('55') ? rawPhone.slice(2) : rawPhone;
        const key = cleanPhone || (pkg.clientName || 'desconhecido').toLowerCase().trim();

        if (clientsMap.has(key)) {
          clientsMap.get(key).packages.push(pkg);
        }
      });

      // Calculate maintenance status and tags
      const list = Array.from(clientsMap.values()).map(client => {
        const namesArr = Array.from(client.namesSet).filter(n => n && n.trim().toLowerCase() !== 'cliente');
        if (namesArr.length > 0) {
          client.primaryName = namesArr[0];
          client.nameVariants = namesArr;
        } else {
          client.nameVariants = [client.primaryName || 'Cliente'];
        }

        // Sort appointments desc
        client.appointments.sort((a, b) => `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`));

        // Days since last visit
        let daysSinceLastVisit = 999;
        if (client.lastVisitDate) {
          const [y, m, d] = client.lastVisitDate.split('-').map(Number);
          const dt = new Date(y, m - 1, d);
          daysSinceLastVisit = Math.floor((now.getTime() - dt.getTime()) / (1000 * 60 * 60 * 24));
        }
        client.daysSinceLastVisit = daysSinceLastVisit;

        // Maintenance due calculation baseado no procedimento específico
        const allServices = window.AppStore.getServices() || [];
        const lastApt = client.appointments.find(a => a.status === 'completed' || a.status === 'confirmed');
        let serviceInterval = 0;

        if (lastApt && lastApt.serviceId) {
          const srvObj = allServices.find(s => s.id === lastApt.serviceId);
          if (srvObj && Number(srvObj.maintenanceIntervalDays) > 0) {
            serviceInterval = Number(srvObj.maintenanceIntervalDays);
          }
        }
        if (!serviceInterval && client.hasNailsService) {
          serviceInterval = 20; // Padrão geral para procedimentos de unhas
        }

        client.maintenanceIntervalDays = serviceInterval;

        if (serviceInterval > 0 && client.lastVisitDate) {
          const [y, m, d] = client.lastVisitDate.split('-').map(Number);
          const dt = new Date(y, m - 1, d);
          dt.setDate(dt.getDate() + serviceInterval);
          const my = dt.getFullYear();
          const mm = String(dt.getMonth() + 1).padStart(2, '0');
          const md = String(dt.getDate()).padStart(2, '0');
          client.nextMaintenanceDate = `${my}-${mm}-${md}`;
          client.isMaintenanceDue = (daysSinceLastVisit >= serviceInterval);
          client.maintenanceOverdueDays = Math.max(0, daysSinceLastVisit - serviceInterval);
        } else {
          client.isMaintenanceDue = false;
          client.maintenanceOverdueDays = 0;
        }

        // Active package check
        client.hasActivePackage = client.packages.some(p => (Number(p.remainingSessions) || 0) > 0);

        return client;
      });

      return list;
    }

    renderClientsCRM() {
      const grid = document.getElementById('crm-clients-grid');
      if (!grid) return;

      const allClients = this.getClientsCRMList();

      // Counts
      const countAll = allClients.length;
      const countActive = allClients.filter(c => c.daysSinceLastVisit <= 30).length;
      const countMaintenance = allClients.filter(c => c.isMaintenanceDue).length;
      const countAway = allClients.filter(c => c.daysSinceLastVisit > 30 && c.daysSinceLastVisit < 999).length;
      const countPackage = allClients.filter(c => c.hasActivePackage).length;

      const setElText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };

      setElText('crm-count-all', countAll);
      setElText('crm-count-active', countActive);
      setElText('crm-count-maintenance', countMaintenance);
      setElText('crm-count-away', countAway);
      setElText('crm-count-package', countPackage);

      let filtered = allClients;

      // Filter by chip
      const filter = this.crmFilter || 'all';
      if (filter === 'active') {
        filtered = filtered.filter(c => c.daysSinceLastVisit <= 30);
      } else if (filter === 'maintenance') {
        filtered = filtered.filter(c => c.isMaintenanceDue);
      } else if (filter === 'away') {
        filtered = filtered.filter(c => c.daysSinceLastVisit > 30 && c.daysSinceLastVisit < 999);
      } else if (filter === 'package') {
        filtered = filtered.filter(c => c.hasActivePackage);
      }

      // Search query com normalização diacrítica e tolerância a formato de telefone
      const rawQ = (this.crmSearchQuery || '').trim();
      if (rawQ) {
        const norm = (str) => String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const qNorm = norm(rawQ);
        const qDigits = rawQ.replace(/\D/g, '');

        filtered = filtered.filter(c => {
          const primaryNorm = norm(c.primaryName);
          const variantsNorm = (c.nameVariants || []).map(v => norm(v));
          const nameMatch = primaryNorm.includes(qNorm) || variantsNorm.some(v => v.includes(qNorm));

          const cleanPhone = String(c.cleanPhone || '');
          const rawPhone = String(c.rawPhone || '');
          const phoneDigits = rawPhone.replace(/\D/g, '');
          const phoneMatch = (qDigits && (cleanPhone.includes(qDigits) || phoneDigits.includes(qDigits))) ||
                             rawPhone.toLowerCase().includes(rawQ.toLowerCase());

          return nameMatch || phoneMatch;
        });
      }

      // Sort by last visit desc
      filtered.sort((a, b) => (b.lastVisitDate || '').localeCompare(a.lastVisitDate || ''));

      if (filtered.length === 0) {
        grid.innerHTML = `
          <div style="grid-column:1/-1;text-align:center;padding:40px 16px;background:#FFF;border-radius:14px;border:1px solid #E2E8F0;color:var(--text-muted);">
            <div style="font-size:2rem;margin-bottom:8px;">👥</div>
            <strong style="font-size:0.95rem;color:var(--text-main);">Nenhuma cliente encontrada</strong>
            <p style="margin:4px 0 0 0;font-size:0.8rem;">Tente ajustar a busca ou o filtro selecionado.</p>
          </div>
        `;
        return;
      }

      grid.innerHTML = filtered.map(c => {
        const initials = (c.primaryName || 'C').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
        const fullPhone = c.cleanPhone ? (c.cleanPhone.startsWith('55') ? c.cleanPhone : `55${c.cleanPhone}`) : '';
        const waLink = fullPhone ? `https://api.whatsapp.com/send?phone=${fullPhone}` : '#';

        let badgeStatus = '';
        if (c.isMaintenanceDue) {
          badgeStatus = `<span class="badge" style="background:#FEF3C7;color:#92400E;font-size:0.68rem;padding:2px 6px;">⚡ Manutenção Vencida (${c.maintenanceOverdueDays > 0 ? `há ${c.maintenanceOverdueDays}d` : 'hoje'})</span>`;
        } else if (c.daysSinceLastVisit <= 30) {
          badgeStatus = '<span class="badge badge-status-completed" style="font-size:0.68rem;padding:2px 6px;">Ativa</span>';
        } else if (c.daysSinceLastVisit > 30 && c.daysSinceLastVisit < 999) {
          badgeStatus = '<span class="badge" style="background:#F1F5F9;color:#64748B;font-size:0.68rem;padding:2px 6px;">Ausente +30d</span>';
        }

        const pkgBadge = c.hasActivePackage ? '<span class="badge" style="background:#EDE9FE;color:#6D28D9;font-size:0.68rem;padding:2px 6px;">🎟️ Pacote Ativo</span>' : '';
        const hasVariants = c.nameVariants && c.nameVariants.length > 1;

        const lastVisitFmt = c.lastVisitDate ? c.lastVisitDate.split('-').reverse().join('/') : 'Nunca';

        return `
          <div class="crm-client-card" onclick="event.stopPropagation(); AdminController.openClientDetailsModal('${c.id}')" style="cursor:pointer;" title="Clique para abrir a ficha completa e histórico de ${c.primaryName}">
            <div class="crm-card-header">
              <div class="crm-avatar">${initials}</div>
              <div class="crm-client-title-wrap">
                <div class="crm-client-name" title="${c.primaryName}">
                  <span>${c.primaryName}</span>
                  ${hasVariants ? '<span title="Nomes variantes detectados (mesmo WhatsApp)" style="font-size:0.7rem;cursor:help;">✨</span>' : ''}
                </div>
                ${fullPhone ? `
                  <a href="${waLink}" target="_blank" class="crm-client-phone-link" onclick="event.stopPropagation();" title="Abrir conversa no WhatsApp">
                    <span>💬</span> ${c.rawPhone || c.cleanPhone}
                  </a>
                ` : '<span style="font-size:0.75rem;color:var(--text-muted);">Sem WhatsApp</span>'}
              </div>
            </div>

            <div class="crm-client-metrics-row">
              <div class="crm-metric-cell">
                <span class="crm-metric-label">Visitas</span>
                <span class="crm-metric-value">${c.completedVisits}</span>
              </div>
              <div class="crm-metric-cell">
                <span class="crm-metric-label">Total Gasto</span>
                <span class="crm-metric-value" style="color:var(--color-brand,#1B362A);">R$ ${c.totalSpent.toFixed(2).replace('.', ',')}</span>
              </div>
              <div class="crm-metric-cell">
                <span class="crm-metric-label">Última Visita</span>
                <span class="crm-metric-value" style="font-size:0.8rem;">${lastVisitFmt}</span>
              </div>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
              ${badgeStatus}
              ${pkgBadge}
            </div>

            <div class="crm-card-footer">
              <span style="font-size:0.74rem;color:var(--text-muted);">
                ${c.appointments.length} agendamento${c.appointments.length === 1 ? '' : 's'} no histórico
              </span>
              <button type="button" class="btn btn-outline btn-sm" style="font-size:0.76rem;padding:4px 10px;" onclick="AdminController.openClientDetailsModal('${c.id}')">
                Ficha Completa &rarr;
              </button>
            </div>
          </div>
        `;
      }).join('');
    }

    openClientDetailsModal(clientId) {
      const allClients = this.getClientsCRMList();
      const client = allClients.find(c => c.id === clientId);
      if (!client) {
        window.AppRouter.showToast('Cliente não encontrada.');
        return;
      }

      const modal = document.getElementById('client-crm-modal');
      const nameEl = document.getElementById('client-crm-modal-name');
      const phoneEl = document.getElementById('client-crm-modal-phone');
      const bodyEl = document.getElementById('client-crm-modal-body');
      const waActionBtn = document.getElementById('client-crm-wa-action-btn');

      if (!modal) return;

      if (nameEl) nameEl.textContent = client.primaryName;
      if (phoneEl) phoneEl.textContent = client.rawPhone ? `WhatsApp: ${client.rawPhone}` : 'Sem WhatsApp informado';

      const fullPhone = client.cleanPhone ? (client.cleanPhone.startsWith('55') ? client.cleanPhone : `55${client.cleanPhone}`) : '';
      if (waActionBtn) {
        if (fullPhone) {
          const studioName = window.AppStore.getSettings()?.studioName || (window.__TENANT__?.name || 'Meu Studio');
          const msg = encodeURIComponent(`Olá ${client.primaryName}! Tudo bem? Passando para mandar um abraço da equipe ${studioName} ✨`);
          waActionBtn.href = `https://api.whatsapp.com/send?phone=${fullPhone}&text=${msg}`;
          waActionBtn.style.display = 'inline-flex';
        } else {
          waActionBtn.style.display = 'none';
        }
      }

      // Merge suggestion if multiple names exist
      let mergeHtml = '';
      if (client.nameVariants && client.nameVariants.length > 1) {
        mergeHtml = `
          <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:0.8rem;color:#1E40AF;">
            <strong>Nomes variantes detectados para este WhatsApp:</strong> ${client.nameVariants.join(', ')}.
            <p style="margin:4px 0 0 0;font-size:0.74rem;">Todas as reservas foram unificadas de forma não-destrutiva mantendo o histórico intacto.</p>
          </div>
        `;
      }

      // Maintenance Callout
      let maintHtml = '';
      if (client.maintenanceIntervalDays > 0) {
        if (client.isMaintenanceDue) {
          const reminderMsg = encodeURIComponent(`Oi, ${client.primaryName}! Tudo bem? Já se passaram ${client.daysSinceLastVisit} dias desde o seu último atendimento no espaço. Para manter suas unhas perfeitas e saudáveis, que tal agendar a sua manutenção? Escolha seu horário pelo site: ${window.location.host}${window.__TENANT__?.basePath || ""}`);
          const waMaintLink = fullPhone ? `https://api.whatsapp.com/send?phone=${fullPhone}&text=${reminderMsg}` : '#';

          maintHtml = `
            <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:12px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
              <div>
                <strong style="color:#92400E;font-size:0.86rem;display:flex;align-items:center;gap:6px;">
                  ⚠️ Manutenção Vencida (${client.maintenanceOverdueDays > 0 ? `há ${client.maintenanceOverdueDays} dias` : 'hoje'})
                </strong>
                <p style="margin:3px 0 0 0;font-size:0.75rem;color:#B45309;">
                  Última visita há <strong>${client.daysSinceLastVisit} dias</strong> (Ciclo recomendado do procedimento: ${client.maintenanceIntervalDays} dias).
                </p>
              </div>
              ${fullPhone ? `
                <a href="${waMaintLink}" target="_blank" class="btn btn-primary btn-sm" style="background:#D97706;border-color:#D97706;padding:4px 10px;font-size:0.75rem;">
                  💬 Lembrar no WhatsApp
                </a>
              ` : ''}
            </div>
          `;
        } else if (client.nextMaintenanceDate) {
          const nextFmt = client.nextMaintenanceDate.split('-').reverse().join('/');
          const daysLeft = client.maintenanceIntervalDays - client.daysSinceLastVisit;
          maintHtml = `
            <div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;padding:10px 12px;margin-bottom:14px;font-size:0.78rem;color:#166534;">
              ⏱️ <strong>Manutenção em dia:</strong> Próxima manutenção estimada para <strong>${nextFmt}</strong> (em ${daysLeft} dia${daysLeft === 1 ? '' : 's'}).
            </div>
          `;
        }
      }

      // History of appointments
      const aptsHtml = client.appointments.map(a => {
        const isCompleted = a.status === 'completed';
        const isConfirmed = a.status === 'confirmed';
        const isPending = a.status === 'pending_pix';
        const isPendingApproval = a.status === 'pending_approval';
        const isCancelled = a.status === 'cancelled';
        const isRejected = a.status === 'rejected';
        const isPkgSession = a.status === 'pending_package_approval' || a.chosenPaymentMode === 'package_credit' || Boolean(a.isPackageSession);

        let badge = '<span class="badge badge-status-confirmed">Confirmado</span>';
        if (isCompleted) badge = '<span class="badge badge-status-completed">Concluído</span>';
        else if (isPkgSession) badge = '<span class="badge" style="background:#EDE9FE;color:#6D28D9;border:1px solid #DDD6FE;">Sessão Pacote</span>';
        else if (isPendingApproval) {
          const hasPaidPix = a.pixStatus === 'paid' && Number(a.pixDepositAmount || 0) > 0;
          badge = hasPaidPix
            ? '<span class="badge badge-status-pending">⏳ Em Análise • ✓ PIX</span>'
            : '<span class="badge badge-status-pending">⏳ Em Análise</span>';
        }
        else if (isPending) badge = '<span class="badge badge-status-pending">Aguardando Sinal</span>';
        else if (isRejected) badge = '<span class="badge" style="background:#FEE2E2;color:#991B1B;border:1px solid #FECACA;">Não Aceito</span>';
        else if (isCancelled) badge = '<span class="badge" style="background:#FEE2E2;color:#991B1B;border:1px solid #FECACA;">Cancelado</span>';

        return `
          <div style="background:#FFFFFF;border:1px solid #F1F5F9;border-radius:8px;padding:10px 12px;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700;font-size:0.86rem;color:var(--text-main);">
                ${a.serviceName}
              </div>
              <div style="font-size:0.76rem;color:var(--text-muted);margin-top:2px;">
                📅 ${a.date ? a.date.split('-').reverse().join('/') : '-'} às ${a.time}h • Profissional: ${a.staffName || 'Equipe'}
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <strong style="font-size:0.88rem;color:var(--text-main);">R$ ${(a.totalPrice || 0).toFixed(2).replace('.', ',')}</strong>
              ${badge}
            </div>
          </div>
        `;
      }).join('');

      // Packages
      let pkgHtml = '';
      if (client.packages && client.packages.length > 0) {
        pkgHtml = `
          <div style="margin-bottom:14px;">
            <h4 style="font-size:0.84rem;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin:0 0 8px 0;letter-spacing:0.5px;">Pacotes da Cliente</h4>
            ${client.packages.map(p => `
              <div style="background:#FAF5FF;border:1px solid #E9D5FF;border-radius:8px;padding:10px 12px;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between;">
                <div>
                  <strong style="color:#6D28D9;font-size:0.86rem;">${p.packageName}</strong>
                  <div style="font-size:0.74rem;color:#7C3AED;">Sessões restantes: ${p.remainingSessions} de ${p.totalSessions}</div>
                </div>
                <span class="badge" style="background:#EDE9FE;color:#6D28D9;font-size:0.74rem;">${p.remainingSessions > 0 ? 'Ativo' : 'Esgotado'}</span>
              </div>
            `).join('')}
          </div>
        `;
      }

      if (bodyEl) {
        bodyEl.innerHTML = `
          ${maintHtml}
          ${mergeHtml}
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:12px;margin-bottom:16px;">
            <div>
              <span style="font-size:0.7rem;color:var(--text-muted);text-transform:uppercase;font-weight:600;display:block;">Total Investido</span>
              <strong style="font-size:1.05rem;color:var(--color-brand,#1B362A);">R$ ${client.totalSpent.toFixed(2).replace('.', ',')}</strong>
            </div>
            <div>
              <span style="font-size:0.7rem;color:var(--text-muted);text-transform:uppercase;font-weight:600;display:block;">Visitas Concluídas</span>
              <strong style="font-size:1.05rem;color:var(--text-main);">${client.completedVisits}</strong>
            </div>
            <div>
              <span style="font-size:0.7rem;color:var(--text-muted);text-transform:uppercase;font-weight:600;display:block;">Ticket Médio</span>
              <strong style="font-size:1.05rem;color:var(--text-main);">R$ ${client.completedVisits > 0 ? (client.totalSpent / client.completedVisits).toFixed(2).replace('.', ',') : '0,00'}</strong>
            </div>
          </div>

          ${pkgHtml}

          <div>
            <h4 style="font-size:0.84rem;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin:0 0 8px 0;letter-spacing:0.5px;">Histórico de Visitas (${client.appointments.length})</h4>
            <div style="max-height:280px;overflow-y:auto;padding-right:4px;">
              ${aptsHtml}
            </div>
          </div>
        `;

        bodyEl.querySelectorAll('.modal-close').forEach(b => {
          b.addEventListener('click', () => modal.classList.remove('active'));
        });
      }

      modal.classList.add('active');
    }

    renderAppointmentsList() {
      const container = document.getElementById('all-appointments-container');
      if (!container) return;

      let allList = window.AppStore.getAppointments();

      const counts = {
        all: allList.length,
        pending_pix: allList.filter(a => a.status === 'pending_pix').length,
        confirmed: allList.filter(a => a.status === 'confirmed').length,
        completed: allList.filter(a => a.status === 'completed').length,
        cancelled: allList.filter(a => a.status === 'cancelled').length
      };

      document.querySelectorAll('#appointments-filter-chips .chip-count').forEach(el => {
        const filterKey = el.dataset.count;
        if (counts[filterKey] !== undefined) {
          el.textContent = counts[filterKey];
        }
      });

      let list = allList;
      if (this.appointmentFilter && this.appointmentFilter !== 'all') {
        list = list.filter(a => a.status === this.appointmentFilter);
      }

      if (this.appointmentsSearchQuery) {
        const q = this.appointmentsSearchQuery;
        list = list.filter(apt => 
          (apt.clientName || '').toLowerCase().includes(q) ||
          (apt.clientPhone || '').includes(q) ||
          (apt.serviceName || '').toLowerCase().includes(q) ||
          (apt.date || '').includes(q) ||
          (apt.id || '').toLowerCase().includes(q)
        );
      }

      list = [...list].sort((a, b) => {
        const dtA = `${a.date || ''} ${a.time || ''}`;
        const dtB = `${b.date || ''} ${b.time || ''}`;
        return dtB.localeCompare(dtA);
      });

      if (list.length === 0) {
        container.innerHTML = `
          <div style="text-align:center;color:var(--text-muted);padding:32px 16px;background:#FFF;border-radius:12px;border:1px solid #F1F5F9;">
            <p style="margin:0;font-weight:600;font-size:0.9rem;">Nenhum cliente ou agendamento encontrado.</p>
            <p style="margin:4px 0 0 0;font-size:0.78rem;color:#94A3B8;">Tente outro termo na busca ou selecione outro filtro.</p>
          </div>
        `;
        return;
      }

      container.innerHTML = list.map(apt => {
        const isCompleted = apt.status === 'completed';
        const isPending = apt.status === 'pending_pix';
        const isPendingApproval = apt.status === 'pending_approval';
        const isCancelled = apt.status === 'cancelled';
        const isRejected = apt.status === 'rejected';

        let badgeClass = 'badge-status-confirmed';
        let statusLabel = 'Confirmado';

        if (isCompleted) {
          badgeClass = 'badge-status-completed';
          statusLabel = 'Concluído';
        } else if (isPendingApproval) {
          badgeClass = 'badge-status-pending';
          const hasPaidPix = apt.pixStatus === 'paid' && Number(apt.pixDepositAmount || 0) > 0;
          statusLabel = hasPaidPix ? '⏳ Em Análise • ✓ PIX' : '⏳ Em Análise';
        } else if (isPending) {
          badgeClass = 'badge-status-pending';
          statusLabel = 'Aguardando PIX';
        } else if (isRejected) {
          badgeClass = 'badge-status-cancelled';
          statusLabel = 'Não Aceito';
        } else if (isCancelled) {
          badgeClass = 'badge-status-cancelled';
          statusLabel = 'Cancelado';
        }

        const formattedDate = this.formatBrazilianDate(apt.date, apt.time);

        return `
          <div class="appointment-row" style="background:#FFF;border-radius:12px;border:1px solid #F1F5F9;padding:12px 16px;margin-bottom:8px;box-shadow:0 1px 3px rgba(0,0,0,0.03);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div class="apt-time-col" style="min-width:130px;">
              <span style="font-size:0.86rem;font-weight:700;color:var(--color-forest,#0B2820);display:block;">${formattedDate}</span>
              <span style="font-size:0.72rem;color:#94A3B8;">${apt.duration || 60} min • ${apt.staffName || 'Profissional'}</span>
            </div>
            <div class="apt-info-col" style="flex:1;min-width:180px;">
              <div class="apt-client-name" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-weight:700;font-size:0.92rem;color:var(--text-main);">${apt.clientName}</span>
                <span class="badge ${badgeClass}" style="font-size:0.72rem;padding:2px 8px;border-radius:12px;">
                  ${statusLabel}
                </span>
              </div>
              <div class="apt-service-detail" style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">
                ${apt.serviceName} • <strong style="color:var(--color-brand);">R$ ${(apt.totalPrice || 0).toFixed(2).replace('.', ',')}</strong>
              </div>
              <div style="font-size:0.74rem;color:#64748B;margin-top:2px;">
                ${apt.clientPhone || ''}
              </div>
            </div>
            <div class="apt-btns" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              ${isPending ? `
                <button type="button" class="btn btn-primary btn-sm" onclick="AdminController.approvePix('${apt.id}')">Aprovar Pix</button>
              ` : ''}
              <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.openRescheduleModal('${apt.id}')">Editar / Reagendar</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.openAppointmentDetails('${apt.id}')">Detalhes</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.openWhatsApp('${apt.clientPhone}', '${apt.clientName}', '${apt.serviceName}')">WhatsApp</button>
            </div>
          </div>
        `;
      }).join('');
    }

    // Working Hours Configuration (All 7 days with clear Open/Closed toggle)
    renderWorkingHours() {
      const container = document.getElementById('working-days-list');
      if (!container) return;

      const settings = window.AppStore.getSettings();
      const workingHours = settings.workingHours || {};
      const dayNames = [
        "Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", 
        "Quinta-feira", "Sexta-feira", "Sábado"
      ];

      container.innerHTML = dayNames.map((name, index) => {
        const config = workingHours[index] || { active: index >= 2, start: "08:30", end: "19:00", lunchStart: "12:30", lunchEnd: "13:30" };
        const isActive = !!config.active;
        const hasLunch = Boolean(config.lunchStart && config.lunchEnd);
        return `
          <div class="working-day-card ${isActive ? 'is-open' : 'is-closed'}" data-day="${index}">
            <div class="working-day-meta">
              <label class="switch" title="Alternar dia aberto ou fechado">
                <input type="checkbox" class="day-active-check" ${isActive ? 'checked' : ''} aria-label="Abrir ou fechar ${name}">
                <span class="slider"></span>
              </label>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="working-day-name">${name}</span>
                <span class="day-status-pill ${isActive ? 'open' : 'closed'}">${isActive ? 'Aberto' : 'Fechado'}</span>
              </div>
            </div>

            <div class="working-day-inputs" style="${isActive ? '' : 'opacity:0.4;pointer-events:none;'}">
              <span style="font-size:0.75rem;color:var(--text-muted);font-weight:600;">Expediente:</span>
              <input type="time" class="time-pill-input day-start-input" value="${config.start || '08:30'}">
              <span style="font-size:0.75rem;color:var(--text-muted);">às</span>
              <input type="time" class="time-pill-input day-end-input" value="${config.end || '19:00'}">

              <label style="display:inline-flex;align-items:center;gap:5px;font-size:0.75rem;color:var(--text-muted);margin-left:8px;font-weight:600;cursor:pointer;">
                <input type="checkbox" class="day-lunch-enabled" ${hasLunch ? 'checked' : ''} style="accent-color:var(--gold-dark);width:14px;height:14px;">
                <span>Almoço:</span>
              </label>
              <span class="day-lunch-inputs" style="display:inline-flex;align-items:center;gap:6px;${hasLunch ? '' : 'opacity:0.4;pointer-events:none;'}">
                <input type="time" class="time-pill-input day-lunch-start" value="${hasLunch ? config.lunchStart : ''}" ${hasLunch ? '' : 'disabled'}>
                <span style="font-size:0.75rem;color:var(--text-muted);">às</span>
                <input type="time" class="time-pill-input day-lunch-end" value="${hasLunch ? config.lunchEnd : ''}" ${hasLunch ? '' : 'disabled'}>
              </span>
            </div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('.day-lunch-enabled').forEach(cb => {
        cb.addEventListener('change', (e) => {
          const card = e.target.closest('.working-day-card');
          const wrap = card?.querySelector('.day-lunch-inputs');
          const lsInput = card?.querySelector('.day-lunch-start');
          const leInput = card?.querySelector('.day-lunch-end');
          const enabled = e.target.checked;
          if (wrap) {
            wrap.style.opacity = enabled ? '1' : '0.4';
            wrap.style.pointerEvents = enabled ? 'auto' : 'none';
          }
          if (lsInput) {
            lsInput.disabled = !enabled;
            if (enabled && !lsInput.value) lsInput.value = '12:30';
          }
          if (leInput) {
            leInput.disabled = !enabled;
            if (enabled && !leInput.value) leInput.value = '13:30';
          }
        });
      });

      container.querySelectorAll('.day-active-check').forEach(cb => {
        cb.addEventListener('change', (e) => {
          const isOpen = e.target.checked;
          const card = e.target.closest('.working-day-card');
          if (!card) return;
          card.classList.toggle('is-open', isOpen);
          card.classList.toggle('is-closed', !isOpen);
          const inputs = card.querySelector('.working-day-inputs');
          if (inputs) {
            inputs.style.opacity = isOpen ? '1' : '0.4';
            inputs.style.pointerEvents = isOpen ? 'auto' : 'none';
          }
          const pill = card.querySelector('.day-status-pill');
          if (pill) {
            pill.textContent = isOpen ? 'Aberto' : 'Fechado';
            pill.className = `day-status-pill ${isOpen ? 'open' : 'closed'}`;
          }
        });
      });

      const bufferSelect = document.getElementById('cfg-buffer-minutes');
      if (bufferSelect) {
        bufferSelect.value = settings.bufferMinutes !== undefined ? settings.bufferMinutes : 15;
      }
    }

    async handleSaveWorkingHours() {
      const cards = document.querySelectorAll('#working-days-list .working-day-card');
      const workingHours = {};

      cards.forEach(card => {
        const day = card.dataset.day;
        const active = card.querySelector('.day-active-check').checked;
        const start = card.querySelector('.day-start-input').value;
        const end = card.querySelector('.day-end-input').value;
        const lunchEnabled = card.querySelector('.day-lunch-enabled')?.checked ?? true;
        const lsVal = card.querySelector('.day-lunch-start').value;
        const leVal = card.querySelector('.day-lunch-end').value;
        const lunchStart = (lunchEnabled && lsVal && leVal) ? lsVal : '';
        const lunchEnd = (lunchEnabled && lsVal && leVal) ? leVal : '';

        workingHours[day] = { active, start, end, lunchStart, lunchEnd };
      });

      const bufferMinutes = parseInt(document.getElementById('cfg-buffer-minutes')?.value || 15, 10);

      await window.AppStore.saveSettings({ workingHours, bufferMinutes });
      if (window.AppRouter && typeof window.AppRouter.updateBrandingHeader === 'function') {
        window.AppRouter.updateBrandingHeader();
      }
      window.AppRouter.showToast('Horários de funcionamento salvos e atualizados na página!');
    }

    // Blocks & Extra Slots List
    renderBlocks() {
      const container = document.getElementById('active-blocks-list');
      if (!container) return;

      const blocks = window.AppStore.getBlocks();
      if (blocks.length === 0) {
        container.innerHTML = `
          <div style="padding:16px;text-align:center;font-size:0.8rem;color:var(--text-muted);border:1px dashed var(--border-light);border-radius:6px;">
            Nenhum bloqueio, folga ou horário extra ativo. A agenda segue os horários padrão.
          </div>
        `;
        return;
      }

      const sortedBlocks = [...blocks].sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));

      container.innerHTML = sortedBlocks.map(b => {
        const dateObj = new Date(b.date + "T12:00:00");
        const dateFormatted = dateObj.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
        const reasonStr = String(b.reason || '');
        const isExtra = reasonStr.startsWith('[EXTRA]');
        const isSlotOff = reasonStr.startsWith('[SLOT_OFF]');
        const isFullDay = Boolean(b.fullDay || (b.startTime === '00:00' && b.endTime >= '23:50'));
        const cleanReason = reasonStr.replace(/^\[(EXTRA|SLOT_OFF)\]\s*/, '') || (isExtra ? 'Horário Extra Liberado' : 'Bloqueio');
        const resolvedStaffName = b.staffName || (b.staffId ? ((window.AppStore.getStaff() || []).find(s => s.id === b.staffId)?.name || 'Profissional') : '');
        const scopeBadge = b.staffId
          ? `<span class="badge" style="background:#EEF2FF;color:#3730A3;border:1px solid #C7D2FE;font-size:0.66rem;padding:2px 7px;">👤 ${this.escapeHtml(resolvedStaffName)}</span>`
          : `<span class="badge" style="background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;font-size:0.66rem;padding:2px 7px;">🏢 Salão Inteiro</span>`;

        return `
          <div class="block-item-row" style="${isExtra ? 'background:#ECFDF5;border-color:#A7F3D0;' : ''}">
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="badge ${isExtra ? 'badge-status-completed' : 'badge-status-cancelled'}" style="font-size:0.66rem;padding:2px 6px;">
                  ${isExtra ? '★ Horário Extra' : (isFullDay ? 'Dia Inteiro Fechado' : (isSlotOff ? 'Horário Excluído' : 'Bloqueio'))}
                </span>
                ${scopeBadge}
                <span style="font-weight:600;font-size:0.86rem;color:var(--text-main);">${this.escapeHtml(cleanReason)}</span>
              </div>
              <div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px;">
                Data: <strong>${dateFormatted} (${b.date})</strong> • ${isFullDay ? 'Dia Inteiro' : (isExtra ? `Às ${b.startTime}h` : `Das ${b.startTime} às ${b.endTime}`)}
              </div>
            </div>
            <button type="button" class="btn btn-outline btn-sm" onclick="AppStore.removeBlock('${b.id}')">
              ${isExtra ? 'Remover Extra' : 'Desbloquear / Reabrir'}
            </button>
          </div>
        `;
      }).join('');
    }

    // Staff List
    renderStaffList() {
      const container = document.getElementById('admin-staff-container');
      if (!container) return;

      const staff = window.AppStore.getStaff();
      if (staff.length === 0) {
        container.innerHTML = `<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:0.84rem;">Nenhuma profissional cadastrada.</div>`;
        return;
      }

      container.innerHTML = staff.map(st => `
        <div class="staff-card">
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="staff-avatar-initial">
              ${st.name ? st.name.charAt(0).toUpperCase() : 'P'}
            </div>
            <div>
              <div style="font-weight:700;font-size:0.92rem;color:var(--text-main);">${st.name}</div>
              <div style="font-size:0.76rem;color:var(--text-muted);margin-top:2px;">${st.role}</div>
              ${st.phone ? `<div style="font-size:0.72rem;color:var(--text-light);margin-top:2px;">WhatsApp: ${st.phone}</div>` : ''}
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.toggleStaffActive('${st.id}')" title="Alternar status ativo/pausado">
              <span class="badge ${st.active !== false ? 'badge-confirmed' : 'badge-completed'}" style="pointer-events:none;">
                ${st.active !== false ? '✓ Ativa na Agenda' : 'Pausada'}
              </span>
            </button>
            <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.editStaff('${st.id}')">
              Editar
            </button>
            <button type="button" class="btn btn-outline btn-sm" style="color:#DC2626;" onclick="AdminController.deleteStaff('${st.id}')">
              Excluir
            </button>
          </div>
        </div>
      `).join('');
    }

    renderStaffWorkingHoursEditor(existingStaff = null) {
      const container = document.getElementById('modal-staff-days-grid');
      if (!container) return;

      const studioWh = window.AppStore.getSettings()?.workingHours || {};
      const staffWh = existingStaff?.workingHours || existingStaff?.working_hours || {};
      const dayNames = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

      container.innerHTML = dayNames.map((name, dow) => {
        const baseDay = (existingStaff && staffWh[dow]) ? staffWh[dow] : (studioWh[dow] || { active: dow > 0, start: '08:00', end: '18:00', lunchStart: '12:00', lunchEnd: '13:00' });
        const isActive = baseDay.active !== false;
        const hasLunch = Boolean(baseDay.lunchStart && baseDay.lunchEnd);

        return `
          <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px;padding:8px 10px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
            <label style="display:flex;align-items:center;gap:6px;font-size:0.8rem;font-weight:700;color:#1E293B;min-width:90px;cursor:pointer;">
              <input type="checkbox" id="staff-wh-active-${dow}" ${isActive ? 'checked' : ''} style="accent-color:#064E3B;width:15px;height:15px;">
              <span>${name}</span>
            </label>
            <div style="display:flex;align-items:center;gap:6px;font-size:0.75rem;">
              <input type="time" id="staff-wh-start-${dow}" class="form-input" style="padding:2px 6px;font-size:0.75rem;height:28px;width:72px;" value="${baseDay.start || '08:00'}">
              <span>até</span>
              <input type="time" id="staff-wh-end-${dow}" class="form-input" style="padding:2px 6px;font-size:0.75rem;height:28px;width:72px;" value="${baseDay.end || '18:00'}">
            </div>
            <div style="display:flex;align-items:center;gap:4px;font-size:0.7rem;color:var(--text-muted);">
              <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;">
                <input type="checkbox" id="staff-wh-lunch-enabled-${dow}" data-dow="${dow}" class="staff-wh-lunch-toggle" ${hasLunch ? 'checked' : ''} style="accent-color:#064E3B;width:14px;height:14px;">
                <span>Almoço:</span>
              </label>
              <span id="staff-wh-lunch-wrap-${dow}" style="display:inline-flex;align-items:center;gap:4px;${hasLunch ? '' : 'opacity:0.4;pointer-events:none;'}">
                <input type="time" id="staff-wh-ls-${dow}" class="form-input" style="padding:2px 4px;font-size:0.72rem;height:26px;width:66px;" value="${hasLunch ? baseDay.lunchStart : ''}" ${hasLunch ? '' : 'disabled'}>
                <span>-</span>
                <input type="time" id="staff-wh-le-${dow}" class="form-input" style="padding:2px 4px;font-size:0.72rem;height:26px;width:66px;" value="${hasLunch ? baseDay.lunchEnd : ''}" ${hasLunch ? '' : 'disabled'}>
              </span>
            </div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('.staff-wh-lunch-toggle').forEach(cb => {
        cb.addEventListener('change', (e) => {
          const dow = e.target.dataset.dow;
          const enabled = e.target.checked;
          const wrap = document.getElementById(`staff-wh-lunch-wrap-${dow}`);
          const lsEl = document.getElementById(`staff-wh-ls-${dow}`);
          const leEl = document.getElementById(`staff-wh-le-${dow}`);
          if (wrap) {
            wrap.style.opacity = enabled ? '1' : '0.4';
            wrap.style.pointerEvents = enabled ? 'auto' : 'none';
          }
          if (lsEl) {
            lsEl.disabled = !enabled;
            if (enabled && !lsEl.value) lsEl.value = '12:00';
          }
          if (leEl) {
            leEl.disabled = !enabled;
            if (enabled && !leEl.value) leEl.value = '13:00';
          }
        });
      });
    }

    editStaff(id) {
      const st = window.AppStore.getStaff().find(s => s.id === id);
      if (!st) return;
      const idEl = document.getElementById('modal-staff-id');
      if (idEl) idEl.value = st.id;
      const titleEl = document.getElementById('staff-modal-title');
      if (titleEl) titleEl.textContent = 'Editar Colaboradora';
      document.getElementById('modal-staff-name').value = st.name || '';
      document.getElementById('modal-staff-role').value = st.role || '';
      document.getElementById('modal-staff-phone').value = st.phone || '';
      document.getElementById('modal-staff-active').value = st.active !== false ? 'true' : 'false';
      const colorEl = document.getElementById('modal-staff-color');
      if (colorEl) colorEl.value = st.color || '#1B3629';

      const isCustom = Boolean(st.customHoursEnabled || st.custom_hours_enabled);
      const customCheck = document.getElementById('modal-staff-custom-hours-enabled');
      if (customCheck) customCheck.checked = isCustom;
      const wrap = document.getElementById('modal-staff-hours-wrap');
      if (wrap) wrap.style.display = isCustom ? 'block' : 'none';

      this.renderStaffWorkingHoursEditor(st);
      document.getElementById('staff-modal')?.classList.add('active');
    }

    async toggleStaffActive(id) {
      const st = window.AppStore.getStaff().find(s => s.id === id);
      if (!st) return;
      const newActive = st.active === false;
      try {
        await window.AppStore.updateStaff(id, { active: newActive });
        window.AppRouter.showToast(newActive ? `${st.name} ativada na agenda!` : `${st.name} pausada na agenda.`, 'success');
        this.renderStaffList();
      } catch (err) {
        window.AppRouter.showToast(err.message || 'Erro ao alterar status da colaboradora.', 'error');
      }
    }

    async deleteStaff(id) {
      if (confirm('Tem certeza que deseja excluir esta colaboradora da equipe?')) {
        try {
          await window.AppStore.deleteStaff(id);
          window.AppRouter.showToast('Profissional removida com sucesso.', 'success');
          this.renderStaffList();
        } catch (err) {
          window.AppRouter.showToast(err.message || 'Não foi possível remover a colaboradora.', 'error');
        }
      }
    }

    renderSettingsForms() {
      const settings = window.AppStore.getSettings();

      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val ?? '';
      };
      const setChecked = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.checked = !!val;
      };

      setChecked('set-pix-required', settings.pixRequired);
      setChecked('cfg-pix-required', settings.pixRequired);
      setVal('set-studio-name', settings.studioName);
      setVal('cfg-studio-name', settings.studioName);
      setVal('set-studio-tagline', settings.studioTagline || settings.tagline || 'Bronzeamento & Nail Design');
      setVal('set-studio-phone', settings.phoneFormatted || settings.phone);
      setVal('cfg-phone', settings.phoneFormatted || settings.phone);
      setVal('set-studio-instagram', settings.instagram || '');
      setVal('set-studio-address', settings.address);
      setVal('cfg-address', settings.address);

      // Never expose adminPin or mercadopagoToken in the browser DOM
      const pinEl = document.getElementById('set-admin-pin');
      if (pinEl) {
        pinEl.value = '';
        pinEl.placeholder = '•••• (Deixe em branco para manter o PIN atual)';
      }
      const cfgPinEl = document.getElementById('cfg-pin');
      if (cfgPinEl) {
        cfgPinEl.value = '';
      }

      setVal('set-pix-calc-type', (settings.pixType === 'percentage' || settings.pixType === 'fixed') ? settings.pixType : 'percentage');
      setVal('set-pix-amount', settings.pixAmount || 30);
      setVal('cfg-pix-amount', settings.pixAmount || 30);
      setVal('set-pix-timeout', settings.reservationHoldMinutes || 15);
      setVal('cfg-pix-hold', settings.reservationHoldMinutes || 15);
      setVal('set-pix-key-type', settings.pixKeyType || 'phone');
      setVal('cfg-pix-type', settings.pixType || 'percentage');
      setVal('cfg-pix-mode', settings.pixMode || 'automatic');
      setVal('set-pix-key', settings.pixKey || '');
      setVal('cfg-pix-key', settings.pixKey || '');
      setVal('set-pix-holder', settings.pixHolder || '');
      setVal('cfg-pix-holder', settings.pixHolder || '');
      setVal('set-pix-city', settings.pixCity || 'SAO PAULO');

      const mpEl = document.getElementById('set-mp-token');
      if (mpEl) {
        mpEl.value = '';
        mpEl.placeholder = settings.hasMercadoPagoToken
          ? `Configurado no servidor (${settings.mercadopagoTokenMasked || 'APP_USR-••••'}) • Preencha apenas para substituir`
          : 'APP_USR-xxxxxxxxxxxxxxxx-xxxxxx-xxxxxxxxxxxxxxxx-xxxxxxxxx';
      }
      this.updateMercadoPagoOAuthUI(settings);

      setVal('set-max-advance-days', settings.maxBookingAdvanceDays || 30);
      const reqApprovalEl = document.getElementById('set-require-manual-approval');
      if (reqApprovalEl) reqApprovalEl.checked = settings.requireManualApproval !== false;
    }

    async handleSaveSettings() {
      const getVal = (id, fallback = '') => {
        const el = document.getElementById(id);
        return el ? el.value.trim() : fallback;
      };
      const getChecked = (id) => {
        const el = document.getElementById(id);
        return el ? el.checked : false;
      };

      const studioName = getVal('set-studio-name') || getVal('cfg-studio-name');
      const studioTagline = getVal('set-studio-tagline');
      const phoneFormatted = getVal('set-studio-phone') || getVal('cfg-phone');
      const instagram = getVal('set-studio-instagram') || '';
      const address = getVal('set-studio-address') || getVal('cfg-address');
      const newAdminPin = (getVal('set-admin-pin') || getVal('cfg-pin') || '').trim();
      try {  } catch (_) {}

      const pixRequired = getChecked('set-pix-required') || getChecked('cfg-pix-required');
      const pixType = getVal('set-pix-calc-type') || 'percentage';
      const pixAmount = parseFloat(getVal('set-pix-amount')) || parseFloat(getVal('cfg-pix-amount')) || 30;
      const reservationHoldMinutes = parseInt(getVal('set-pix-timeout'), 10) || parseInt(getVal('cfg-pix-hold'), 10) || 15;
      const pixKey = getVal('set-pix-key') || getVal('cfg-pix-key');
      const pixHolder = getVal('set-pix-holder') || getVal('cfg-pix-holder');
      const pixCity = getVal('set-pix-city') || 'SAO PAULO';
      const pixKeyType = getVal('set-pix-key-type') || 'phone';
      const pixMode = getVal('cfg-pix-mode', 'automatic');
      const newMpToken = getVal('set-mp-token') || getVal('cfg-mp-token', '');
      const maxBookingAdvanceDays = parseInt(getVal('set-max-advance-days'), 10) || 30;
      const reqApprovalEl = document.getElementById('set-require-manual-approval');
      const requireManualApproval = reqApprovalEl ? reqApprovalEl.checked : true;

      const payload = {
        requireManualApproval,
        pixRequired,
        pixMode,
        pixType,
        pixKeyType,
        pixAmount,
        pixKey,
        pixHolder,
        pixCity,
        reservationHoldMinutes,
        maxBookingAdvanceDays,
        studioName,
        studioTagline,
        tagline: studioTagline,
        phoneFormatted,
        phone: phoneFormatted.replace(/\D/g, ''),
        instagram,
        address
      };

      // Only send new secrets if explicitly typed by the professional
      if (newAdminPin && !newAdminPin.includes('•')) {
        if (!/^\d{6,12}$/.test(newAdminPin)) {
          window.AppRouter.showToast('O novo PIN deve ser numérico e conter no mínimo 6 dígitos.');
          return;
        }
        if (/^(.)\1+$/.test(newAdminPin) || newAdminPin === '123456' || newAdminPin === '654321') {
          window.AppRouter.showToast('Escolha um PIN mais forte (evite 123456 ou números repetidos).');
          return;
        }
        payload.adminPin = newAdminPin;
      }
      if (newMpToken && !newMpToken.includes('••••')) {
        payload.mercadopagoToken = newMpToken;
      }

      await window.AppStore.saveSettings(payload);

      if (window.AppRouter && typeof window.AppRouter.updateBrandingHeader === 'function') {
        window.AppRouter.updateBrandingHeader();
      }
      this.renderSettingsForms();
      window.AppRouter.showToast('Configurações do Studio salvas com sucesso!');
      this.renderKPIs();
    }

    renderCategoriesList() {
      this.renderUnifiedCatalog();
    }

    isServiceInCategory(serviceCategory, cat) {
      if (!serviceCategory || !cat) return false;
      const s = String(serviceCategory).trim();
      const sLower = s.toLowerCase();
      const cName = String(cat.name || '').trim();
      const cNameLower = cName.toLowerCase();
      const cId = String(cat.id || '').trim();

      if (s === cName || s === cId) return true;
      if (sLower === cNameLower) return true;

      // Normalização de plural/singular e acentos (ex: "alongamento de unhas" vs "alongamentos de unhas")
      const norm = (str) => str.toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/s\b/g, '')
        .replace(/[^a-z0-9]/g, '');

      if (norm(s) === norm(cName)) return true;
      if (cId && sLower === cId.toLowerCase()) return true;

      return false;
    }

    populateServiceCategorySelect(selectedCategory = '') {
      const select = document.getElementById('modal-srv-category');
      if (!select) return;

      const categories = window.AppStore.getCategories();
      if (!categories || categories.length === 0) {
        select.innerHTML = '<option value="Geral">Geral</option>';
        return;
      }

      const options = categories.map(cat => {
        const isSel = this.isServiceInCategory(selectedCategory, cat) || cat.name === selectedCategory;
        return `<option value="${cat.name}" ${isSel ? 'selected' : ''}>${cat.name}</option>`;
      });
      if (selectedCategory && !categories.some(c => this.isServiceInCategory(selectedCategory, c))) {
        options.push(`<option value="${selectedCategory}" selected>${selectedCategory}</option>`);
      }
      select.innerHTML = options.join('');
    }

    async moveCategoryUp(id) {
      const categories = [...window.AppStore.getCategories()];
      const index = categories.findIndex(c => c.id === id);
      if (index <= 0) return;

      const temp = categories[index];
      categories[index] = categories[index - 1];
      categories[index - 1] = temp;

      categories.forEach((cat, idx) => {
        cat.order = idx + 1;
      });

      await window.AppStore.updateCategoriesOrder(categories);
      window.AppRouter.showToast('Ordem das seções atualizada!');
      this.renderCategoriesList();
      this.renderServicesList();
    }

    async moveCategoryDown(id) {
      const categories = [...window.AppStore.getCategories()];
      const index = categories.findIndex(c => c.id === id);
      if (index === -1 || index >= categories.length - 1) return;

      const temp = categories[index];
      categories[index] = categories[index + 1];
      categories[index + 1] = temp;

      categories.forEach((cat, idx) => {
        cat.order = idx + 1;
      });

      await window.AppStore.updateCategoriesOrder(categories);
      window.AppRouter.showToast('Ordem das seções atualizada!');
      this.renderCategoriesList();
      this.renderServicesList();
    }

    editCategory(id) {
      const cat = window.AppStore.getCategories().find(c => c.id === id);
      if (!cat) return;

      document.getElementById('modal-cat-id').value = cat.id;
      document.getElementById('modal-cat-name').value = cat.name;
      document.getElementById('modal-cat-order').value = cat.order || 1;
      document.getElementById('cat-modal-title').textContent = 'Editar Seção';
      if (window.openModal) {
        window.openModal('category-modal');
      } else {
        document.getElementById('category-modal')?.classList.add('active');
      }
    }

    async deleteCategory(id) {
      const cat = window.AppStore.getCategories().find(c => c.id === id);
      if (!cat) return;

      if (confirm(`Excluir a seção "${cat.name}"? Os serviços existentes não serão apagados, mas a seção será removida do catálogo.`)) {
        await window.AppStore.deleteCategory(id);
        window.AppRouter.showToast('Seção removida!');
        this.renderCategoriesList();
        this.populateServiceCategorySelect();
        this.renderServicesList();
      }
    }

    renderServicesList() {
      this.renderUnifiedCatalog();
    }

    renderUnifiedCatalog() {
      const container = document.getElementById('catalog-unified-container');
      if (!container) return;

      const categories = [...window.AppStore.getCategories()].sort((a, b) => (a.order || 1) - (b.order || 1));
      let allServices = window.AppStore.getServices(false);

      if (allServices && allServices.length > 0) {
        this._lastKnownServices = allServices;
      } else if (this._lastKnownServices && this._lastKnownServices.length > 0) {
        // Blindagem no Front: se uma requisição de fundo retornar vazia, preserva os procedimentos renderizados
        allServices = this._lastKnownServices;
      }

      // Por padrão, todas as seções iniciam fechadas / minimizadas
      if (!this.expandedSectionIdsInitialized) {
        this.expandedSectionIds.clear();
        this.expandedSectionIdsInitialized = true;
      }

      const btnToggle = document.getElementById('btn-toggle-all-sections');
      if (btnToggle) {
        const allOpen = categories.length > 0 && categories.every(c => this.expandedSectionIds.has(c.id));
        btnToggle.textContent = allOpen ? 'Recolher Todas' : 'Expandir Todas';
      }

      // If user is searching, filter services
      const query = (this.catalogSearchQuery || '').trim().toLowerCase();

      const filteredServices = allServices.filter(s => {
        if (s.isAddon) return false;
        if (this.serviceFilter === 'package' && !s.isPackage) return false;
        if (this.serviceFilter === 'single' && s.isPackage) return false;
        if (query) {
          const name = (s.name || '').toLowerCase();
          const desc = (s.description || '').toLowerCase();
          const cat = (s.category || '').toLowerCase();
          return name.includes(query) || desc.includes(query) || cat.includes(query);
        }
        return true;
      });

      // If search query is active, auto-expand sections with matches
      if (query) {
        categories.forEach(cat => {
          const hasMatches = filteredServices.some(s => this.isServiceInCategory(s.category, cat));
          if (hasMatches) this.expandedSectionIds.add(cat.id);
        });
      }

      // If no categories exist at all
      if (categories.length === 0 && filteredServices.length === 0) {
        container.innerHTML = `
          <div class="catalog-empty-all">
            <h3>Nenhuma seção cadastrada no catálogo</h3>
            <p>Crie sua primeira seção (ex: "Alongamento de Unhas", "Bronzeamento", "Manicure") para começar a organizar os procedimentos e pacotes do seu salão.</p>
            <button type="button" class="btn btn-primary" onclick="AdminController.openCategoryModal()">
              + Criar Primeira Seção
            </button>
          </div>
        `;
        return;
      }

      const unmatchedServices = filteredServices.filter(s => !categories.some(cat => this.isServiceInCategory(s.category, cat)));

      let html = '';

      // Render each category accordion card
      categories.forEach((cat, index) => {
        const catServices = filteredServices.filter(s => this.isServiceInCategory(s.category, cat));
        // If searching and this section has no match, skip rendering it to highlight matches
        if (query && catServices.length === 0) return;

        const isExpanded = this.expandedSectionIds.has(cat.id);
        const isFirst = index === 0;
        const isLast = index === categories.length - 1;
        const count = catServices.length;

        html += `
          <div class="catalog-section-card ${isExpanded ? 'is-open' : ''}" id="section-card-${cat.id}">
            <div class="catalog-section-header" onclick="AdminController.toggleSectionAccordion('${cat.id}')">
              <div class="catalog-section-header-left">
                <span class="section-order-badge">${cat.order || (index + 1)}º</span>
                <span class="section-title">${cat.name}</span>
                <span class="section-count-badge">${count} ${count === 1 ? 'procedimento' : 'procedimentos'}</span>
              </div>

              <div class="catalog-section-header-right">
                <button type="button" class="btn-section-add" onclick="event.stopPropagation(); AdminController.openServiceModalForCategory('${encodeURIComponent(cat.name)}')" title="Adicionar procedimento direto nesta seção">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                  <span><span class="btn-label-desktop">Adicionar </span>Serviço</span>
                </button>

                <div class="btn-section-menu-wrap" onclick="event.stopPropagation();">
                  <button type="button" class="btn-section-menu-trigger" id="section-menu-btn-${cat.id}" onclick="AdminController.toggleSectionMenu(event, '${cat.id}')" title="Opções da seção">
                    ⋮
                  </button>
                  <div class="catalog-section-dropdown" id="section-dropdown-${cat.id}">
                    <button type="button" class="catalog-dropdown-item" onclick="AdminController.closeAllSectionMenus(); AdminController.moveCategoryUp('${cat.id}');" ${isFirst ? 'disabled' : ''}>
                      <span>▲</span> Mover para cima
                    </button>
                    <button type="button" class="catalog-dropdown-item" onclick="AdminController.closeAllSectionMenus(); AdminController.moveCategoryDown('${cat.id}');" ${isLast ? 'disabled' : ''}>
                      <span>▼</span> Mover para baixo
                    </button>
                    <button type="button" class="catalog-dropdown-item" onclick="AdminController.closeAllSectionMenus(); AdminController.editCategory('${cat.id}');">
                      <span>✏️</span> Editar nome da seção
                    </button>
                    <div style="height:1px;background:#E2E8F0;margin:4px 0;"></div>
                    <button type="button" class="catalog-dropdown-item danger" onclick="AdminController.closeAllSectionMenus(); AdminController.deleteCategory('${cat.id}');">
                      <span>🗑️</span> Excluir seção
                    </button>
                  </div>
                </div>

                <button type="button" class="btn-section-arrow ${isExpanded ? 'open' : ''}" id="section-arrow-${cat.id}" onclick="event.stopPropagation(); AdminController.toggleSectionAccordion('${cat.id}')" title="${isExpanded ? 'Recolher seção' : 'Expandir seção'}">
                  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" fill="none" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </button>
              </div>
            </div>

            <div class="catalog-section-body" id="section-body-${cat.id}" style="display:${isExpanded ? 'block' : 'none'};">
              ${catServices.length === 0 ? `
                <div class="section-empty-callout">
                  <div class="section-empty-text">Nenhum procedimento cadastrado nesta seção ainda.</div>
                  <button type="button" class="btn btn-outline btn-sm" onclick="event.stopPropagation(); AdminController.openServiceModalForCategory('${encodeURIComponent(cat.name)}')">
                    + Cadastrar o Primeiro Serviço em ${cat.name}
                  </button>
                </div>
              ` : `
                <div class="catalog-services-list">
                  ${catServices.map(s => this.renderServiceCardItem(s)).join('')}
                </div>
              `}
            </div>
          </div>
        `;
      });

      // Render Unmatched Services ("Outros / A Classificar") if any exist
      if (unmatchedServices.length > 0) {
        const isExpanded = this.expandedSectionIds.has('unmatched');
        const count = unmatchedServices.length;

        html += `
          <div class="catalog-section-card ${isExpanded ? 'is-open' : ''}" id="section-card-unmatched" style="border-left: 3px solid #F59E0B;">
            <div class="catalog-section-header" onclick="AdminController.toggleSectionAccordion('unmatched')">
              <div class="catalog-section-header-left">
                <span class="section-order-badge section-unmatched-badge">📁</span>
                <span class="section-title">Outros / A Classificar</span>
                <span class="section-count-badge" style="background:#FEF3C7;color:#92400E;">${count} ${count === 1 ? 'procedimento' : 'procedimentos'}</span>
              </div>

              <div class="catalog-section-header-right">
                <button type="button" class="btn-section-arrow ${isExpanded ? 'open' : ''}" id="section-arrow-unmatched" onclick="event.stopPropagation(); AdminController.toggleSectionAccordion('unmatched')">
                  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" fill="none" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </button>
              </div>
            </div>

            <div class="catalog-section-body" id="section-body-unmatched" style="display:${isExpanded ? 'block' : 'none'};">
              <div class="catalog-unmatched-notice">
                ℹ️ Estes procedimentos estão sem uma seção cadastrada (ou a seção anterior foi removida). Clique em <strong>Editar</strong> em qualquer um para associá-lo a uma das seções ativas do seu catálogo.
              </div>
              <div class="catalog-services-list">
                ${unmatchedServices.map(s => this.renderServiceCardItem(s)).join('')}
              </div>
            </div>
          </div>
        `;
      }

      // If search query yielded 0 results across all sections
      if (query && html.trim() === '') {
        html = `
          <div class="catalog-empty-all" style="padding:32px 16px;">
            <h3>Nenhum procedimento encontrado</h3>
            <p>Não encontramos nenhum procedimento ou pacote com o termo "<strong>${this.catalogSearchQuery}</strong>".</p>
            <button type="button" class="btn btn-outline btn-sm" onclick="document.getElementById('catalog-search-input').value = ''; AdminController.catalogSearchQuery = ''; AdminController.renderUnifiedCatalog();">
              Limpar Busca
            </button>
          </div>
        `;
      }

      container.innerHTML = html;
    }

    renderServiceCardItem(s) {
      const isActive = s.active !== false;
      const rawDesc = (s.description || '')
        .replace(/\[(STAFF|ITEMS):[^\]]+\]/g, '')
        .replace(/[\r\n]+/g, ' ')
        .trim();

      let shortDesc = rawDesc;
      if (shortDesc.length > 75) {
        shortDesc = shortDesc.slice(0, 75).trim() + '...';
      }
      const allSrvCatalog = window.AppStore.getServices(false) || [];
      const includedNames = (s.isPackage && Array.isArray(s.includedServiceIds) && s.includedServiceIds.length > 0)
        ? s.includedServiceIds.map(id => allSrvCatalog.find(item => item.id === id)?.name).filter(Boolean)
        : [];
      const includedBadgeHtml = includedNames.length > 0
        ? `<div style="font-size:0.72rem;color:#065F46;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:6px;padding:2px 8px;margin-top:4px;display:inline-block;font-weight:600;">✨ Inclui: ${this.escapeHtml(includedNames.join(' + '))}</div>`
        : '';

      return `
        <div class="catalog-service-card ${isActive ? '' : 'is-paused'}">
          <div class="catalog-service-main">
            <img src="${s.image || (window.AppStore?.getDefaultServiceImage?.() || '/tenants/_default/assets/placeholder-service.svg')}" onerror="this.onerror=null; this.src=(window.AppStore?.getDefaultServiceImage?.() || '/tenants/_default/assets/placeholder-service.svg');" class="catalog-service-thumb" alt="${s.name}" />
            <div class="catalog-service-info">
              <div class="catalog-service-title-row">
                <span class="catalog-service-name">${s.name}</span>
                ${s.isPackage ? `<span class="package-badge">Pacote • ${(s.sessionsCount || 1) > 1 ? ((s.sessionsCount || 1) + ' Sessões') : 'Combo'}</span>` : ''}
                ${s.dateRangeEnabled ? `<span style="font-size:0.68rem;background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;padding:1px 6px;border-radius:4px;font-weight:600;">📅 ${this.formatShortDate(s.startDate)} a ${this.formatShortDate(s.endDate)}</span>` : ''}
                ${s.dateRangeEnabled && s.specialDaysEnabled ? `<span style="font-size:0.68rem;background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;padding:1px 6px;border-radius:4px;font-weight:600;">⭐ ${s.specialDaysMode === 'custom' ? 'Dias Especiais' : 'Seg a Seg'}</span>` : ''}
                ${s.advanceEnabled && s.advanceDays > 0 ? `<span style="font-size:0.68rem;background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;padding:1px 6px;border-radius:4px;font-weight:600;">⏱️ Até ${s.advanceDays}d</span>` : ''}
                ${s.maintenanceIntervalDays > 0 ? `<span style="font-size:0.68rem;background:#EFF6FF;color:#1E40AF;border:1px solid #BFDBFE;padding:1px 6px;border-radius:4px;font-weight:600;">🔄 Manutenção: ${s.maintenanceIntervalDays}d</span>` : ''}
                ${!isActive ? `<span class="badge badge-status-cancelled" style="font-size:0.68rem;padding:2px 7px;">Pausado</span>` : ''}
              </div>
              <div class="catalog-service-meta">
                <span class="catalog-service-duration">⏱️ ${s.duration} min</span>
                ${rawDesc ? `<span class="catalog-service-desc" title="${this.escapeHtml(rawDesc)}">• ${this.escapeHtml(shortDesc)}</span>` : ''}
              </div>
              ${includedBadgeHtml}
            </div>
          </div>

          <div class="catalog-service-actions">
            <span class="catalog-service-price">R$ ${Number(s.price || 0).toFixed(2).replace('.', ',')}</span>
            <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.toggleServiceActive('${s.id}', this)" title="${isActive ? 'Pausar no catálogo' : 'Ativar no catálogo'}">
              ${isActive ? 'Pausar' : 'Ativar'}
            </button>
            <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.editService('${s.id}')">
              Editar
            </button>
            <button type="button" class="btn btn-outline btn-sm" style="color:#DC2626;border-color:#FCA5A5;" onclick="AdminController.deleteService('${s.id}', this)">
              Excluir
            </button>
          </div>
        </div>
      `;
    }

    toggleAllSections() {
      const categories = window.AppStore.getCategories();
      const allOpen = categories.length > 0 && categories.every(c => this.expandedSectionIds.has(c.id));
      if (allOpen) {
        this.expandedSectionIds.clear();
      } else {
        categories.forEach(c => this.expandedSectionIds.add(c.id));
        this.expandedSectionIds.add('unmatched');
      }
      this.renderUnifiedCatalog();
    }

    escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    toggleSectionAccordion(catId) {
      if (this.expandedSectionIds.has(catId)) {
        this.expandedSectionIds.delete(catId);
      } else {
        this.expandedSectionIds.add(catId);
      }
      const card = document.getElementById(`section-card-${catId}`);
      const body = document.getElementById(`section-body-${catId}`);
      const arrow = document.getElementById(`section-arrow-${catId}`);
      if (card && body && arrow) {
        const isOpen = this.expandedSectionIds.has(catId);
        body.style.display = isOpen ? 'block' : 'none';
        if (isOpen) {
          card.classList.add('is-open');
          arrow.classList.add('open');
        } else {
          card.classList.remove('is-open');
          arrow.classList.remove('open');
        }
      } else {
        this.renderUnifiedCatalog();
      }
    }

    toggleSectionMenu(event, catId) {
      if (event) event.stopPropagation();
      const menu = document.getElementById(`section-dropdown-${catId}`);
      const trigger = document.getElementById(`section-menu-btn-${catId}`);
      const isAlreadyOpen = menu && menu.classList.contains('open');

      this.closeAllSectionMenus();

      if (!isAlreadyOpen && menu) {
        menu.classList.add('open');
        trigger?.classList.add('active');
        this.activeSectionMenuId = catId;
      }
    }

    closeAllSectionMenus() {
      document.querySelectorAll('.catalog-section-dropdown').forEach(m => m.classList.remove('open'));
      document.querySelectorAll('.btn-section-menu-trigger').forEach(b => b.classList.remove('active'));
      this.activeSectionMenuId = null;
    }

    openServiceModalForCategory(categoryNameRaw) {
      const categoryName = decodeURIComponent(categoryNameRaw);
      document.getElementById('service-create-form')?.reset();
      const idEl = document.getElementById('modal-srv-id');
      if (idEl) idEl.value = '';
      const titleEl = document.getElementById('service-modal-title');
      if (titleEl) titleEl.textContent = `Cadastrar em "${categoryName}"`;
      const activeEl = document.getElementById('modal-srv-active');
      if (activeEl) activeEl.value = 'true';
      const customWrap = document.getElementById('modal-srv-custom-image-wrap');
      if (customWrap) customWrap.style.display = 'none';
      this.uploadedServiceImageDataUrl = null;

      const payRuleEl = document.getElementById('modal-srv-payment-rule');
      if (payRuleEl) payRuleEl.value = 'inherit';
      const customDepCheck = document.getElementById('modal-srv-custom-deposit-enabled');
      if (customDepCheck) customDepCheck.checked = false;
      const customDepWrap = document.getElementById('modal-srv-custom-deposit-wrap');
      if (customDepWrap) customDepWrap.style.display = 'none';
      const customDepAmt = document.getElementById('modal-srv-custom-deposit-amount');
      if (customDepAmt) customDepAmt.value = '';

      const dateRangeCheck = document.getElementById('modal-srv-daterange-enabled');
      if (dateRangeCheck) dateRangeCheck.checked = false;
      const dateRangeWrap = document.getElementById('modal-srv-daterange-wrap');
      if (dateRangeWrap) dateRangeWrap.style.display = 'none';
      const startInput = document.getElementById('modal-srv-start-date');
      if (startInput) startInput.value = '';
      const endInput = document.getElementById('modal-srv-end-date');
      if (endInput) endInput.value = '';

      const advanceCheck = document.getElementById('modal-srv-advance-enabled');
      if (advanceCheck) advanceCheck.checked = false;
      const advanceWrap = document.getElementById('modal-srv-advance-wrap');
      if (advanceWrap) advanceWrap.style.display = 'none';
      const advanceDaysInput = document.getElementById('modal-srv-advance-days');
      if (advanceDaysInput) advanceDaysInput.value = '';

      document.getElementById('modal-package-fields').style.display = 'none';
      document.getElementById('modal-single-duration-field').style.display = 'block';

      this.populateServiceCategorySelect(categoryName);

      // Lock category select
      const catSelect = document.getElementById('modal-srv-category');
      if (catSelect) {
        catSelect.value = categoryName;
        catSelect.style.pointerEvents = 'none';
        catSelect.style.background = '#F1F5F9';
        catSelect.style.color = '#334155';
      }
      const hint = document.getElementById('modal-srv-category-hint');
      if (hint) {
        hint.style.display = 'block';
        hint.innerHTML = `🔒 Vinculado diretamente à seção <strong>${categoryName}</strong>`;
      }

      this.populateServiceStaffCheckboxes([]);
      if (window.openModal) {
        window.openModal('service-modal');
      } else {
        document.getElementById('service-modal')?.classList.add('active');
      }
    }

    populateServiceStaffCheckboxes(selectedIds = []) {
      if (!document.getElementById('modal-srv-id')?.value) {
        this.catalogPkgSelectedServiceIds = [];
        this.catalogPkgSearchQuery = '';
        const pkgSearchEl = document.getElementById('modal-srv-pkg-search');
        if (pkgSearchEl) pkgSearchEl.value = '';
        this.populateCatalogPackageChecklist('');
      }
      const box = document.getElementById('modal-srv-staff-checkboxes');
      if (!box) return;
      const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const selected = new Set((Array.isArray(selectedIds) ? selectedIds : []).map(String));
      const staff = (window.AppStore.getStaff() || []).filter(s => s.active !== false);

      if (staff.length === 0) {
        box.innerHTML = '<div style="font-size:0.78rem;color:var(--text-muted);padding:6px 0;">Nenhuma profissional cadastrada ainda. Cadastre em Configurações → Equipe.</div>';
        this.updateServiceStaffCountHint();
        return;
      }

      box.innerHTML = staff.map(s => `
        <label style="display:flex;align-items:center;gap:10px;cursor:pointer;padding:8px 10px;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:8px;min-height:44px;">
          <input type="checkbox" class="srv-staff-cb" value="${esc(s.id)}" ${selected.has(String(s.id)) ? 'checked' : ''} style="width:18px;height:18px;accent-color:#064E3B;flex-shrink:0;">
          <span style="width:10px;height:10px;border-radius:50%;background:${esc(s.color || '#1B3629')};flex-shrink:0;"></span>
          <span style="display:flex;flex-direction:column;min-width:0;">
            <span style="font-weight:600;font-size:0.84rem;color:#1E293B;">${esc(s.name)}</span>
            ${s.role ? `<span style="font-size:0.72rem;color:var(--text-muted);">${esc(s.role)}</span>` : ''}
          </span>
        </label>`).join('');

      box.querySelectorAll('.srv-staff-cb').forEach(cb => cb.addEventListener('change', () => this.updateServiceStaffCountHint()));
      this.updateServiceStaffCountHint();
    }

    updateServiceStaffCountHint() {
      const hint = document.getElementById('modal-srv-staff-count-hint');
      if (!hint) return;
      const total = document.querySelectorAll('#modal-srv-staff-checkboxes .srv-staff-cb').length;
      const checked = document.querySelectorAll('#modal-srv-staff-checkboxes .srv-staff-cb:checked').length;
      hint.textContent = (checked === 0 || checked === total) ? 'Todas' : checked + ' de ' + total;
    }

    getSelectedServiceStaffIds() {
      return Array.from(document.querySelectorAll('#modal-srv-staff-checkboxes .srv-staff-cb:checked')).map(cb => cb.value);
    }

    formatShortDate(dStr) {
      if (!dStr) return '';
      const parts = dStr.split('-');
      if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
      return dStr;
    }

    editService(id) {
      const srv = window.AppStore.getServices(false).find(s => s.id === id);
      if (!srv) return;

      this.uploadedServiceImageDataUrl = null;
      document.getElementById('modal-srv-id').value = srv.id;
      const titleEl = document.getElementById('service-modal-title');
      if (titleEl) titleEl.textContent = 'Editar Procedimento / Pacote';

      const typeEl = document.getElementById('modal-srv-type');
      const resolvedType = srv.isPackage ? 'package' : 'single';
      if (typeEl) typeEl.value = resolvedType;

      document.getElementById('modal-package-fields').style.display = srv.isPackage ? 'block' : 'none';
      document.getElementById('modal-single-duration-field').style.display = srv.isPackage ? 'none' : 'block';

      const activeEl = document.getElementById('modal-srv-active');
      if (activeEl) activeEl.value = srv.active !== false ? 'true' : 'false';

      document.getElementById('modal-srv-name').value = srv.name || '';
      this.populateServiceCategorySelect(srv.category || '');

      const catSelect = document.getElementById('modal-srv-category');
      if (catSelect) {
        catSelect.style.pointerEvents = 'auto';
        catSelect.style.background = '#FFFFFF';
        catSelect.style.color = 'inherit';
      }
      const hint = document.getElementById('modal-srv-category-hint');
      if (hint) {
        hint.style.display = 'none';
      }
      document.getElementById('modal-srv-price').value = srv.price || 0;
      document.getElementById('modal-srv-duration').value = srv.duration || 60;
      const maintInput = document.getElementById('modal-srv-maintenance-days');
      if (maintInput) maintInput.value = srv.maintenanceIntervalDays !== undefined ? srv.maintenanceIntervalDays : 20;
      document.getElementById('modal-srv-sessions').value = Math.max(1, Number(srv.sessionsCount) || 1);
      document.getElementById('modal-srv-pkg-duration').value = srv.duration || 60;
      document.getElementById('modal-srv-desc').value = srv.description || '';
      this.catalogPkgSelectedServiceIds = Array.isArray(srv.includedServiceIds) ? [...srv.includedServiceIds] : [];
      this.catalogPkgSearchQuery = '';
      const pkgSearchInput = document.getElementById('modal-srv-pkg-search');
      if (pkgSearchInput) pkgSearchInput.value = '';
      this.populateCatalogPackageChecklist(srv.id);

      const payRuleEl = document.getElementById('modal-srv-payment-rule');
      if (payRuleEl) payRuleEl.value = srv.paymentRule || 'inherit';

      const hasCustomDep = Boolean(Number(srv.customDepositAmount || 0) > 0);
      const customDepCheck = document.getElementById('modal-srv-custom-deposit-enabled');
      if (customDepCheck) customDepCheck.checked = hasCustomDep;

      const customDepWrap = document.getElementById('modal-srv-custom-deposit-wrap');
      if (customDepWrap) customDepWrap.style.display = hasCustomDep ? 'block' : 'none';

      const customDepTypeEl = document.getElementById('modal-srv-custom-deposit-type');
      if (customDepTypeEl) customDepTypeEl.value = srv.customDepositType || 'percentage';

      const customDepAmtEl = document.getElementById('modal-srv-custom-deposit-amount');
      if (customDepAmtEl) customDepAmtEl.value = hasCustomDep ? srv.customDepositAmount : '';

      const hasDateRange = Boolean(srv.dateRangeEnabled);
      const dateRangeCheck = document.getElementById('modal-srv-daterange-enabled');
      if (dateRangeCheck) dateRangeCheck.checked = hasDateRange;
      const dateRangeWrap = document.getElementById('modal-srv-daterange-wrap');
      if (dateRangeWrap) dateRangeWrap.style.display = hasDateRange ? 'block' : 'none';
      const startInput = document.getElementById('modal-srv-start-date');
      if (startInput) startInput.value = srv.startDate || '';
      const endInput = document.getElementById('modal-srv-end-date');
      if (endInput) endInput.value = srv.endDate || '';

      const hasSpecDays = Boolean(srv.specialDaysEnabled);
      const specDaysCheck = document.getElementById('modal-srv-specialdays-enabled');
      if (specDaysCheck) specDaysCheck.checked = hasSpecDays;
      const specDaysWrap = document.getElementById('modal-srv-specialdays-wrap');
      if (specDaysWrap) specDaysWrap.style.display = hasSpecDays ? 'block' : 'none';

      const sMode = srv.specialDaysMode || 'all';
      const sModeAllRadio = document.getElementById('modal-srv-specialdays-mode-all');
      const sModeCustomRadio = document.getElementById('modal-srv-specialdays-mode-custom');
      if (sMode === 'custom') {
        if (sModeCustomRadio) sModeCustomRadio.checked = true;
      } else {
        if (sModeAllRadio) sModeAllRadio.checked = true;
      }

      const specDaysListWrap = document.getElementById('modal-srv-specialdays-list-wrap');
      if (specDaysListWrap) specDaysListWrap.style.display = (hasSpecDays && sMode === 'custom') ? 'block' : 'none';

      const activeDowList = Array.isArray(srv.specialDaysList) && srv.specialDaysList.length > 0 ? srv.specialDaysList : [0, 1, 2, 3, 4, 5, 6];
      document.querySelectorAll('#modal-srv-specialdays-pills .specday-pill').forEach(p => {
        const d = parseInt(p.dataset.dow, 10);
        p.classList.toggle('active', activeDowList.includes(d));
      });

      const specStart = document.getElementById('modal-srv-specialdays-start');
      if (specStart) specStart.value = srv.specialDaysStart || '08:30';
      const specEnd = document.getElementById('modal-srv-specialdays-end');
      if (specEnd) specEnd.value = srv.specialDaysEnd || '19:00';

      const hasAdvance = Boolean(srv.advanceEnabled);
      const advanceCheck = document.getElementById('modal-srv-advance-enabled');
      if (advanceCheck) advanceCheck.checked = hasAdvance;
      const advanceWrap = document.getElementById('modal-srv-advance-wrap');
      if (advanceWrap) advanceWrap.style.display = hasAdvance ? 'block' : 'none';
      const advanceDaysInput = document.getElementById('modal-srv-advance-days');
      if (advanceDaysInput) advanceDaysInput.value = srv.advanceDays || '';

      const imgSelect = document.getElementById('modal-srv-image');
      const customWrap = document.getElementById('modal-srv-custom-image-wrap');
      const urlInput = document.getElementById('modal-srv-image-url');
      const presetOptions = Array.from(imgSelect?.options || []).map(o => o.value);
      if (srv.image && presetOptions.includes(srv.image)) {
        if (imgSelect) imgSelect.value = srv.image;
        if (customWrap) customWrap.style.display = 'none';
      } else {
        if (imgSelect) imgSelect.value = 'custom';
        if (customWrap) customWrap.style.display = 'block';
        if (urlInput) urlInput.value = srv.image || '';
      }

      this.populateServiceStaffCheckboxes(srv.assignedStaffIds);
      if (window.openModal) {
        window.openModal('service-modal');
      } else {
        document.getElementById('service-modal')?.classList.add('active');
      }
    }

    async toggleServiceActive(id, btnEl = null) {
      const srv = window.AppStore.getServices(false).find(s => s.id === id);
      if (!srv) return;
      const newActive = srv.active === false;
      const prevHtml = btnEl ? btnEl.innerHTML : '';
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.innerHTML = newActive ? 'Ativando...' : 'Pausando...';
      }
      try {
        await window.AppStore.updateService(id, { active: newActive });
        window.AppRouter.showToast(newActive ? `"${srv.name}" ativado no catálogo!` : `"${srv.name}" pausado no catálogo.`);
        this.renderServicesList();
      } catch (err) {
        window.AppRouter.showToast(err.message || 'Erro ao atualizar status do procedimento.', 'error');
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.innerHTML = prevHtml;
        }
      }
    }

    openRescheduleModal(id) {
      const apt = window.AppStore.getAppointments().find(a => a.id === id);
      if (!apt) return;

      document.getElementById('appointment-details-modal')?.classList.remove('active');
      document.getElementById('resched-apt-id').value = apt.id;
      document.getElementById('resched-client-name').value = apt.clientName || '';
      document.getElementById('resched-client-phone').value = apt.clientPhone || '';
      document.getElementById('resched-date').value = apt.date || this.selectedDate;
      document.getElementById('resched-time').value = apt.time || '10:00';
      document.getElementById('resched-price').value = apt.totalPrice || apt.servicePrice || 0;
      document.getElementById('resched-notes').value = apt.notes || '';
      const allAptSvcIds = [apt.serviceId, ...((apt.addons || []).map(a => a && a.id))].filter(Boolean);
      this.populateStaffSelect('resched-staff-select', apt.staffId || '', allAptSvcIds);

      document.getElementById('reschedule-modal')?.classList.add('active');
    }

    async handleRescheduleSubmit() {
      const id = document.getElementById('resched-apt-id')?.value;
      if (!id) return;

      const clientName = document.getElementById('resched-client-name').value.trim();
      const clientPhone = document.getElementById('resched-client-phone').value.trim();
      const date = document.getElementById('resched-date').value;
      const time = document.getElementById('resched-time').value;
      const totalPrice = parseFloat(document.getElementById('resched-price').value) || 0;
      const notes = document.getElementById('resched-notes').value.trim();

      const staffSelect = document.getElementById('resched-staff-select');
      const staffId = staffSelect?.value || '';
      const staffName = staffSelect?.options[staffSelect.selectedIndex]?.dataset.name || 'Profissional';

      try {
        await window.AppStore.updateAppointment(id, {
          clientName,
          clientPhone,
          date,
          time,
          staffId,
          staffName,
          totalPrice,
          notes
        });
      } catch (err) {
        window.AppRouter.showToast(err.message || 'Não foi possível salvar a alteração do agendamento.', 'error');
        return;
      }

      document.getElementById('reschedule-modal')?.classList.remove('active');
      window.AppRouter.showToast('Agendamento atualizado com sucesso!');
      this.selectedDate = date;
      this.renderAgenda();
      this.renderClientsCRM();
      this.renderAppointmentsList();
      this.renderKPIs();
    }

    openAppointmentDetails(id) {
      const apt = window.AppStore.getAppointments().find(a => a.id === id);
      if (!apt) {
        window.AppRouter.showToast('Agendamento não encontrado');
        return;
      }

      const modal = document.getElementById('appointment-details-modal');
      const nameEl = document.getElementById('apt-modal-client-name');
      const codeEl = document.getElementById('apt-modal-code');
      const bodyEl = document.getElementById('apt-modal-body');
      const footerEl = document.getElementById('apt-modal-footer');

      if (!modal) return;

      if (nameEl) nameEl.textContent = apt.clientName || 'Cliente';
      if (codeEl) codeEl.textContent = `Código #${apt.id} • ${apt.date} às ${apt.time}h`;

      const cleanPhone = (apt.clientPhone || '').replace(/\D/g, '');
      const fullPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
      const studioName = window.AppStore.getSettings()?.studioName || 'Studio';
      const waMsg = encodeURIComponent(`Olá ${apt.clientName}! Aqui é da equipe ${studioName} referente ao seu agendamento de ${apt.serviceName} no dia ${apt.date} às ${apt.time}h.`);
      const waLink = `https://api.whatsapp.com/send?phone=${fullPhone}&text=${waMsg}`;

      const isPending = apt.status === 'pending_pix';
      const isPendingApproval = apt.status === 'pending_approval';
      const isConfirmed = apt.status === 'confirmed';
      const isCompleted = apt.status === 'completed';
      const hasPaidPix = apt.pixStatus === 'paid' && Number(apt.pixDepositAmount || 0) > 0;
      const paidPixFmt = Number(apt.pixDepositAmount || 0).toFixed(2).replace('.', ',');

      let statusLabel = 'Confirmado';
      let statusClass = 'badge-confirmed';
      if (isPendingApproval) {
        statusLabel = hasPaidPix ? '⏳ Em Análise • ✓ PIX Pago' : '⏳ Em Análise (Aguardando Aprovação)';
        statusClass = 'badge-pending';
      } else if (isPending) {
        statusLabel = 'Aguardando Aprovação do Sinal Pix';
        statusClass = 'badge-pending';
      } else if (isCompleted) {
        statusLabel = 'Atendimento Concluído';
        statusClass = 'badge-completed';
      } else if (apt.status === 'rejected') {
        statusLabel = 'Não Aceito';
        statusClass = 'badge-cancelled';
      } else if (apt.status === 'cancelled') {
        statusLabel = 'Cancelado';
        statusClass = 'badge-cancelled';
      }

      const addonsText = (apt.addons && apt.addons.length > 0)
        ? apt.addons.map(a => `${a.name} (+R$ ${Number(a.price || 0).toFixed(2).replace('.', ',')})`).join(', ')
        : 'Nenhum adicional';

      if (bodyEl) {
        bodyEl.innerHTML = `
          <div style="background:var(--bg-subtle);border:1px solid var(--border-light);border-radius:8px;padding:14px;margin-bottom:14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
              <span class="badge ${statusClass}" style="font-size:0.75rem;padding:4px 10px;">${statusLabel}</span>
              <span style="font-size:0.8rem;color:var(--text-muted);font-weight:600;">${apt.duration || 60} min de atendimento</span>
            </div>

            <div style="margin-bottom:14px;">
              <a href="${waLink}" target="_blank" class="btn btn-outline btn-block" style="background:#F0FDF4;border-color:#BBF7D0;color:#15803D;display:flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;font-weight:600;padding:10px 14px;border-radius:6px;">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" style="width:18px;height:18px;stroke-width:2;"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                Conversar no WhatsApp (${apt.clientPhone || 'Sem número'})
              </a>
            </div>

            <div style="display:grid;grid-template-columns:1fr;gap:10px;font-size:0.84rem;">
              <div>
                <span style="color:var(--text-muted);display:block;font-size:0.72rem;text-transform:uppercase;letter-spacing:0.5px;">Procedimento Marcado</span>
                <strong style="color:var(--text-main);font-size:0.95rem;">${apt.serviceName}</strong>
              </div>

              <div>
                <span style="color:var(--text-muted);display:block;font-size:0.72rem;text-transform:uppercase;letter-spacing:0.5px;">Profissional</span>
                <span style="color:var(--text-main);font-weight:600;">${apt.staffName || 'Profissional'}</span>
              </div>

              ${(apt.addons && apt.addons.length > 0) ? `
              <div>
                <span style="color:var(--text-muted);display:block;font-size:0.72rem;text-transform:uppercase;letter-spacing:0.5px;">Procedimentos Extras</span>
                <span style="color:var(--text-main);">${addonsText}</span>
              </div>
              ` : ''}

              <div style="display:flex;gap:16px;flex-wrap:wrap;background:#FFFFFF;border:1px solid var(--border-light);border-radius:6px;padding:10px 12px;">
                <div>
                  <span style="color:var(--text-muted);display:block;font-size:0.72rem;text-transform:uppercase;letter-spacing:0.5px;">Valor Total</span>
                  <strong style="color:var(--color-brand);font-size:1.05rem;">R$ ${(apt.totalPrice || 0).toFixed(2).replace('.', ',')}</strong>
                </div>
                <div>
                  <span style="color:var(--text-muted);display:block;font-size:0.72rem;text-transform:uppercase;letter-spacing:0.5px;">Forma de Pagamento</span>
                  <strong style="color:var(--text-main);font-size:0.90rem;">
                    ${apt.chosenPaymentMode === 'salon' || apt.pixStatus === 'waived'
                      ? '📍 Pagar no Salão (0% adiantado)'
                      : (apt.chosenPaymentMode === 'full' || (apt.pixDepositAmount >= apt.totalPrice)
                        ? `✓ 100% Quitado PIX (${apt.pixStatus === 'paid' ? 'Pago' : 'Pendente'})`
                        : `💳 Sinal: R$ ${(apt.pixDepositAmount || 0).toFixed(2).replace('.', ',')} (${apt.pixStatus === 'paid' ? 'Pago' : 'Pendente'}) • Restante no Salão`
                      )
                    }
                  </strong>
                </div>
              </div>

              <div>
                <span style="color:var(--text-muted);display:block;font-size:0.72rem;text-transform:uppercase;letter-spacing:0.5px;">Observações</span>
                <span style="color:var(--text-main);">${apt.notes || 'Nenhuma observação informada.'}</span>
              </div>
              ${apt.status === 'rejected' && apt.rejectionReason ? `
              <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:6px;padding:8px 10px;">
                <span style="color:#991B1B;display:block;font-size:0.72rem;text-transform:uppercase;letter-spacing:0.5px;font-weight:700;">Motivo da recusa</span>
                <span style="color:#7F1D1D;">${this.escapeHtml(apt.rejectionReason)}</span>
              </div>
              ` : ''}
              ${apt.status === 'rejected' && hasPaidPix ? `
              <div style="background:${apt.pixRefunded ? '#F0FDF4' : '#FEF2F2'};border:1px solid ${apt.pixRefunded ? '#BBF7D0' : '#FECACA'};border-radius:6px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <div style="font-size:0.8rem;color:${apt.pixRefunded ? '#166534' : '#991B1B'};">
                  <strong>${apt.pixRefunded ? '✓ PIX devolvido/estornado' : '⚠️ Devolução de PIX pendente'}</strong>
                  <div style="font-size:0.74rem;margin-top:2px;">Valor pago pela cliente: R$ ${paidPixFmt}</div>
                </div>
                <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.togglePixRefunded('${apt.id}', ${!apt.pixRefunded})">
                  ${apt.pixRefunded ? 'Desfazer devolvido' : 'Marcar como devolvido'}
                </button>
              </div>
              ` : ''}
            </div>
          </div>
        `;
      }

      if (footerEl) {
        footerEl.innerHTML = `
          ${isPendingApproval ? `
            <button type="button" class="btn btn-primary btn-block" style="background:#15803D;border-color:#15803D;" onclick="AdminController.approvePendingAppointmentAndClose('${apt.id}', this)">
              ✓ Aceitar Agendamento &amp; Avisar no WhatsApp
            </button>
            <button type="button" class="btn btn-outline btn-block" style="color:#DC2626;border-color:#FCA5A5;background:#FEF2F2;" onclick="AdminController.openRejectModal('${apt.id}')">
              ✕ Não Aceitar Agendamento
            </button>
          ` : ''}
          ${apt.status === 'pending_package_approval' ? `
            <button type="button" class="btn btn-primary btn-block" style="background:#6D28D9;border-color:#6D28D9;" onclick="AdminController.approvePackageSessionAndClose('${apt.id}')">
              🎟️ Aprovar Sessão do Pacote &amp; Confirmar
            </button>
          ` : ''}
          ${isPending ? `
            <button type="button" class="btn btn-primary btn-block" onclick="AdminController.approvePixAndClose('${apt.id}')">
              ✓ Aprovar Sinal Pix & Confirmar
            </button>
          ` : ''}
          ${isConfirmed ? `
            <button type="button" class="btn btn-primary btn-block" style="background:#15803D;" onclick="AdminController.completeAppointmentAndClose('${apt.id}')">
              ✓ Finalizar Atendimento (Concluir)
            </button>
          ` : ''}
          <button type="button" class="btn btn-outline btn-block" onclick="AdminController.openRescheduleModal('${apt.id}')">
            📅 Reagendar / Editar Horário ou Dados
          </button>
          ${(!isCompleted && apt.status !== 'cancelled' && apt.status !== 'rejected') ? `
            <button type="button" class="btn btn-outline btn-block" style="color:#DC2626;border-color:#FCA5A5;" onclick="AdminController.cancelAppointmentAndClose('${apt.id}')">
              Cancelar Horário & Liberar Vaga
            </button>
          ` : ''}
          <button type="button" class="btn btn-outline btn-block" style="color:#991B1B;border-color:#FECACA;font-size:0.76rem;" onclick="AdminController.deleteAppointmentAndClose('${apt.id}')">
            🗑️ Excluir Registro Permanentemente
          </button>
          <button type="button" class="btn btn-outline btn-block modal-close">
            Fechar
          </button>
        `;

        footerEl.querySelectorAll('.modal-close').forEach(b => {
          b.addEventListener('click', () => modal.classList.remove('active'));
        });
      }

      modal.classList.add('active');
    }

    async approvePixAndClose(id) {
      await this.approvePix(id);
      document.getElementById('appointment-details-modal')?.classList.remove('active');
    }

    async approvePendingAppointmentAndClose(id, btnEl = null) {
      await this.approvePendingAppointment(id, btnEl);
      document.getElementById('appointment-details-modal')?.classList.remove('active');
    }

    async approvePendingAppointment(id, btnEl = null) {
      const prevHtml = btnEl ? btnEl.innerHTML : '';
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.innerHTML = 'Aceitando...';
      }
      try {
        await window.AppStore.approveAppointment(id);
        window.AppRouter.showToast('Agendamento aceito! Mensagem de confirmação enviada no WhatsApp.');
        this.renderDashboardHome();
        this.renderAgenda();
        this.renderClientsCRM();
        this.renderAppointmentsList();
        this.renderKPIs();
      } catch (err) {
        window.AppRouter.showToast((err && err.message) ? err.message : 'Erro ao aceitar agendamento.');
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.innerHTML = prevHtml;
        }
      }
    }

    openRejectModal(id) {
      const apt = window.AppStore.getAppointments().find(a => a.id === id);
      if (!apt) return;

      const modal = document.getElementById('reject-appointment-modal');
      if (!modal) return;

      const idEl = document.getElementById('reject-apt-id');
      const sumEl = document.getElementById('reject-modal-apt-summary');
      const inputEl = document.getElementById('reject-reason-input');
      const blockEl = document.getElementById('reject-block-slot');
      const refundBoxEl = document.getElementById('reject-pix-refund-box');
      const refundAlertEl = document.getElementById('reject-pix-refund-alert');
      const refundCheckEl = document.getElementById('reject-mark-pix-refunded');

      if (idEl) idEl.value = id;
      if (sumEl) {
        const dateFmt = this.formatBrazilianDate(apt.date, apt.time);
        sumEl.textContent = `${apt.clientName || 'Cliente'} • ${apt.serviceName || 'Procedimento'} • ${dateFmt}`;
      }
      if (inputEl) inputEl.value = '';
      if (blockEl) blockEl.checked = false;

      const hasPaidPix = apt.pixStatus === 'paid' && Number(apt.pixDepositAmount || 0) > 0;
      if (refundBoxEl) {
        refundBoxEl.style.display = hasPaidPix ? 'block' : 'none';
      }
      if (refundAlertEl && hasPaidPix) {
        const paidStr = Number(apt.pixDepositAmount || 0).toFixed(2).replace('.', ',');
        refundAlertEl.innerHTML = `⚠️ <strong>Esta cliente já pagou R$ ${paidStr} via PIX.</strong> Lembre-se de realizar a devolução/estorno do valor para a cliente.`;
      }
      if (refundCheckEl) {
        refundCheckEl.checked = hasPaidPix;
      }

      modal.querySelectorAll('.reject-preset-btn').forEach(b => b.classList.remove('active'));
      modal.querySelectorAll('.modal-close').forEach(b => {
        if (!b._rejectBound) {
          b._rejectBound = true;
          b.addEventListener('click', () => modal.classList.remove('active'));
        }
      });

      modal.classList.add('active');
    }

    selectRejectPreset(btnEl) {
      if (!btnEl) return;
      const reason = btnEl.dataset.reason || '';
      const modal = document.getElementById('reject-appointment-modal');
      const inputEl = document.getElementById('reject-reason-input');

      const wasActive = btnEl.classList.contains('active');
      if (modal) {
        modal.querySelectorAll('.reject-preset-btn').forEach(b => b.classList.remove('active'));
      }
      if (wasActive) {
        if (inputEl && inputEl.value.trim() === reason) inputEl.value = '';
      } else {
        btnEl.classList.add('active');
        if (inputEl) inputEl.value = reason;
      }
    }

    onRejectReasonInput() {
      const inputEl = document.getElementById('reject-reason-input');
      const modal = document.getElementById('reject-appointment-modal');
      if (!inputEl || !modal) return;
      const current = inputEl.value.trim();
      modal.querySelectorAll('.reject-preset-btn').forEach(b => {
        b.classList.toggle('active', (b.dataset.reason || '') === current);
      });
    }

    async confirmRejectAppointment() {
      const id = document.getElementById('reject-apt-id')?.value || '';
      if (!id) return;
      const reason = (document.getElementById('reject-reason-input')?.value || '').trim();
      const blockSlot = Boolean(document.getElementById('reject-block-slot')?.checked);
      const refundBoxEl = document.getElementById('reject-pix-refund-box');
      const markPixRefunded = Boolean(refundBoxEl && refundBoxEl.style.display !== 'none' && document.getElementById('reject-mark-pix-refunded')?.checked);
      const btn = document.getElementById('btn-confirm-reject-apt');
      const prevText = btn ? btn.innerHTML : '';

      if (btn) {
        btn.disabled = true;
        btn.innerHTML = 'Enviando aviso...';
      }

      try {
        await window.AppStore.rejectAppointment(id, { reason, blockSlot, markPixRefunded });
        document.getElementById('reject-appointment-modal')?.classList.remove('active');
        document.getElementById('appointment-details-modal')?.classList.remove('active');
        window.AppRouter.showToast(
          blockSlot
            ? 'Agendamento recusado, horário bloqueado e cliente avisada no WhatsApp.'
            : 'Agendamento recusado e cliente avisada no WhatsApp.'
        );
        this.renderDashboardHome();
        this.renderAgenda();
        this.renderClientsCRM();
        this.renderAppointmentsList();
        this.renderKPIs();
      } catch (err) {
        window.AppRouter.showToast((err && err.message) ? err.message : 'Erro ao recusar agendamento.');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = prevText;
        }
      }
    }

    async togglePixRefunded(id, refunded) {
      try {
        await window.AppStore.markAppointmentPixRefunded(id, refunded);
        window.AppRouter.showToast(refunded ? 'PIX marcado como devolvido/estornado.' : 'Marcação de devolução removida.');
        this.openAppointmentDetails(id);
        this.renderDashboardHome();
        this.renderKPIs();
      } catch (err) {
        window.AppRouter.showToast((err && err.message) ? err.message : 'Erro ao atualizar status de devolução.');
      }
    }

    async completeAppointmentAndClose(id) {
      await this.completeAppointment(id);
      document.getElementById('appointment-details-modal')?.classList.remove('active');
    }

    async cancelAppointmentAndClose(id) {
      const modal = document.getElementById('appointment-details-modal');
      if (confirm('Cancelar este agendamento e liberar o horário na agenda?')) {
        await window.AppStore.updateAppointmentStatus(id, 'cancelled');
        window.AppRouter.showToast('Horário cancelado e liberado.');
        modal?.classList.remove('active');
        this.renderAgenda();
        this.renderClientsCRM();
        this.renderAppointmentsList();
        this.renderKPIs();
      }
    }

    async deleteAppointmentAndClose(id) {
      const modal = document.getElementById('appointment-details-modal');
      if (confirm('Deseja excluir permanentemente este registro de agendamento?')) {
        await window.AppStore.deleteAppointment(id);
        window.AppRouter.showToast('Agendamento excluído permanentemente.');
        modal?.classList.remove('active');
        this.renderAgenda();
        this.renderClientsCRM();
        this.renderAppointmentsList();
        this.renderKPIs();
      }
    }

    async approvePix(id) {
      await window.AppStore.updateAppointmentStatus(id, 'confirmed', 'paid');
      window.AppRouter.showToast('Sinal aprovado. Agendamento confirmado.');
      this.renderAgenda();
      this.renderClientsCRM();
      this.renderAppointmentsList();
      this.renderKPIs();
    }

    async completeAppointment(id) {
      await window.AppStore.updateAppointmentStatus(id, 'completed', 'paid');
      window.AppRouter.showToast('Atendimento finalizado.');
      this.renderAgenda();
      this.renderClientsCRM();
      this.renderAppointmentsList();
      this.renderKPIs();
    }

    async cancelAppointment(id) {
      if (confirm('Cancelar este agendamento e liberar o horário na agenda?')) {
        await window.AppStore.updateAppointmentStatus(id, 'cancelled');
        window.AppRouter.showToast('Horário cancelado e liberado.');
        this.renderAgenda();
        this.renderClientsCRM();
        this.renderAppointmentsList();
        this.renderKPIs();
      }
    }

    async deleteService(id, btnEl = null) {
      if (confirm('Excluir este procedimento ou pacote?')) {
        const prevHtml = btnEl ? btnEl.innerHTML : '';
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.innerHTML = 'Excluindo...';
        }
        try {
          await window.AppStore.deleteService(id);
          window.AppRouter.showToast('Item removido do catálogo.');
          this.renderServicesList();
        } catch (err) {
          window.AppRouter.showToast(err.message || 'Erro ao excluir procedimento.', 'error');
          if (btnEl) {
            btnEl.disabled = false;
            btnEl.innerHTML = prevHtml;
          }
        }
      }
    }

    async approvePackageSessionAndClose(id) {
      await this.approvePackageSession(id);
      document.getElementById('appointment-details-modal')?.classList.remove('active');
    }

    async approvePackageSession(id) {
      const apt = window.AppStore.getAppointments().find(a => a.id === id);
      if (!apt) return;
      if (apt.clientPackageId) {
        await window.AppStore.consumePackageSession(apt.clientPackageId, apt.id, {
          serviceName: apt.serviceName,
          date: apt.date,
          time: apt.time
        });
      }
      await window.AppStore.updateAppointmentStatus(id, 'confirmed', 'paid');
      window.AppRouter.showToast('Sessão aprovada e abatida do pacote da cliente!');
      this.renderAgenda();
      this.renderClientsCRM();
      this.renderAppointmentsList();
      this.renderKPIs();
      if (this.activeTab === 'clientPackages') this.renderClientPackages();
    }

    // =========================================================================
    // PACOTES DE CLIENTES & CARTEIRA DE SESSÕES
    // =========================================================================
    renderClientPackages() {
      const container = document.getElementById('admin-client-packages-container');
      const countEl = document.getElementById('admin-client-packages-count');
      if (!container) return;

      let list = window.AppStore.getClientPackages();

      if (this.clientPackagesSearchQuery) {
        const q = this.clientPackagesSearchQuery;
        list = list.filter(pkg =>
          (pkg.clientName || '').toLowerCase().includes(q) ||
          (pkg.clientPhone || '').includes(q) ||
          (pkg.packageName || '').toLowerCase().includes(q)
        );
      }

      if (countEl) {
        const activeCount = list.filter(p => p.status === 'active' && p.remainingSessions > 0).length;
        countEl.textContent = `${activeCount} pacote${activeCount === 1 ? '' : 's'} ativo${activeCount === 1 ? '' : 's'}`;
      }

      if (list.length === 0) {
        container.innerHTML = `
          <div style="padding:40px 16px;text-align:center;background:#FFFFFF;border:1px solid #F1F5F9;border-radius:12px;">
            <div style="font-size:2rem;margin-bottom:8px;">🎟️</div>
            <strong style="color:var(--text-main);font-size:0.95rem;display:block;">Nenhum pacote cadastrado ou encontrado</strong>
            <p style="font-size:0.78rem;color:var(--text-muted);margin:4px 0 16px 0;">Atribua pacotes promocionais para suas clientes acompanharem saldos de manutenções.</p>
            <button type="button" class="btn btn-primary btn-sm" onclick="AdminController.openCreateClientPackageModal()">
              + Atribuir Primeiro Pacote
            </button>
          </div>
        `;
        return;
      }

      container.innerHTML = list.map(pkg => {
        const total = pkg.totalSessions || 4;
        const used = pkg.usedSessions || 0;
        const remaining = Math.max(0, total - used);
        const isActive = pkg.status === 'active' && remaining > 0;
        const statusBadge = isActive
          ? `<span class="badge" style="background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;font-size:0.7rem;font-weight:700;">ATIVO (${remaining} LIVRES)</span>`
          : `<span class="badge" style="background:#F1F5F9;color:#64748B;font-size:0.7rem;">CONCLUÍDO</span>`;

        let dotsHtml = '';
        for (let i = 0; i < total; i++) {
          if (i < used) {
            dotsHtml += `<span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#10B981;margin-right:4px;" title="Sessão ${i+1}: Realizada"></span>`;
          } else {
            dotsHtml += `<span style="display:inline-block;width:12px;height:12px;border-radius:50%;border:2px solid #CBD5E1;background:#FFF;margin-right:4px;" title="Sessão ${i+1}: Disponível"></span>`;
          }
        }

        const historyItems = (pkg.history || []).map(h => `
          <div style="font-size:0.72rem;color:var(--text-muted);padding:3px 0;border-bottom:1px dashed #E2E8F0;display:flex;justify-content:space-between;">
            <span>${h.serviceName || 'Sessão'} • ${h.date} ${h.time ? 'às ' + h.time + 'h' : ''}</span>
            <span style="color:#059669;font-weight:600;">Utilizada ✓</span>
          </div>
        `).join('');

        return `
          <div class="appointment-row" style="background:#FFF;border-radius:12px;border:1px solid #E2E8F0;padding:16px;margin-bottom:12px;box-shadow:0 1px 3px rgba(0,0,0,0.03);">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
              <div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:0.98rem;color:var(--color-forest,#0B2820);">${pkg.clientName}</strong>
                  ${statusBadge}
                </div>
                <div style="font-size:0.82rem;color:var(--text-muted);margin-top:2px;">
                  WhatsApp: <strong>${pkg.clientPhoneFormatted || pkg.clientPhone}</strong> • Pacote: <strong style="color:var(--color-brand);">${pkg.packageName}</strong>
                </div>
                <div style="font-size:0.74rem;color:#94A3B8;margin-top:1px;">
                  Criado em: ${pkg.createdAt || 'Recente'} • Validade: ${pkg.expiresAt || 'Sem expiração'}
                </div>
              </div>

              <div style="text-align:right;">
                <div style="font-size:1.35rem;font-weight:800;color:${remaining > 0 ? '#059669' : '#64748B'};">${remaining}</div>
                <div style="font-size:0.68rem;text-transform:uppercase;color:var(--text-muted);font-weight:600;">Restantes</div>
              </div>
            </div>

            <div style="margin:12px 0 8px 0;background:#F8FAFC;padding:10px 12px;border-radius:8px;">
              <div style="display:flex;align-items:center;justify-content:space-between;font-size:0.75rem;color:var(--text-muted);margin-bottom:6px;">
                <span>Progresso das Sessões:</span>
                <strong>${used} de ${total} sessões utilizadas</strong>
              </div>
              <div style="display:flex;align-items:center;">${dotsHtml}</div>
            </div>

            ${historyItems ? `
              <details style="margin:8px 0;font-size:0.76rem;color:var(--text-muted);">
                <summary style="cursor:pointer;color:var(--color-brand);font-weight:600;">Ver histórico de ${pkg.history.length} sessões</summary>
                <div style="margin-top:6px;padding:8px;background:#F8FAFC;border-radius:6px;">
                  ${historyItems}
                </div>
              </details>
            ` : ''}

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px;padding-top:10px;border-top:1px solid #F1F5F9;">
              <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.openWhatsApp('${pkg.clientPhoneFormatted || pkg.clientPhone}', '${pkg.clientName}', '${pkg.packageName}')">
                📲 WhatsApp
              </button>
              <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.adjustClientPackageSessions('${pkg.id}', -1)" title="Dar baixa manual em 1 sessão">
                -1 Baixar Sessão
              </button>
              <button type="button" class="btn btn-outline btn-sm" onclick="AdminController.adjustClientPackageSessions('${pkg.id}', 1)" title="Adicionar 1 sessão de crédito">
                +1 Sessão Bônus
              </button>
              <button type="button" class="btn btn-outline btn-sm" style="color:#DC2626;border-color:#FCA5A5;margin-left:auto;" onclick="AdminController.deleteClientPackageConfirm('${pkg.id}')">
                Excluir
              </button>
            </div>
          </div>
        `;
      }).join('');
    }

    populateCatalogPackageChecklist(editingServiceId = '') {
      const checklistEl = document.getElementById('modal-srv-pkg-checklist');
      const summaryEl = document.getElementById('modal-srv-pkg-summary');
      const clearBtn = document.getElementById('modal-srv-pkg-clear-btn');
      if (!checklistEl) return;

      if (!Array.isArray(this.catalogPkgSelectedServiceIds)) {
        this.catalogPkgSelectedServiceIds = [];
      }
      const selectedIds = this.catalogPkgSelectedServiceIds;
      const allServices = (window.AppStore.getServices(false) || []).filter(s => !s.isAddon && s.id !== editingServiceId);
      const selectedServices = selectedIds.map(id => allServices.find(s => s.id === id)).filter(Boolean);

      if (clearBtn) clearBtn.style.display = selectedIds.length > 0 ? 'inline-block' : 'none';

      const query = (this.catalogPkgSearchQuery || '').toLowerCase();
      const filtered = query
        ? allServices.filter(s =>
            (s.name || '').toLowerCase().includes(query) ||
            (s.category || '').toLowerCase().includes(query)
          )
        : allServices;

      if (filtered.length === 0) {
        checklistEl.innerHTML = `
          <div style="padding:16px 12px;text-align:center;font-size:0.78rem;color:#64748B;">
            Nenhum procedimento encontrado para esta busca.
          </div>
        `;
      } else {
        const grouped = new Map();
        filtered.forEach(s => {
          const cat = (s.category || 'Outros').trim();
          if (!grouped.has(cat)) grouped.set(cat, []);
          grouped.get(cat).push(s);
        });

        let html = '';
        for (const [catName, list] of grouped.entries()) {
          html += `<div class="pkg-svc-cat-header">${this.escapeHtml(catName)}</div>`;
          list.forEach(s => {
            const isSel = selectedIds.includes(s.id);
            const dur = parseInt(s.duration, 10) || 60;
            const durTxt = dur >= 60 ? (dur % 60 ? `${Math.floor(dur / 60)}h${dur % 60}` : `${Math.floor(dur / 60)}h`) : `${dur}min`;
            const labelName = s.isPackage ? `[Pacote] ${s.name}` : s.name;

            html += `
              <div class="pkg-svc-item ${isSel ? 'is-selected' : ''}" data-pkg-catalog-svc-id="${s.id}">
                <div class="pkg-svc-left">
                  <span class="pkg-svc-check">${isSel ? '✓' : ''}</span>
                  <div class="pkg-svc-info">
                    <span class="pkg-svc-name">${this.escapeHtml(labelName)}</span>
                    <span class="pkg-svc-meta">⏱️ ${durTxt}</span>
                  </div>
                </div>
                <span class="pkg-svc-price">R$ ${(Number(s.price) || 0).toFixed(2).replace('.', ',')}</span>
              </div>
            `;
          });
        }
        checklistEl.innerHTML = html;

        checklistEl.querySelectorAll('.pkg-svc-item').forEach(row => {
          row.addEventListener('click', () => {
            const svcId = row.dataset.pkgCatalogSvcId;
            const idx = this.catalogPkgSelectedServiceIds.indexOf(svcId);
            if (idx >= 0) {
              this.catalogPkgSelectedServiceIds.splice(idx, 1);
            } else {
              this.catalogPkgSelectedServiceIds.push(svcId);
            }
            this.populateCatalogPackageChecklist(editingServiceId);

            // Atualiza duração somada automaticamente ao selecionar procedimentos
            const currentSelected = this.catalogPkgSelectedServiceIds
              .map(id => allServices.find(s => s.id === id))
              .filter(Boolean);
            if (currentSelected.length > 0) {
              const totalDur = currentSelected.reduce((acc, s) => acc + (parseInt(s.duration, 10) || 60), 0);
              const pkgDurInput = document.getElementById('modal-srv-pkg-duration');
              if (pkgDurInput) pkgDurInput.value = totalDur;

              const descInput = document.getElementById('modal-srv-desc');
              if (descInput && (!descInput.value.trim() || descInput.value.startsWith('Pacote inclui:'))) {
                descInput.value = 'Pacote inclui: ' + currentSelected.map(s => s.name).join(' + ');
              }
            }
          });
        });
      }

      if (summaryEl) {
        if (selectedServices.length === 0) {
          summaryEl.className = 'pkg-services-summary';
          summaryEl.innerHTML = '<span>Toque nos procedimentos acima para incluir 1 ou mais serviços no pacote</span>';
        } else {
          const totalDur = selectedServices.reduce((acc, s) => acc + (parseInt(s.duration, 10) || 60), 0);
          const totalPrice = selectedServices.reduce((acc, s) => acc + (parseFloat(s.price) || 0), 0);
          const h = Math.floor(totalDur / 60);
          const m = totalDur % 60;
          const durFormatted = h > 0 ? (m > 0 ? `${h}h${m}min` : `${h}h`) : `${m}min`;
          summaryEl.className = 'pkg-services-summary has-selection';
          summaryEl.innerHTML = `
            <span>✓ ${selectedServices.length} serviço${selectedServices.length > 1 ? 's' : ''} incluso${selectedServices.length > 1 ? 's' : ''} • ⏱️ ${durFormatted}</span>
            <strong>Soma avulsa: R$ ${totalPrice.toFixed(2).replace('.', ',')}</strong>
          `;
        }
      }
    }

    populateClientPackageChecklist() {
      const checklistEl = document.getElementById('modal-cpkg-services-checklist');
      const summaryEl = document.getElementById('modal-cpkg-services-summary');
      const clearBtn = document.getElementById('modal-cpkg-clear-btn');
      const hiddenInput = document.getElementById('modal-cpkg-service-select');
      if (!checklistEl) return;

      if (!Array.isArray(this.clientPkgSelectedServiceIds)) {
        this.clientPkgSelectedServiceIds = [];
      }
      const selectedIds = this.clientPkgSelectedServiceIds;
      const allServices = (window.AppStore.getServices(false) || []).filter(s => !s.isAddon);
      const selectedServices = selectedIds.map(id => allServices.find(s => s.id === id)).filter(Boolean);

      if (hiddenInput) hiddenInput.value = selectedIds.join(',');
      if (clearBtn) clearBtn.style.display = selectedIds.length > 0 ? 'inline-block' : 'none';

      const query = (this.clientPkgSearchQuery || '').toLowerCase();
      const filtered = query
        ? allServices.filter(s =>
            (s.name || '').toLowerCase().includes(query) ||
            (s.category || '').toLowerCase().includes(query)
          )
        : allServices;

      if (filtered.length === 0) {
        checklistEl.innerHTML = `
          <div style="padding:16px 12px;text-align:center;font-size:0.78rem;color:#64748B;">
            Nenhum procedimento encontrado.
          </div>
        `;
      } else {
        const grouped = new Map();
        filtered.forEach(s => {
          const cat = (s.category || 'Outros').trim();
          if (!grouped.has(cat)) grouped.set(cat, []);
          grouped.get(cat).push(s);
        });

        let html = '';
        for (const [catName, list] of grouped.entries()) {
          html += `<div class="pkg-svc-cat-header">${this.escapeHtml(catName)}</div>`;
          list.forEach(s => {
            const isSel = selectedIds.includes(s.id);
            const dur = parseInt(s.duration, 10) || 60;
            const durTxt = dur >= 60 ? (dur % 60 ? `${Math.floor(dur / 60)}h${dur % 60}` : `${Math.floor(dur / 60)}h`) : `${dur}min`;
            const labelName = s.isPackage ? `[Pacote] ${s.name} (${s.sessionsCount || 1} sess.)` : s.name;

            html += `
              <div class="pkg-svc-item ${isSel ? 'is-selected' : ''}" data-cpkg-svc-id="${s.id}">
                <div class="pkg-svc-left">
                  <span class="pkg-svc-check">${isSel ? '✓' : ''}</span>
                  <div class="pkg-svc-info">
                    <span class="pkg-svc-name">${this.escapeHtml(labelName)}</span>
                    <span class="pkg-svc-meta">⏱️ ${durTxt}</span>
                  </div>
                </div>
                <span class="pkg-svc-price">R$ ${(Number(s.price) || 0).toFixed(2).replace('.', ',')}</span>
              </div>
            `;
          });
        }
        checklistEl.innerHTML = html;

        checklistEl.querySelectorAll('.pkg-svc-item').forEach(row => {
          row.addEventListener('click', () => {
            const svcId = row.dataset.cpkgSvcId;
            const prevAutoName = this.clientPkgSelectedServiceIds
              .map(id => allServices.find(s => s.id === id)?.name)
              .filter(Boolean)
              .join(' + ');

            const idx = this.clientPkgSelectedServiceIds.indexOf(svcId);
            if (idx >= 0) {
              this.clientPkgSelectedServiceIds.splice(idx, 1);
            } else {
              this.clientPkgSelectedServiceIds.push(svcId);
            }

            const nowSelected = this.clientPkgSelectedServiceIds
              .map(id => allServices.find(s => s.id === id))
              .filter(Boolean);
            const newAutoName = nowSelected.map(s => s.name).join(' + ');

            const customNameEl = document.getElementById('modal-cpkg-custom-name');
            if (customNameEl && (!customNameEl.value.trim() || customNameEl.value.trim() === prevAutoName)) {
              customNameEl.value = newAutoName;
            }

            const sessionsInput = document.getElementById('modal-cpkg-sessions');
            if (sessionsInput && nowSelected.length === 1 && nowSelected[0].isPackage) {
              sessionsInput.value = nowSelected[0].sessionsCount || 4;
            }

            this.populateClientPackageChecklist();
          });
        });
      }

      if (summaryEl) {
        if (selectedServices.length === 0) {
          summaryEl.className = 'pkg-services-summary';
          summaryEl.innerHTML = '<span>Toque nos procedimentos acima para marcar 1 ou mais</span>';
        } else {
          const totalDur = selectedServices.reduce((acc, s) => acc + (parseInt(s.duration, 10) || 60), 0);
          const totalPrice = selectedServices.reduce((acc, s) => acc + (parseFloat(s.price) || 0), 0);
          const h = Math.floor(totalDur / 60);
          const m = totalDur % 60;
          const durFormatted = h > 0 ? (m > 0 ? `${h}h${m}min` : `${h}h`) : `${m}min`;
          summaryEl.className = 'pkg-services-summary has-selection';
          summaryEl.innerHTML = `
            <span>✓ ${selectedServices.length} selecionado${selectedServices.length > 1 ? 's' : ''} • ⏱️ ${durFormatted}</span>
            <strong>Total ref.: R$ ${totalPrice.toFixed(2).replace('.', ',')}</strong>
          `;
        }
      }
    }

    openCreateClientPackageModal() {
      const modal = document.getElementById('modal-create-client-package');
      const phoneInput = document.getElementById('modal-cpkg-client-phone');
      const form = document.getElementById('create-client-package-form');
      if (form) form.reset();

      this.clientPkgSelectedServiceIds = [];
      this.clientPkgSearchQuery = '';
      const searchEl = document.getElementById('modal-cpkg-service-search');
      if (searchEl) searchEl.value = '';
      const customNameEl = document.getElementById('modal-cpkg-custom-name');
      if (customNameEl) customNameEl.value = '';
      this.populateClientPackageChecklist();

      if (phoneInput) {
        phoneInput.oninput = (e) => {
          let val = e.target.value.replace(/\D/g, '');
          if (val.length > 11) val = val.substring(0, 11);
          if (val.length > 10) {
            e.target.value = `(${val.substring(0,2)}) ${val.substring(2,7)}-${val.substring(7)}`;
          } else if (val.length > 6) {
            e.target.value = `(${val.substring(0,2)}) ${val.substring(2,6)}-${val.substring(6)}`;
          } else if (val.length > 2) {
            e.target.value = `(${val.substring(0,2)}) ${val.substring(2)}`;
          } else {
            e.target.value = val;
          }
        };
      }

      modal?.classList.add('active');
    }

    async handleCreateClientPackageSubmit(event) {
      if (event) event.preventDefault();
      const name = document.getElementById('modal-cpkg-client-name')?.value.trim();
      const phone = document.getElementById('modal-cpkg-client-phone')?.value.trim();
      const allServices = window.AppStore.getServices(false) || [];
      const selectedIds = Array.isArray(this.clientPkgSelectedServiceIds) ? this.clientPkgSelectedServiceIds : [];
      const selectedServices = selectedIds.map(id => allServices.find(s => s.id === id)).filter(Boolean);
      const customName = document.getElementById('modal-cpkg-custom-name')?.value.trim();
      const autoName = selectedServices.map(s => s.name).join(' + ');
      const packageName = customName || autoName || 'Pacote de Sessões';
      const serviceId = selectedIds.join(',');
      const totalSessions = parseInt(document.getElementById('modal-cpkg-sessions')?.value, 10) || 4;
      const validityDays = parseInt(document.getElementById('modal-cpkg-validity')?.value, 10) || 120;
      const notes = document.getElementById('modal-cpkg-notes')?.value.trim() || '';

      if (!name || phone.replace(/\D/g, '').length < 10) {
        window.AppRouter.showToast('Preencha o nome e o WhatsApp com DDD.');
        return;
      }

      if (selectedIds.length === 0 && !customName) {
        window.AppRouter.showToast('Selecione pelo menos 1 procedimento ou informe o nome do pacote.');
        return;
      }

      await window.AppStore.createClientPackage({
        clientName: name,
        clientPhone: phone,
        serviceId,
        packageName,
        totalSessions,
        validityDays,
        notes
      });

      document.getElementById('modal-create-client-package')?.classList.remove('active');
      window.AppRouter.showToast(`Pacote "${packageName}" ativado com sucesso para ${name}!`);
      this.renderClientPackages();
    }

    async adjustClientPackageSessions(id, delta) {
      const list = window.AppStore.getClientPackages();
      const pkg = list.find(p => p.id === id);
      if (!pkg) return;

      if (delta < 0) {
        if (pkg.remainingSessions <= 0) {
          window.AppRouter.showToast('Este pacote não possui sessões restantes para baixar.');
          return;
        }
        if (confirm(`Confirmar baixa de 1 sessão do pacote de ${pkg.clientName}?`)) {
          await window.AppStore.consumePackageSession(id, null, {
            serviceName: 'Baixa manual pelo painel',
            date: new Date().toISOString().split('T')[0]
          });
          window.AppRouter.showToast('1 sessão baixada com sucesso.');
          this.renderClientPackages();
        }
      } else {
        const newTotal = (pkg.totalSessions || 4) + 1;
        await window.AppStore.updateClientPackage(id, { totalSessions: newTotal });
        window.AppRouter.showToast('+1 sessão adicionada ao pacote.');
        this.renderClientPackages();
      }
    }

    async deleteClientPackageConfirm(id) {
      if (confirm('Deseja realmente excluir este pacote da cliente? Esta ação não pode ser desfeita.')) {
        await window.AppStore.deleteClientPackage(id);
        window.AppRouter.showToast('Pacote removido com sucesso.');
        this.renderClientPackages();
      }
    }

    openWhatsApp(phone, clientName, serviceName) {
      const cleanPhone = (phone || '').replace(/\D/g, '');
      const fullPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
      const studioName = window.AppStore.getSettings()?.studioName || 'Studio';
      const text = encodeURIComponent(`Olá ${clientName}! Aqui é da equipe ${studioName}. Sobre o seu atendimento de ${serviceName}:`);
      window.open(`https://api.whatsapp.com/send?phone=${fullPhone}&text=${text}`, '_blank');
    }
  }

  window.AdminController = new AdminController();
})(window);

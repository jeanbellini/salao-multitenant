/**
 * Client Booking Controller - Step-by-Step Flow:
 * 1. Big Category Cards -> 2. Category Services -> 3. Choose Professional -> 4. Date & Time -> 5. Confirmation & PIX
 */
(function(window) {
  class BookingController {
    constructor() {
      this.currentStep = 'categories';
      this.selectedCategory = null;
      this.selectedService = null;
      this.selectedServices = [];
      this.selectedStaff = null;
      this.selectedAddons = [];
      this.selectedDate = null;
      this.selectedTime = null;
      this.pixTimerInterval = null;
      this.pixPollingInterval = null;
      this.currentAppointment = null;
      this.selectedPaymentMode = null;
      this.matchedClientPackage = null;
      this.usePackageCredit = false;
      this.activeClientPackage = null;
    }

    init() {
      this.bindEvents();
      this.renderCategoriesGrid();
      this.listenStoreChanges();
    }

    listenStoreChanges() {
      window.AppStore.subscribe(() => {
        if (this.currentStep === 'categories') {
          this.renderCategoriesGrid();
        } else if (this.currentStep === 'services') {
          this.renderServicesList();
        } else if (this.currentStep === 'staff') {
          this.renderStaffSelection();
        } else if (this.currentStep === 'datetime') {
          this.renderCalendar();
        }
      });
    }

    bindEvents() {
      // Booking Header Universal Dynamic Back Button
      document.getElementById('booking-header-back-btn')?.addEventListener('click', () => {
        this.handleHeaderBack();
      });

      // Step Back Navigation (fallback)
      document.getElementById('btn-back-to-categories')?.addEventListener('click', () => {
        this.goToStep('categories');
      });

      document.getElementById('btn-back-to-services')?.addEventListener('click', () => {
        this.goToStep('services');
      });

      document.getElementById('btn-back-to-staff')?.addEventListener('click', () => {
        this.goToStep('staff');
      });

      // Calendar Month Navigation
      document.getElementById('cal-prev-month')?.addEventListener('click', () => {
        if (this.calendarMonth === 0) {
          this.calendarMonth = 11;
          this.calendarYear--;
        } else {
          this.calendarMonth--;
        }
        this.renderCalendar();
      });

      document.getElementById('cal-next-month')?.addEventListener('click', () => {
        if (this.calendarMonth === 11) {
          this.calendarMonth = 0;
          this.calendarYear++;
        } else {
          this.calendarMonth++;
        }
        this.renderCalendar();
      });

      // Client Form Submit
      document.getElementById('client-booking-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleSubmitBooking();
      });

      // Phone Input Mask & Package Auto-detection
      const phoneInput = document.getElementById('client-phone');
      if (phoneInput) {
        phoneInput.addEventListener('input', (e) => {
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
          if (val.length >= 10) {
            this.checkPhoneForPackage(e.target.value);
          } else {
            const noticeEl = document.getElementById('package-match-notice');
            if (noticeEl) { noticeEl.style.display = 'none'; noticeEl.innerHTML = ''; }
            this.matchedClientPackage = null;
            this.usePackageCredit = false;
            this.updateConfirmButtonText();
          }
        });
        phoneInput.addEventListener('blur', (e) => {
          if (e.target.value.replace(/\D/g, '').length >= 10) {
            this.checkPhoneForPackage(e.target.value);
          }
        });
      }

      // Multi-service navigation & proceed buttons
      document.getElementById('btn-add-other-category')?.addEventListener('click', () => {
        this.goToStep('categories');
      });

      document.getElementById('btn-sticky-more-services')?.addEventListener('click', () => {
        this.goToStep('categories');
      });

      document.getElementById('btn-services-proceed')?.addEventListener('click', () => {
        this.proceedFromServices();
      });

      // Sticky proceed button in datetime step
      document.getElementById('btn-sticky-proceed')?.addEventListener('click', () => {
        this.proceedToConfirm();
      });

      // Confirm step: review -> contact phase
      document.getElementById('btn-confirm-continue')?.addEventListener('click', () => {
        this.setConfirmPhase('contact');
      });

      // Previous Nails Radios
      document.querySelectorAll('#previous-nails-group .radio-pill').forEach(pill => {
        pill.addEventListener('click', () => {
          document.querySelectorAll('#previous-nails-group .radio-pill').forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
          const radio = pill.querySelector('input[type="radio"]');
          if (radio) radio.checked = true;
        });
      });
    }

    handleHeaderBack() {
      switch (this.currentStep) {
        case 'categories':
          window.location.hash = '#/home';
          break;
        case 'services':
          this.goToStep('categories');
          break;
        case 'staff':
          this.goToStep('services');
          break;
        case 'datetime':
          this.goToStep(this.hasSingleStaff() ? 'services' : 'staff');
          break;
        case 'confirm':
          if (this.confirmPhase === 'contact') {
            this.setConfirmPhase('review');
          } else {
            this.goToStep('datetime');
          }
          break;
        case 'pix':
          if (this.pixPollingInterval) clearInterval(this.pixPollingInterval);
          if (this.pixTimerInterval) clearInterval(this.pixTimerInterval);
          this.goToStep('confirm');
          break;
        case 'success':
          this.resetBooking();
          window.location.hash = '#/home';
          break;
        default:
          window.location.hash = '#/home';
          break;
      }
    }

    resetBooking() {
      if (this.pixPollingInterval) clearInterval(this.pixPollingInterval);
      if (this.pixTimerInterval) clearInterval(this.pixTimerInterval);
      this.selectedService = null;
      this.selectedServices = [];
      this.selectedStaff = null;
      this.selectedDate = null;
      this.selectedTime = null;
      this.selectedAddons = [];
      this.selectedCategory = null;
      this.currentAppointment = null;
      this.selectedPaymentMode = null;
      this.matchedClientPackage = null;
      this.usePackageCredit = false;
      this.activeClientPackage = null;
      const noticeEl = document.getElementById('package-match-notice');
      if (noticeEl) { noticeEl.style.display = 'none'; noticeEl.innerHTML = ''; }
      this.confirmPhase = 'review';
      const confirmGrid = document.getElementById('confirm-layout-grid');
      if (confirmGrid) confirmGrid.dataset.phase = 'review';

      const form = document.getElementById('client-booking-form');
      if (form) form.reset();

      this.goToStep('categories');
    }

    goToStep(stepName) {
      this.currentStep = stepName;

      // Hide all booking views
      document.querySelectorAll('.booking-view').forEach(el => {
        el.style.display = 'none';
        el.classList.remove('active');
      });

      // Show current step
      const target = document.getElementById(`booking-step-${stepName}`);
      if (target) {
        target.style.display = 'block';
        target.classList.add('active');
      }

      // Toggle booking footer (visible only on initial catalog / services steps, hidden on confirm, pix, success)
      const footer = document.getElementById('booking-client-footer');
      if (footer) {
        const hideOnSteps = ['confirm', 'pix', 'success'];
        footer.style.display = hideOnSteps.includes(stepName) ? 'none' : 'block';
      }

      // Update Header badge
      const badge = document.getElementById('booking-step-badge');
      if (badge) {
        const stepLabels = {
          'categories': 'Especialidades',
          'services': 'Procedimentos',
          'staff': 'Profissionais',
          'datetime': 'Data & Horário',
          'confirm': 'Confirmação',
          'pix': 'Sinal PIX',
          'success': 'Concluído'
        };
        badge.textContent = stepLabels[stepName] || 'Agendamento Online';
      }

      // Update Header Back Button text dynamically
      const backBtnText = document.getElementById('booking-header-back-text');
      if (backBtnText) {
        if (stepName === 'categories' || stepName === 'success') {
          backBtnText.textContent = 'Voltar ao Início';
        } else {
          backBtnText.textContent = 'Voltar';
        }
      }

      // Handle visibility of sticky footer in datetime step
      const stickyFooter = document.getElementById('booking-datetime-sticky-footer');
      if (stickyFooter) {
        if (stepName === 'datetime' && this.selectedTime) {
          stickyFooter.style.display = 'flex';
        } else {
          stickyFooter.style.display = 'none';
        }
      }

      if (stepName === 'categories') {
        this.renderCategoriesGrid();
      } else if (stepName === 'datetime') {
        this.renderDatetimeSelectedServicesBar();
      }
      this.renderServicesStickyFooter();

      window.scrollTo({ top: 0, behavior: 'smooth' });
      this.updateProgress(stepName);
    }

    updateProgress(stepName) {
      const order = ['categories', 'services', 'staff', 'datetime', 'confirm', 'pix'];
      const wrap = document.getElementById('booking-progress');
      const bar = document.getElementById('booking-progress-bar');
      const label = document.getElementById('booking-progress-label');
      if (!wrap || !bar) return;

      if (stepName === 'success') {
        bar.style.width = '100%';
        if (label) label.textContent = 'Concluído';
        return;
      }
      const idx = Math.max(0, order.indexOf(stepName));
      bar.style.width = `${((idx + 1) / order.length) * 100}%`;
      if (label) label.textContent = `Etapa ${idx + 1} de ${order.length}`;
    }

    getActiveSelectedServices() {
      if (Array.isArray(this.selectedServices) && this.selectedServices.length > 0) {
        return this.selectedServices;
      }
      return this.selectedService ? [this.selectedService] : [];
    }

    syncPrimarySelectedService() {
      const list = Array.isArray(this.selectedServices) ? this.selectedServices : [];
      this.selectedService = list[0] || null;
      this.selectedAddons = list.slice(1);
    }

    getCombinedServiceName() {
      const list = this.getActiveSelectedServices();
      return list.map(s => s.name).join(' + ');
    }

    formatDurationLabel(mins) {
      const total = Number(mins) || 60;
      const h = Math.floor(total / 60);
      const m = total % 60;
      return h > 0 ? (m > 0 ? `${h}h${m}` : `${h}h`) : `${m}min`;
    }

    getEligibleStaffForService(service) {
      const activeStaff = (window.AppStore.getStaff() || []).filter(st => st.active !== false);
      if (!service || !Array.isArray(service.assignedStaffIds) || service.assignedStaffIds.length === 0) {
        return activeStaff;
      }
      // Procedimento com profissionais definidas: NUNCA cai para "todas" (se nenhuma estiver ativa, fica indisponível)
      return activeStaff.filter(st => service.assignedStaffIds.includes(st.id));
    }

    getEligibleStaffForServices(servicesList) {
      const list = Array.isArray(servicesList) && servicesList.length > 0
        ? servicesList
        : this.getActiveSelectedServices();
      const activeStaff = (window.AppStore.getStaff() || []).filter(st => st.active !== false);
      if (list.length === 0) return activeStaff;
      let pool = activeStaff;
      for (const srv of list) {
        if (srv && Array.isArray(srv.assignedStaffIds) && srv.assignedStaffIds.length > 0) {
          pool = pool.filter(st => srv.assignedStaffIds.includes(st.id));
        }
      }
      return pool;
    }

    hasSingleStaff() {
      const eligible = this.getEligibleStaffForServices();
      return eligible.length <= 1;
    }

    getTotalPrice() {
      const list = this.getActiveSelectedServices();
      const sum = list.reduce((acc, s) => acc + (Number(s.price) || 0), 0);
      return Math.round(sum * 100) / 100;
    }

    getTotalDuration() {
      const list = this.getActiveSelectedServices();
      if (list.length === 0) return 60;
      return list.reduce((acc, s) => acc + (Number(s.duration) || 60), 0);
    }

    getSingleServicePaymentModes(service, settings) {
      const st = settings || window.AppStore.getSettings() || {};
      const rule = service?.paymentRule || 'inherit';

      if (rule === 'all') return ['salon', 'deposit', 'full'];
      if (rule === 'deposit_or_full') return ['deposit', 'full'];
      if (rule === 'deposit_only') return ['deposit'];
      if (rule === 'full_only') return ['full'];
      if (rule === 'salon_only') return ['salon'];

      const modes = [];
      const allowSalon = st.allowPayAtSalon !== false;
      const allowDeposit = st.allowDeposit !== false && st.pixRequired !== false;
      const allowFull = st.allowFullPay !== false && st.pixRequired !== false;

      if (allowSalon) modes.push('salon');
      if (allowDeposit) modes.push('deposit');
      if (allowFull) modes.push('full');

      return modes.length > 0 ? modes : ['salon'];
    }

    getAllowedPaymentModes(serviceOrList, settings) {
      const st = settings || window.AppStore.getSettings() || {};
      const list = Array.isArray(serviceOrList)
        ? serviceOrList
        : (this.getActiveSelectedServices().length > 0 ? this.getActiveSelectedServices() : (serviceOrList ? [serviceOrList] : []));
      if (list.length === 0) return this.getSingleServicePaymentModes(null, st);

      let modes = this.getSingleServicePaymentModes(list[0], st);
      for (let i = 1; i < list.length; i++) {
        const nextModes = this.getSingleServicePaymentModes(list[i], st);
        const inter = modes.filter(m => nextModes.includes(m));
        if (inter.length > 0) {
          modes = inter;
        } else if (modes.includes('full') || nextModes.includes('full')) {
          modes = ['full'];
        } else {
          modes = ['deposit'];
        }
      }
      return modes;
    }

    calculateDepositInfo(totalPrice, service) {
      const settings = window.AppStore.getSettings() || {};
      const activeList = this.getActiveSelectedServices();
      const customRuleSrv = activeList.find(s => Number(s.customDepositAmount || 0) > 0);
      const srv = customRuleSrv || service || this.selectedService;
      let pixType = settings.pixType === 'fixed' ? 'fixed' : 'percentage';
      let rawAmount = Number(settings.pixAmount || 30);

      // Sinal específico configurado para este procedimento
      if (srv && Number(srv.customDepositAmount || 0) > 0) {
        pixType = srv.customDepositType === 'fixed' ? 'fixed' : 'percentage';
        rawAmount = Number(srv.customDepositAmount);
      }

      if (pixType === 'fixed') {
        const depositVal = Math.min(rawAmount, totalPrice);
        return {
          depositVal: Math.round(depositVal * 100) / 100,
          remainingVal: Math.max(0, Math.round((totalPrice - depositVal) * 100) / 100),
          shortLabel: `R$ ${depositVal.toFixed(2).replace('.', ',')}`,
          titleLabel: `Pagar Sinal de Reserva (R$ ${depositVal.toFixed(2).replace('.', ',')})`
        };
      } else {
        const pct = (rawAmount > 0 && rawAmount <= 100) ? rawAmount : 30;
        const depositVal = Math.round((totalPrice * (pct / 100)) * 100) / 100;
        return {
          depositVal,
          remainingVal: Math.max(0, Math.round((totalPrice - depositVal) * 100) / 100),
          shortLabel: `${pct}%`,
          titleLabel: `Pagar Sinal de Reserva (${pct}%)`
        };
      }
    }

    updateConfirmButtonText() {
      const submitBtnText = document.getElementById('btn-submit-booking-text');
      if (!submitBtnText) return;
      const requireApproval = window.AppStore.getSettings()?.requireManualApproval !== false;
      const totalPrice = this.getTotalPrice();
      const depInfo = this.calculateDepositInfo(totalPrice, this.selectedService);
      const isSalon = this.selectedPaymentMode === 'salon';
      const isFull = this.selectedPaymentMode === 'full';
      const secBadge = document.querySelector('#booking-step-confirm .booking-security-badge span');
      if (secBadge) {
        secBadge.textContent = requireApproval
          ? (isSalon ? 'Solicitação segura • Confirmação via WhatsApp após análise' : 'Pagamento seguro • Confirmação via WhatsApp após análise')
          : 'Reserva segura • Confirmação instantânea';
      }
      if (this.usePackageCredit && this.matchedClientPackage) {
        submitBtnText.textContent = 'Confirmar Agendamento pelo Pacote (R$ 0,00)';
      } else if (requireApproval) {
        if (isSalon) {
          submitBtnText.textContent = 'Enviar Solicitação de Agendamento';
        } else if (isFull) {
          submitBtnText.textContent = `Pagar Total de R$ ${totalPrice.toFixed(2).replace('.', ',')} e Enviar para Análise`;
        } else {
          submitBtnText.textContent = `Pagar Sinal de R$ ${depInfo.depositVal.toFixed(2).replace('.', ',')} e Enviar para Análise`;
        }
      } else if (isSalon) {
        submitBtnText.textContent = `Garantir Horário (Pagar R$ ${totalPrice.toFixed(2).replace('.', ',')} no Salão)`;
      } else if (isFull) {
        submitBtnText.textContent = `Pagar Total de R$ ${totalPrice.toFixed(2).replace('.', ',')} e Garantir Horário`;
      } else {
        submitBtnText.textContent = `Pagar Sinal de R$ ${depInfo.depositVal.toFixed(2).replace('.', ',')} e Garantir Horário`;
      }
    }

    setConfirmPhase(phase) {
      this.confirmPhase = phase;
      const grid = document.getElementById('confirm-layout-grid');
      if (grid) grid.dataset.phase = phase;

      const badge = document.getElementById('booking-step-badge');
      if (badge) badge.textContent = phase === 'contact' ? 'Seus Dados' : 'Confirmação';

      const mini = document.getElementById('contact-mini-summary');
      if (mini && phase === 'contact' && this.selectedService) {
        const isFull = this.selectedPaymentMode === 'full';
        const isSalon = this.selectedPaymentMode === 'salon';
        const price = this.getTotalPrice();
        const depInfo = this.calculateDepositInfo(price, this.selectedService);
        const d = new Date(this.selectedDate + 'T00:00:00');
        const dateTxt = d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });

        const requireApproval = window.AppStore.getSettings()?.requireManualApproval !== false;
        let payTxt = '';
        if (this.usePackageCredit && this.matchedClientPackage) {
          payTxt = `Sessão do Pacote: <strong>R$ 0,00</strong> (${this.matchedClientPackage.packageName})`;
        } else if (requireApproval) {
          if (isSalon) {
            payTxt = `Valor no estúdio: <strong>R$ ${price.toFixed(2).replace('.', ',')}</strong> (Sem cobrança agora • Em análise)`;
          } else if (isFull) {
            payTxt = `Pagar agora via PIX: <strong>R$ ${price.toFixed(2).replace('.', ',')}</strong> (100% PIX • Sujeito à análise)`;
          } else {
            payTxt = `Sinal agora via PIX: <strong>R$ ${depInfo.depositVal.toFixed(2).replace('.', ',')}</strong> (Sujeito à análise • Restante no estúdio)`;
          }
        } else if (isSalon) {
          payTxt = `Total no estúdio: <strong>R$ ${price.toFixed(2).replace('.', ',')}</strong> (Pagar no salão)`;
        } else if (isFull) {
          payTxt = `Pagar agora via PIX: <strong>R$ ${price.toFixed(2).replace('.', ',')}</strong> (100% Quitado)`;
        } else {
          payTxt = `Sinal agora: <strong>R$ ${depInfo.depositVal.toFixed(2).replace('.', ',')}</strong> (Restante no estúdio)`;
        }

        mini.innerHTML = `
          <div class="mini-sum-main">${this.getCombinedServiceName()}</div>
          <div class="mini-sum-sub">${dateTxt} • ${this.selectedTime}h (${this.formatDurationLabel(this.getTotalDuration())}) • ${this.selectedStaff ? this.selectedStaff.name : ''}</div>
          <div class="mini-sum-pay">${payTxt}</div>
        `;

        const phoneVal = document.getElementById('client-phone')?.value;
        if (phoneVal && phoneVal.replace(/\D/g, '').length >= 10) {
          this.checkPhoneForPackage(phoneVal);
        }
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    getCategoryIcon(name) {
      const n = (name || '').toLowerCase();
      if (n.includes('unha') || n.includes('nail') || n.includes('fibra') || n.includes('gel')) return '💅';
      if (n.includes('bronze')) return '☀️';
      if (n.includes('cabelo') || n.includes('hair') || n.includes('escova')) return '💆‍♀️';
      if (n.includes('mani') || n.includes('pedi') || n.includes('esmalte')) return '✨';
      if (n.includes('sobrancelha') || n.includes('cilios') || n.includes('lash')) return '👁️';
      return '💎';
    }

    getCategoryDescription(name) {
      const n = (name || '').toLowerCase();
      if (n.includes('unha') || n.includes('nail')) return 'Fibra de vidro, gel moldado, manutenção e nail arts exclusivas.';
      if (n.includes('bronze')) return 'Bronzeamento com marquinha de fita milimétrica, hidratação e efeito glow.';
      if (n.includes('cabelo')) return 'Tratamentos capilares, nutrição, corte bordado e escova modeladora.';
      if (n.includes('mani') || n.includes('pedi')) return 'Cutilagem russa, esmaltação curada em LED e blindagem.';
      return 'Procedimentos profissionais com produtos de alta qualidade e biossegurança.';
    }

    matchesCategory(serviceCategory, selectedCategory) {
      if (!serviceCategory || !selectedCategory) return false;
      const s = String(serviceCategory).trim();
      const c = String(selectedCategory).trim();
      const sLower = s.toLowerCase();
      const cLower = c.toLowerCase();
      if (sLower === cLower) return true;

      // Normalização de plural/singular e acentos (ex: "alongamento de unhas" vs "alongamentos de unhas")
      const norm = (str) => str.toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/s\b/g, '')
        .replace(/[^a-z0-9]/g, '');

      if (norm(s) === norm(c)) return true;

      const nailKeywords = ['unha', 'nail', 'fibra', 'gel', 'manutencao', 'alongamento', 'adicional', 'esmalte'];
      if ((norm(c).includes('unha') || norm(c).includes('nail') || norm(c).includes('alongamento')) && nailKeywords.some(k => norm(s).includes(k))) return true;
      if (norm(c).includes('bronze') && norm(s).includes('bronze')) return true;
      if (norm(c).includes('cabelo') && (norm(s).includes('cabelo') || norm(s).includes('escova') || norm(s).includes('corte'))) return true;
      if (norm(c).includes('mani') && (norm(s).includes('mani') || norm(s).includes('pedi') || norm(s).includes('esmalta'))) return true;
      if (norm(s).includes(norm(c)) || norm(c).includes(norm(s))) return true;
      return false;
    }

    // =========================================================================
    // ETAPA 1: Grandes Cards de Categorias / Seções
    // =========================================================================
    renderCategoriesGrid() {
      const container = document.getElementById('categories-grid-container');
      if (!container) return;

      let categories = window.AppStore.getCategories(true);

      // Autocura / Fallback de alta disponibilidade: se categories estiver vazio, extrai dos serviços ativos
      if (!categories || categories.length === 0) {
        const allServices = window.AppStore.getServices();
        if (allServices && allServices.length > 0) {
          const uniqueNames = [...new Set(allServices.map(s => (s.category || '').trim()).filter(Boolean))];
          if (uniqueNames.length > 0) {
            categories = uniqueNames.map((name, idx) => ({
              id: 'cat-dyn-' + (idx + 1),
              name: name,
              order: idx + 1,
              active: true
            }));
          }
        }
      }

      if (!categories || categories.length === 0) {
        container.innerHTML = `
          <div style="grid-column: 1 / -1; text-align:center; padding: 40px 20px; background: #FFF; border-radius: 16px; border: 1.5px dashed #CBD5E1; color: var(--text-muted);">
            <div style="font-size: 2.2rem; margin-bottom: 10px;">✨</div>
            <h3 style="font-size: 1.15rem; color: var(--color-forest, #0B2820); margin-bottom: 6px; font-weight: 700;">Catálogo em Configuração</h3>
            <p style="font-size: 0.84rem; max-width: 480px; margin: 0 auto; line-height: 1.5;">O estúdio está preparando as seções e procedimentos. A profissional pode acessar o painel administrativo para cadastrar os serviços!</p>
          </div>
        `;
        return;
      }

      const selectedList = this.getActiveSelectedServices();
      container.innerHTML = categories.map(cat => {
        const icon = this.getCategoryIcon(cat.name);
        const desc = this.getCategoryDescription(cat.name);
        const countInCat = selectedList.filter(s => this.matchesCategory(s.category, cat.name)).length;

        return `
          <div class="category-big-card" data-category="${cat.name}">
            <div class="category-big-card-top">
              <div class="category-card-icon-wrap">${icon}</div>
              <div class="category-card-info">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <h3 class="category-card-name">${cat.name}</h3>
                  ${countInCat > 0 ? `<span class="category-selected-count-badge">✓ ${countInCat} selecionado${countInCat > 1 ? 's' : ''}</span>` : ''}
                </div>
                <p class="category-card-desc">${desc}</p>
              </div>
            </div>
            <div class="category-big-card-foot">
              <span class="category-card-action">${countInCat > 0 ? 'Ver / Adicionar mais &rarr;' : 'Ver Procedimentos &rarr;'}</span>
            </div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('.category-big-card').forEach(card => {
        card.addEventListener('click', () => {
          const categoryName = card.dataset.category;
          this.selectCategory(categoryName);
        });
      });
    }

    selectCategory(categoryName) {
      this.selectedCategory = categoryName;
      this.syncPrimarySelectedService();

      const badge = document.getElementById('badge-selected-category');
      if (badge) badge.textContent = categoryName;

      const title = document.getElementById('selected-category-title');
      if (title) title.textContent = categoryName;

      this.renderServicesList();
      this.goToStep('services');
    }

    // =========================================================================
    // ETAPA 2: Procedimentos da Seção Escolhida
    // =========================================================================
    renderServicesList() {
      const container = document.getElementById('services-container');
      if (!container || !this.selectedCategory) return;

      const allServices = window.AppStore.getServices();
      let categoryServices = allServices.filter(s => !s.isAddon && this.matchesCategory(s.category, this.selectedCategory));

      // Fallback inteligente: se nenhum procedimento bateu na categoria estrita, tenta correspondência ampla
      if (categoryServices.length === 0 && allServices.length > 0) {
        categoryServices = allServices.filter(s => !s.isAddon && (
          (s.category || '').toLowerCase().includes(this.selectedCategory.toLowerCase()) ||
          this.selectedCategory.toLowerCase().includes((s.category || '').toLowerCase())
        ));
      }

      if (categoryServices.length === 0) {
        container.innerHTML = `
          <div style="text-align:center;padding:36px 16px;background:#FFFFFF;border-radius:12px;border:1px solid var(--border-soft,#E5E7EB);">
            <div style="font-size:2rem;margin-bottom:8px;">💅</div>
            <h3 style="font-size:1.05rem;font-weight:700;color:var(--text-main);">Nenhum procedimento encontrado</h3>
            <p style="font-size:0.78rem;color:var(--text-muted);margin:4px 0 16px 0;">Em breve novos serviços serão adicionados nesta categoria.</p>
            <button type="button" class="btn btn-outline btn-sm" onclick="BookingController.goToStep('categories')">
              &larr; Escolher Outra Categoria
            </button>
          </div>
        `;
        return;
      }

      const selectedList = this.getActiveSelectedServices();
      container.innerHTML = categoryServices.map(srv => {
        const durHours = Math.floor(srv.duration / 60);
        const durMins = srv.duration % 60;
        const durText = durHours > 0 ? (durMins > 0 ? `${durHours}h${durMins}` : `${durHours}h`) : `${durMins}min`;
        const isSelected = selectedList.some(s => s.id === srv.id);

        const srvEligible = this.getEligibleStaffForService(srv);
        const isIncompatibleWithSelection = !isSelected && selectedList.length > 0 &&
          this.getEligibleStaffForServices([...selectedList, srv]).length === 0;

        let staffNoteHtml = '';
        if (isIncompatibleWithSelection && srvEligible.length > 0) {
          staffNoteHtml = `<div class="service-other-staff-note">👩‍💼 Agenda de ${srvEligible.map(st => st.name.split(' ')[0]).join(', ')}</div>`;
        }

        let dateBadgeHtml = '';
        if (srv.dateRangeEnabled) {
          const formatD = (dStr) => {
            if (!dStr) return '';
            const p = dStr.split('-');
            return p.length === 3 ? `${p[2]}/${p[1]}` : dStr;
          };
          const startF = formatD(srv.startDate);
          const endF = formatD(srv.endDate);
          if (startF && endF) {
            dateBadgeHtml = `<div class="service-date-badge">📅 Válido para datas de ${startF} a ${endF}</div>`;
          } else if (startF) {
            dateBadgeHtml = `<div class="service-date-badge">📅 Disponível a partir de ${startF}</div>`;
          } else if (endF) {
            dateBadgeHtml = `<div class="service-date-badge">📅 Válido somente até ${endF}</div>`;
          }
        } else if (srv.advanceEnabled && srv.advanceDays > 0) {
          dateBadgeHtml = `<div class="service-advance-badge">⏱️ Agendamento para os próximos ${srv.advanceDays} dias</div>`;
        }

        const cleanSrvDesc = String(srv.description || '').replace(/\[(STAFF|ITEMS):[^\]]+\]/g, '').trim();
        const includedObjs = (srv.isPackage && Array.isArray(srv.includedServiceIds) && srv.includedServiceIds.length > 0)
          ? srv.includedServiceIds.map(id => allServices.find(item => item.id === id)).filter(Boolean)
          : [];
        const sumIndividualPrice = includedObjs.reduce((acc, o) => acc + (Number(o.price) || 0), 0);
        const savingsVal = sumIndividualPrice > Number(srv.price || 0) ? (sumIndividualPrice - Number(srv.price || 0)) : 0;

        let pkgBadgesHtml = '';
        if (srv.isPackage) {
          const sessLabel = (srv.sessionsCount || 1) > 1 ? `${srv.sessionsCount} Sessões` : 'Combo Promocional';
          pkgBadgesHtml += `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
            <span style="font-size:0.68rem;font-weight:700;background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;padding:2px 7px;border-radius:999px;">🎟️ ${sessLabel}</span>
            ${savingsVal > 0 ? `<span style="font-size:0.68rem;font-weight:700;background:#DCFCE7;color:#166534;border:1px solid #86EFAC;padding:2px 7px;border-radius:999px;">Economize R$ ${savingsVal.toFixed(2).replace('.', ',')}</span>` : ''}
          </div>`;
          if (includedObjs.length > 0) {
            pkgBadgesHtml += `<div style="font-size:0.74rem;color:#065F46;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:6px;padding:4px 8px;margin-top:4px;font-weight:600;line-height:1.35;">✨ Inclui: ${includedObjs.map(o => o.name).join(' + ')}</div>`;
          }
        }

        return `
          <div class="service-card ${isSelected ? 'selected' : ''} ${isIncompatibleWithSelection ? 'other-staff-only' : ''}" data-id="${srv.id}">
            <div class="service-card-media">
              <img src="${srv.image || (window.AppStore?.getDefaultServiceImage?.() || '/tenants/_default/assets/placeholder-service.svg')}" alt="${srv.name}" class="service-card-thumb" onerror="this.src=(window.AppStore?.getDefaultServiceImage?.() || '/tenants/_default/assets/placeholder-service.svg')" />
            </div>
            <div class="service-card-body">
              <div class="service-card-main-info">
                ${pkgBadgesHtml}
                <h3 class="service-card-title">${srv.name}</h3>
                <p class="service-card-desc">${cleanSrvDesc}</p>
                ${staffNoteHtml}
                ${dateBadgeHtml}
              </div>
              <div class="service-card-foot">
                <div class="service-card-price-wrap">
                  <span class="service-card-price">R$ ${Number(srv.price || 0).toFixed(2).replace('.', ',')}</span>
                  <span class="service-card-dur">⏱️ ${durText}</span>
                </div>
                <span class="service-select-indicator">${isSelected ? '✓ Selecionado' : '+ Selecionar'}</span>
              </div>
            </div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('.service-card').forEach(card => {
        card.addEventListener('click', () => {
          const srvId = card.dataset.id;
          const srv = categoryServices.find(s => s.id === srvId);
          if (srv) {
            this.toggleServiceSelection(srv);
          }
        });
      });

      this.renderServicesStickyFooter();
    }

    toggleServiceSelection(service) {
      if (!service) return;
      if (!Array.isArray(this.selectedServices)) {
        this.selectedServices = this.selectedService ? [this.selectedService] : [];
      }

      const existingIdx = this.selectedServices.findIndex(s => s.id === service.id);
      if (existingIdx >= 0) {
        this.selectedServices.splice(existingIdx, 1);
      } else {
        if (this.selectedServices.length > 0) {
          const commonStaff = this.getEligibleStaffForServices([...this.selectedServices, service]);
          if (commonStaff.length === 0) {
            const srvStaff = this.getEligibleStaffForService(service);
            const msg = srvStaff.length > 0
              ? `"${service.name}" é realizado por outra profissional (${srvStaff.map(st => st.name.split(' ')[0]).join(', ')}). Finalize este agendamento primeiro ou desmarque o anterior.`
              : `"${service.name}" está temporariamente sem profissional ativa disponível.`;
            window.AppRouter?.showToast?.(msg);
            return;
          }
        }
        this.selectedServices.push(service);
      }

      this.syncPrimarySelectedService();
      this.selectedStaff = null;
      this.selectedDate = null;
      this.selectedTime = null;

      this.renderServicesList();
      if (this.currentStep === 'categories') {
        this.renderCategoriesGrid();
      }
      this.renderServicesStickyFooter();
    }

    removeSelectedServiceById(serviceId) {
      if (!Array.isArray(this.selectedServices)) return;
      this.selectedServices = this.selectedServices.filter(s => s.id !== serviceId);
      this.syncPrimarySelectedService();
      this.selectedStaff = null;
      this.selectedDate = null;
      this.selectedTime = null;
      if (this.currentStep === 'services') {
        this.renderServicesList();
      } else if (this.currentStep === 'categories') {
        this.renderCategoriesGrid();
      } else if (this.currentStep === 'datetime') {
        if (this.selectedServices.length === 0) {
          this.goToStep('services');
          return;
        }
        this.proceedFromServices();
        return;
      }
      this.renderServicesStickyFooter();
    }

    renderServicesStickyFooter() {
      const bar = document.getElementById('booking-services-sticky-footer');
      const chipsEl = document.getElementById('services-sticky-chips');
      const totalsEl = document.getElementById('services-sticky-totals');
      const moreBtn = document.getElementById('btn-sticky-more-services');
      const proceedTxt = document.getElementById('btn-services-proceed-text');
      if (!bar) return;

      const list = this.getActiveSelectedServices();
      const showOnStep = (this.currentStep === 'services' || this.currentStep === 'categories') && list.length > 0;

      document.querySelectorAll('.booking-view').forEach(v => {
        v.classList.toggle('has-sticky-selection', showOnStep && v.classList.contains('active'));
      });

      if (!showOnStep) {
        bar.style.display = 'none';
        return;
      }

      bar.style.display = 'flex';
      if (moreBtn) {
        moreBtn.style.display = this.currentStep === 'services' ? 'inline-flex' : 'none';
      }

      if (chipsEl) {
        chipsEl.innerHTML = list.map(s => `
          <span class="srv-sticky-chip">
            <span>${s.name}</span>
            <button type="button" class="srv-sticky-chip-remove" data-remove-id="${s.id}" aria-label="Remover ${s.name}">&times;</button>
          </span>
        `).join('');

        chipsEl.querySelectorAll('.srv-sticky-chip-remove').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.removeSelectedServiceById(btn.dataset.removeId);
          });
        });
      }

      const totalPrice = this.getTotalPrice();
      const totalDur = this.getTotalDuration();
      if (totalsEl) {
        totalsEl.innerHTML = `${list.length} procedimento${list.length > 1 ? 's' : ''} • ⏱️ ${this.formatDurationLabel(totalDur)} • Total: <strong>R$ ${totalPrice.toFixed(2).replace('.', ',')}</strong>`;
      }
      if (proceedTxt) {
        proceedTxt.textContent = 'Escolher Horário';
      }
    }

    renderDatetimeSelectedServicesBar() {
      const bar = document.getElementById('datetime-selected-services-bar');
      if (!bar) return;
      const list = this.getActiveSelectedServices();
      if (list.length === 0) {
        bar.style.display = 'none';
        return;
      }
      bar.style.display = 'flex';
      const totalPrice = this.getTotalPrice();
      const totalDur = this.getTotalDuration();
      bar.innerHTML = `
        <div class="datetime-svcs-left">
          <span class="datetime-svcs-label">${list.length > 1 ? `${list.length} Procedimentos Selecionados` : 'Procedimento Selecionado'}</span>
          <span class="datetime-svcs-names">${this.getCombinedServiceName()}</span>
          <span class="datetime-svcs-meta">⏱️ Duração total: ${this.formatDurationLabel(totalDur)} • Valor total: R$ ${totalPrice.toFixed(2).replace('.', ',')}</span>
        </div>
        <button type="button" class="btn-datetime-add-more" id="btn-datetime-add-service">
          + Adicionar outro serviço
        </button>
      `;
      bar.querySelector('#btn-datetime-add-service')?.addEventListener('click', () => {
        this.goToStep(this.selectedCategory ? 'services' : 'categories');
      });
    }

    proceedFromServices() {
      const list = this.getActiveSelectedServices();
      if (list.length === 0) {
        window.AppRouter?.showToast?.('Selecione pelo menos 1 procedimento.');
        return;
      }
      this.syncPrimarySelectedService();
      this.selectedStaff = null;
      this.selectedDate = null;
      this.selectedTime = null;

      // Re-center calendar onto strictest service start date if configured
      let targetStartStr = null;
      for (const s of list) {
        if (s && s.dateRangeEnabled && s.startDate) {
          if (!targetStartStr || s.startDate > targetStartStr) {
            targetStartStr = s.startDate;
          }
        }
      }
      if (targetStartStr) {
        const parts = targetStartStr.split('-');
        if (parts.length === 3) {
          this.calendarYear = parseInt(parts[0], 10);
          this.calendarMonth = parseInt(parts[1], 10) - 1;
        }
      } else {
        const today = new Date();
        this.calendarYear = today.getFullYear();
        this.calendarMonth = today.getMonth();
      }

      const badge = document.getElementById('badge-selected-service');
      if (badge) badge.textContent = this.getCombinedServiceName();

      const eligibleStaff = this.getEligibleStaffForServices(list);
      if (eligibleStaff.length === 1) {
        // Procedimentos com profissional exclusiva: pula direto para a agenda individual dela
        this.selectStaff(eligibleStaff[0]);
        return;
      }
      this.renderStaffSelection();
      this.goToStep('staff');
    }

    selectService(service) {
      this.selectedServices = service ? [service] : [];
      this.syncPrimarySelectedService();
      this.proceedFromServices();
    }

    // =========================================================================
    // ETAPA 3: Escolha a Profissional
    // =========================================================================
    renderStaffSelection() {
      const container = document.getElementById('staff-selection-container');
      if (!container || !this.selectedService) return;

      const eligibleStaff = this.getEligibleStaffForServices();
      const anyActiveStaff = (window.AppStore.getStaff() || []).some(st => st.active !== false);

      if (eligibleStaff.length === 0 && anyActiveStaff) {
        container.innerHTML = `
          <div style="text-align:center;padding:28px 16px;background:#FFFFFF;border-radius:12px;border:1px solid var(--border-soft,#E5E7EB);">
            <h3 style="font-size:1rem;font-weight:700;color:var(--text-main);margin-bottom:6px;">Procedimento temporariamente indisponível</h3>
            <p style="font-size:0.8rem;color:var(--text-muted);margin:0 0 14px 0;">A profissional responsável por este procedimento não está disponível no momento. Escolha outro procedimento ou fale conosco.</p>
            <button type="button" class="btn btn-outline btn-sm" onclick="BookingController.goToStep('services')">&larr; Escolher outro procedimento</button>
          </div>`;
        return;
      }

      if (eligibleStaff.length === 0) {
        eligibleStaff.push({
          id: 'stf-1',
          name: 'Profissional',
          role: 'Profissional Especialista',
          active: true
        });
      }

      container.innerHTML = eligibleStaff.map(st => {
        const initials = st.name.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase();
        const isSelected = this.selectedStaff && this.selectedStaff.id === st.id;

        return `
          <div class="staff-select-card ${isSelected ? 'selected' : ''}" data-id="${st.id}">
            <div class="staff-card-left">
              <div class="staff-avatar-badge">${initials}</div>
              <div class="staff-card-info">
                <h3 class="staff-card-name">${st.name}</h3>
                <p class="staff-card-role">${st.role || 'Profissional Especialista'}</p>
              </div>
            </div>
            <div class="staff-card-action-wrap">
              <div class="staff-card-status">
                <span class="status-dot-pulse"></span> Horários disponíveis
              </div>
              <button type="button" class="staff-select-btn">
                ${isSelected ? 'Selecionada ✓' : 'Selecionar'}
              </button>
            </div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('.staff-select-card').forEach(card => {
        card.addEventListener('click', () => {
          const staffId = card.dataset.id;
          const staffMember = eligibleStaff.find(s => s.id === staffId);
          if (staffMember) {
            this.selectStaff(staffMember);
          }
        });
      });
    }

    selectStaff(staffMember) {
      this.selectedStaff = staffMember;
      this.syncPrimarySelectedService();

      const badge = document.getElementById('badge-selected-staff');
      if (badge) badge.textContent = staffMember.name;

      const subtitle = document.getElementById('slots-subtitle-text');
      if (subtitle) subtitle.textContent = `Horários livres com ${staffMember.name}`;

      // Initialize calendar view to today
      const today = new Date();
      this.calendarYear = today.getFullYear();
      this.calendarMonth = today.getMonth();

      // Render 30-day calendar and available slots
      this.renderCalendar();
      this.goToStep('datetime');
    }

    renderAddons() {
      // Addons removed from booking flow
      const wrapper = document.getElementById('addons-section-wrapper');
      if (wrapper) wrapper.style.display = 'none';
    }

    // =========================================================================
    // ETAPA 4: Data & Horário (Calendário de 30 Dias + Horários Manhã e Tarde)
    // =========================================================================
    isDateOpenOnCalendar(dateStr, dow, settings, allBlocks) {
      const staff = this.selectedStaff;
      const dayBlocks = (allBlocks || []).filter(b => {
        if (b.date !== dateStr) return false;
        if (staff && staff.id) {
          return !b.staffId || b.staffId === staff.id;
        }
        return !b.staffId;
      });
      const hasExtraSlots = dayBlocks.some(b => b.reason && b.reason.startsWith('[EXTRA]'));
      if (hasExtraSlots) return { isOpen: true, reason: 'Horários extras disponíveis' };

      const isFullDayBlocked = dayBlocks.some(b =>
        (!b.reason || (!b.reason.startsWith('[EXTRA]') && !b.reason.startsWith('[SLOT_OFF]'))) &&
        (b.fullDay || (b.startTime === '00:00' && (b.endTime === '23:59' || b.endTime === '23:50')))
      );
      if (isFullDayBlocked) return { isOpen: false, reason: 'Agenda fechada / Bloqueada nesta data' };

      // Verifica se algum servico selecionado possui atendimento especial nesta data (Agenda de Dezembro)
      const selectedServices = this.getActiveSelectedServices();
      let hasSpecialServiceDay = false;
      let specialDayReason = '';

      for (const srv of selectedServices) {
        if (srv && srv.dateRangeEnabled && srv.specialDaysEnabled) {
          const inRange = (!srv.startDate || dateStr >= srv.startDate) && (!srv.endDate || dateStr <= srv.endDate);
          if (inRange) {
            const mode = srv.specialDaysMode || 'all';
            const list = Array.isArray(srv.specialDaysList) && srv.specialDaysList.length > 0 ? srv.specialDaysList : [0, 1, 2, 3, 4, 5, 6];
            if (mode === 'all' || list.includes(dow)) {
              hasSpecialServiceDay = true;
              specialDayReason = 'Agenda especial de atendimento';
              break;
            }
          }
        }
      }

      if (hasSpecialServiceDay) {
        return {
          isOpen: true,
          reason: specialDayReason || 'Horario especial de atendimento'
        };
      }

      let whSource = settings.workingHours;
      if (staff && staff.customHoursEnabled && staff.workingHours && staff.workingHours[dow]) {
        whSource = staff.workingHours;
      }
      const isNormallyActive = Boolean(whSource && whSource[dow]?.active);
      return {
        isOpen: isNormallyActive,
        reason: isNormallyActive ? 'Disponível para agendamento' : 'Sem atendimento neste dia'
      };
    }

    renderWeeksQuickbar() {
      const container = document.getElementById('booking-weeks-quickbar');
      if (!container) return;

      const today = new Date();
      today.setHours(12, 0, 0, 0);
      const todayDow = today.getDay();
      const diffToMon = (todayDow === 0 ? -6 : 1) - todayDow;
      const baseMonday = new Date(today);
      baseMonday.setDate(today.getDate() + diffToMon);

      const selDate = this.selectedDate ? new Date(this.selectedDate + 'T12:00:00') : today;
      const selDow = selDate.getDay();
      const diffToSelMon = (selDow === 0 ? -6 : 1) - selDow;
      const selMonday = new Date(selDate);
      selMonday.setDate(selDate.getDate() + diffToSelMon);

      const weekTitles = ['Esta Semana', 'Próxima Semana', 'Semana 3', 'Semana 4'];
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

        html += `
          <button type="button" class="booking-week-pill ${isWeekActive ? 'active' : ''}" data-week-index="${w}" title="Ir para ${weekTitles[w]} (${rangeStr})">
            <span class="booking-week-pill-title">${weekTitles[w]}</span>
            <span class="booking-week-pill-sub">${rangeStr}</span>
          </button>
        `;
      }

      container.innerHTML = html;

      container.querySelectorAll('.booking-week-pill').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const wIndex = parseInt(btn.dataset.weekIndex, 10);
          this.selectWeek(wIndex);
        });
      });
    }

    selectWeek(weekIndex) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayDow = today.getDay();
      const diffToMon = (todayDow === 0 ? -6 : 1) - todayDow;
      const targetMon = new Date(today);
      targetMon.setDate(today.getDate() + diffToMon + weekIndex * 7);

      const pad = n => String(n).padStart(2, '0');
      const settings = window.AppStore.getSettings();
      const allBlocks = window.AppStore.getBlocks();

      // Find first open day in that week
      let chosenDateStr = null;
      let chosenYear = null;
      let chosenMonth = null;

      for (let i = 0; i < 7; i++) {
        const testD = new Date(targetMon);
        testD.setDate(targetMon.getDate() + i);
        testD.setHours(0, 0, 0, 0);
        if (testD < today) continue; // Skip past days

        const dStr = `${testD.getFullYear()}-${pad(testD.getMonth() + 1)}-${pad(testD.getDate())}`;
        const status = this.isDateOpenOnCalendar(dStr, testD.getDay(), settings, allBlocks);
        if (status.isOpen) {
          chosenDateStr = dStr;
          chosenYear = testD.getFullYear();
          chosenMonth = testD.getMonth();
          break;
        }
      }

      if (chosenDateStr) {
        this.selectedDate = chosenDateStr;
        this.selectedTime = null;
        this.calendarYear = chosenYear;
        this.calendarMonth = chosenMonth;
        this.renderCalendar();
      } else {
        // If whole week closed or past, just switch calendar to that month
        this.calendarYear = targetMon.getFullYear();
        this.calendarMonth = targetMon.getMonth();
        this.renderCalendar();
      }
    }

    renderCalendar() {
      const container = document.getElementById('calendar-days-container');
      const label = document.getElementById('cal-month-label');
      const prevBtn = document.getElementById('cal-prev-month');
      const nextBtn = document.getElementById('cal-next-month');
      if (!container || !label) return;

      const settings = window.AppStore.getSettings();
      const allBlocks = window.AppStore.getBlocks();
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const selectedList = this.getActiveSelectedServices();
      let minAllowedDate = new Date(today);
      let maxAllowedDate = null;

      // Horizon from general settings (default 30 days)
      const generalAdvanceDays = parseInt(settings.maxBookingAdvanceDays, 10) || 30;

      for (const srv of selectedList) {
        if (srv && srv.dateRangeEnabled) {
          if (srv.startDate) {
            const sDate = new Date(srv.startDate + 'T00:00:00');
            if (sDate > minAllowedDate) {
              minAllowedDate = sDate;
            }
          }
          if (srv.endDate) {
            const eDate = new Date(srv.endDate + 'T23:59:59');
            if (!maxAllowedDate || eDate < maxAllowedDate) {
              maxAllowedDate = eDate;
            }
          }
        }
        if (srv && srv.advanceEnabled && srv.advanceDays > 0) {
          const advLimit = new Date(today);
          advLimit.setDate(today.getDate() + srv.advanceDays - 1);
          advLimit.setHours(23, 59, 59, 999);
          if (!maxAllowedDate || advLimit < maxAllowedDate) {
            maxAllowedDate = advLimit;
          }
        }
      }

      if (!maxAllowedDate) {
        // Fallback to studio setting (e.g. 30 days)
        const defLimit = new Date(today);
        defLimit.setDate(today.getDate() + generalAdvanceDays - 1);
        defLimit.setHours(23, 59, 59, 999);
        maxAllowedDate = defLimit;
      }

      if (this.calendarYear === undefined || this.calendarMonth === undefined) {
        this.calendarYear = minAllowedDate.getFullYear();
        this.calendarMonth = minAllowedDate.getMonth();
      }

      const year = this.calendarYear;
      const month = this.calendarMonth;

      const monthNames = [
        'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
        'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
      ];
      label.textContent = `${monthNames[month]} ${year}`;

      // Prev / Next button states based on min/max allowed dates
      const minMonthStart = new Date(minAllowedDate.getFullYear(), minAllowedDate.getMonth(), 1);
      const viewingMonthStart = new Date(year, month, 1);
      if (prevBtn) {
        prevBtn.disabled = viewingMonthStart <= minMonthStart;
      }

      const maxMonthStart = new Date(maxAllowedDate.getFullYear(), maxAllowedDate.getMonth(), 1);
      if (nextBtn) {
        nextBtn.disabled = viewingMonthStart >= maxMonthStart;
      }

      // First day of month (0 = Sun, 1 = Mon, ..., 6 = Sat)
      const firstDay = new Date(year, month, 1).getDay();
      // Total days in month
      const daysInMonth = new Date(year, month + 1, 0).getDate();

      const pad = n => n.toString().padStart(2, '0');

      // If selectedDate is not set or not within [minAllowedDate, maxAllowedDate], select first valid open date
      const isSelectedValid = this.selectedDate && (() => {
        const cur = new Date(this.selectedDate + 'T00:00:00');
        const st = this.isDateOpenOnCalendar(this.selectedDate, cur.getDay(), settings, allBlocks);
        return cur >= minAllowedDate && cur <= maxAllowedDate && st.isOpen;
      })();

      if (!isSelectedValid) {
        this.selectedDate = null;
        const scanStart = new Date(minAllowedDate);
        const diffDays = Math.max(1, Math.ceil((maxAllowedDate - minAllowedDate) / (1000 * 60 * 60 * 24)) + 1);
        const maxScan = Math.min(diffDays, 120);

        for (let i = 0; i < maxScan; i++) {
          const testD = new Date(scanStart);
          testD.setDate(scanStart.getDate() + i);
          if (testD > maxAllowedDate) break;
          const dStr = `${testD.getFullYear()}-${pad(testD.getMonth() + 1)}-${pad(testD.getDate())}`;
          const status = this.isDateOpenOnCalendar(dStr, testD.getDay(), settings, allBlocks);
          if (status.isOpen) {
            this.selectedDate = dStr;
            break;
          }
        }
      }

      let html = '';

      // Blank slots before the 1st day of the month
      for (let i = 0; i < firstDay; i++) {
        html += `<div class="cal-day-cell cal-day-empty"></div>`;
      }

      for (let day = 1; day <= daysInMonth; day++) {
        const cellDate = new Date(year, month, day, 0, 0, 0, 0);
        const dateStr = `${year}-${pad(month + 1)}-${pad(day)}`;
        const dow = cellDate.getDay();
        const calStatus = this.isDateOpenOnCalendar(dateStr, dow, settings, allBlocks);

        const isPast = cellDate < today;
        const isBeforeMin = cellDate < minAllowedDate;
        const isAfterMax = cellDate > maxAllowedDate;
        const isClosed = !calStatus.isOpen;

        const isSelectable = !isPast && !isBeforeMin && !isAfterMax && !isClosed;
        const isSelected = this.selectedDate === dateStr;
        const isToday = cellDate.getTime() === today.getTime();

        let cellClasses = ['cal-day-cell'];
        if (!isSelectable) {
          cellClasses.push('cal-day-disabled');
          if (isClosed && !isPast && !isBeforeMin && !isAfterMax) cellClasses.push('cal-day-closed');
        } else {
          cellClasses.push('cal-day-selectable');
          if (isSelected) cellClasses.push('cal-day-selected');
        }
        if (isToday) cellClasses.push('cal-day-today');

        let tooltip = calStatus.reason || 'Disponível para agendamento';
        if (isPast) {
          tooltip = 'Data que já passou';
        } else if (isBeforeMin) {
          tooltip = `Disponível apenas a partir de ${pad(minAllowedDate.getDate())}/${pad(minAllowedDate.getMonth() + 1)}`;
        } else if (isAfterMax) {
          tooltip = `Disponível apenas até ${pad(maxAllowedDate.getDate())}/${pad(maxAllowedDate.getMonth() + 1)}`;
        }

        html += `
          <button type="button" 
            class="${cellClasses.join(' ')}" 
            data-date="${dateStr}" 
            ${!isSelectable ? 'disabled' : ''}
            title="${tooltip}">
            <span class="cal-day-number">${day}</span>
            ${isToday ? '<span class="cal-today-dot"></span>' : ''}
          </button>
        `;
      }

      container.innerHTML = html;

      // Render 4-Week quickbar
      this.renderWeeksQuickbar();

      // Click event for selectable days
      container.querySelectorAll('.cal-day-selectable').forEach(cell => {
        cell.addEventListener('click', () => {
          this.selectedDate = cell.dataset.date;
          this.selectedTime = null;

          const stickyFooter = document.getElementById('booking-datetime-sticky-footer');
          if (stickyFooter) stickyFooter.style.display = 'none';

          container.querySelectorAll('.cal-day-selectable').forEach(c => c.classList.remove('cal-day-selected'));
          cell.classList.add('cal-day-selected');

          this.renderTimeSlots();

          // Rola sozinho até os horários para a cliente escolher
          setTimeout(() => {
            document.getElementById('booking-slots-wrapper')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 60);
        });
      });

      this.renderTimeSlots();
    }

    async renderTimeSlots() {
      const container = document.getElementById('slots-container');
      const headerDate = document.getElementById('slots-header-date');
      const subtitleText = document.getElementById('slots-subtitle-text');
      if (!container || !this.selectedDate) return;

      const dateObj = new Date(this.selectedDate + "T00:00:00");
      const dateFormatted = dateObj.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
      const capDate = dateFormatted.charAt(0).toUpperCase() + dateFormatted.slice(1);

      if (headerDate) {
        headerDate.textContent = `Horários para ${capDate}`;
      }
      if (subtitleText) {
        const staffName = this.selectedStaff ? this.selectedStaff.name : 'a profissional selecionada';
        subtitleText.textContent = `Horários livres com ${staffName}`;
      }

      container.innerHTML = `
        <div style="padding:22px;text-align:center;color:var(--text-muted);font-size:0.84rem;">
          <span style="display:inline-block;animation:spin 1s linear infinite;">⏳</span> Carregando horários disponíveis...
        </div>
      `;

      const duration = this.getTotalDuration();
      const staffId = this.selectedStaff ? this.selectedStaff.id : '';
      const activeList = this.getActiveSelectedServices();
      const primaryService = this.selectedService || (activeList && activeList[0]);
      const serviceId = primaryService ? primaryService.id : '';
      const slots = await window.AppStore.getAvailableSlots(this.selectedDate, duration, staffId, serviceId);

      if (!slots || slots.length === 0) {
        container.innerHTML = `
          <div class="slots-empty-state">
            <div style="font-size:1.8rem;margin-bottom:6px;">📅</div>
            <div style="font-weight:700;color:var(--color-forest,#0B2820);margin-bottom:4px;">Nenhum horário disponível para esta data</div>
            <div style="font-size:0.78rem;color:var(--text-muted,#6B7280);line-height:1.4;">
              Todos os horários já foram reservados ou o estúdio não possui disponibilidade neste dia. Por favor, escolha outra data no calendário.
            </div>
          </div>
        `;
        return;
      }

      // Group into Morning (< 12:00) and Afternoon/Evening (>= 12:00)
      const morningSlots = slots.filter(s => s.period === 'morning' || s.time < '12:00');
      const afternoonSlots = slots.filter(s => s.period !== 'morning' && s.time >= '12:00');

      let html = '';

      if (morningSlots.length > 0) {
        html += `
          <div class="slots-period-section">
            <div class="slots-period-header">
              <div class="slots-period-chip">
                <span>☀️</span>
                <span>Manhã</span>
              </div>
              <span class="slots-period-count">${morningSlots.length} horário${morningSlots.length > 1 ? 's' : ''} disponível${morningSlots.length > 1 ? 'is' : ''}</span>
            </div>
            <div class="slots-pills-grid">
              ${morningSlots.map(s => `
                <button type="button" class="slot-pill-btn ${this.selectedTime === s.time ? 'selected' : ''}" data-time="${s.time}">
                  ${s.time}
                </button>
              `).join('')}
            </div>
          </div>
        `;
      }

      if (afternoonSlots.length > 0) {
        html += `
          <div class="slots-period-section">
            <div class="slots-period-header">
              <div class="slots-period-chip">
                <span>🌅</span>
                <span>Tarde & Noite</span>
              </div>
              <span class="slots-period-count">${afternoonSlots.length} horário${afternoonSlots.length > 1 ? 's' : ''} disponível${afternoonSlots.length > 1 ? 'is' : ''}</span>
            </div>
            <div class="slots-pills-grid">
              ${afternoonSlots.map(s => `
                <button type="button" class="slot-pill-btn ${this.selectedTime === s.time ? 'selected' : ''}" data-time="${s.time}">
                  ${s.time}
                </button>
              `).join('')}
            </div>
          </div>
        `;
      }

      container.innerHTML = html;

      // Event listeners for clicking slots
      container.querySelectorAll('.slot-pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.selectedTime = btn.dataset.time;
          container.querySelectorAll('.slot-pill-btn').forEach(b => b.classList.remove('selected'));
          btn.classList.add('selected');

          // Update Sticky Footer
          const d = new Date(this.selectedDate + "T00:00:00");
          const weekdayShort = d.toLocaleDateString('pt-BR', { weekday: 'short' });
          const capWeekday = weekdayShort.charAt(0).toUpperCase() + weekdayShort.slice(1).replace('.', '');
          const dayNum = d.getDate();
          const monthShort = d.toLocaleDateString('pt-BR', { month: 'short' });
          const capMonth = monthShort.charAt(0).toUpperCase() + monthShort.slice(1).replace('.', '');
          const formattedStickyText = `${capWeekday}, ${dayNum} ${capMonth} • ${this.selectedTime}h`;

          const stickyTextEl = document.getElementById('sticky-selected-datetime-text');
          if (stickyTextEl) stickyTextEl.textContent = formattedStickyText;

          const stickyFooter = document.getElementById('booking-datetime-sticky-footer');
          if (stickyFooter) {
            stickyFooter.style.display = 'flex';
          }
        });
      });
    }

    // =========================================================================
    // ETAPA 5: Confirmação & Dados do Cliente
    // =========================================================================
    proceedToConfirm() {
      if (!this.selectedService || !this.selectedStaff || !this.selectedDate || !this.selectedTime) {
        window.AppRouter.showToast('Selecione todos os passos anteriores.');
        return;
      }

      const dateObj = new Date(this.selectedDate + "T00:00:00");
      const dateFormatted = dateObj.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });

      const badge = document.getElementById('badge-confirm-datetime');
      if (badge) badge.textContent = `${dateFormatted} às ${this.selectedTime}`;

      this.renderReviewSummary();
      this.goToStep('confirm');
      this.setConfirmPhase('review');
    }

    renderReviewSummary() {
      const ticketCard = document.getElementById('booking-card-ticket');
      const paymentCard = document.getElementById('booking-card-payment');
      if (!this.selectedService) return;

      const dateObj = new Date(this.selectedDate + "T00:00:00");
      const fullDateFormatted = dateObj.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
      const capFullDate = fullDateFormatted.charAt(0).toUpperCase() + fullDateFormatted.slice(1);

      const settings = window.AppStore.getSettings();
      const totalPrice = this.getTotalPrice();
      const totalDuration = this.getTotalDuration();

      const selectedList = this.getActiveSelectedServices();
      // Determine category badge text
      let catBadge = selectedList.length > 1
        ? `${selectedList.length} PROCEDIMENTOS`
        : (this.selectedCategory || 'PROCEDIMENTO').toUpperCase();
      const allCatsLower = selectedList.map(s => ((s.category || '') + ' ' + (s.name || '')).toLowerCase()).join(' ');
      if (selectedList.length === 1) {
        if (allCatsLower.includes('bronze')) {
          catBadge = 'BRONZE';
        } else if (allCatsLower.includes('unha') || allCatsLower.includes('nail') || allCatsLower.includes('alongamento') || allCatsLower.includes('fibra') || allCatsLower.includes('gel')) {
          catBadge = 'NAILS';
        }
      }

      const multiBreakdownHtml = selectedList.length > 1 ? `
        <div class="ticket-multi-services-list">
          ${selectedList.map(s => `
            <div class="ticket-multi-svc-row">
              <span>• ${s.name} <small style="color:#64748B;">(${this.formatDurationLabel(s.duration)})</small></span>
              <strong>R$ ${Number(s.price || 0).toFixed(2).replace('.', ',')}</strong>
            </div>
          `).join('')}
        </div>
      ` : '';

      // CARD 1: RESUMO DO PROCEDIMENTO (FORMATO TICKET)
      if (ticketCard) {
        ticketCard.innerHTML = `
          <div class="ticket-header">
            <span class="ticket-category-badge">${catBadge}</span>
            <span class="ticket-price">R$ ${totalPrice.toFixed(2).replace('.', ',')}</span>
          </div>
          <div class="ticket-service-name">${this.getCombinedServiceName()}</div>
          ${multiBreakdownHtml}
          <div class="ticket-details-grid">
            <div class="ticket-detail-item">
              <div class="ticket-icon-wrap">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              </div>
              <div>
                <span class="ticket-detail-label">Profissional</span>
                <strong class="ticket-detail-val">${this.selectedStaff ? this.selectedStaff.name : 'Profissional'}</strong>
              </div>
            </div>
            <div class="ticket-detail-item">
              <div class="ticket-icon-wrap">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              </div>
              <div>
                <span class="ticket-detail-label">Data</span>
                <strong class="ticket-detail-val">${capFullDate}</strong>
              </div>
            </div>
            <div class="ticket-detail-item">
              <div class="ticket-icon-wrap">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              </div>
              <div>
                <span class="ticket-detail-label">Horário</span>
                <strong class="ticket-detail-val">${this.selectedTime}h (${totalDuration} min)</strong>
              </div>
            </div>
          </div>
        `;
      }

      // CARD 2: CONDIÇÕES DE PAGAMENTO DINÂMICAS CONFORME CONFIGURAÇÃO DO STUDIO E DO PROCEDIMENTO
      const requireApproval = settings.requireManualApproval !== false;
      const depInfo = this.calculateDepositInfo(totalPrice, this.selectedService);
      const depositVal = depInfo.depositVal;
      const remainingVal = depInfo.remainingVal;

      const allowedModes = this.getAllowedPaymentModes(selectedList, settings);
      if (!this.selectedPaymentMode || !allowedModes.includes(this.selectedPaymentMode)) {
        if (allowedModes.includes('deposit')) {
          this.selectedPaymentMode = 'deposit';
        } else if (allowedModes.includes('salon')) {
          this.selectedPaymentMode = 'salon';
        } else {
          this.selectedPaymentMode = allowedModes[0];
        }
      }

      const curMode = this.selectedPaymentMode;
      const isSalon = curMode === 'salon';
      const isDeposit = curMode === 'deposit';
      const isFull = curMode === 'full';

      if (paymentCard) {
        let cardsHtml = '';

        // OPÇÃO 1: PAGAR NO SALÃO (Sem pré-pagamento online)
        if (allowedModes.includes('salon')) {
          const isAct = isSalon;
          cardsHtml += `
            <div class="payment-rectangle ${isAct ? 'active' : ''}" data-mode="salon" id="choice-deposit-salon">
              <div class="payment-rect-top">
                <div class="payment-rect-header-left">
                  <span class="payment-rect-radio-dot"></span>
                  <span class="payment-rect-title">Pagar no Salão (Presencial)</span>
                </div>
                <span class="payment-rect-badge ${isAct ? 'active' : ''}">Sem Pré-pagamento</span>
              </div>
              <div class="payment-rect-amount-row">
                <span class="payment-rect-now-label">Pagar agora online:</span>
                <span class="payment-rect-val" style="color:#059669;">R$ 0,00</span>
              </div>
              <div class="payment-rect-remaining-text">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;flex-shrink:0;color:#059669;"><polyline points="20 6 9 17 4 12"/></svg>
                <span>Pague o valor integral de <strong>R$ ${totalPrice.toFixed(2).replace('.', ',')}</strong> no dia do atendimento diretamente no estúdio.</span>
              </div>
            </div>
          `;
        }

        // OPÇÃO 2: PAGAR SINAL DE RESERVA VIA PIX
        if (allowedModes.includes('deposit')) {
          const isAct = isDeposit;
          cardsHtml += `
            <div class="payment-rectangle ${isAct ? 'active' : ''}" data-mode="deposit" id="choice-deposit-30">
              <div class="payment-rect-top">
                <div class="payment-rect-header-left">
                  <span class="payment-rect-radio-dot"></span>
                  <span class="payment-rect-title">${depInfo.titleLabel}</span>
                </div>
                <span class="payment-rect-badge ${isAct ? 'active' : ''}">${requireApproval ? 'Envia p/ Análise' : 'Garante o Horário'}</span>
              </div>
              <div class="payment-rect-amount-row">
                <span class="payment-rect-now-label">Pagar agora via PIX:</span>
                <span class="payment-rect-val">R$ ${depositVal.toFixed(2).replace('.', ',')}</span>
              </div>
              <div class="payment-rect-remaining-text">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;flex-shrink:0;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                <span>Restante de <strong>R$ ${remainingVal.toFixed(2).replace('.', ',')}</strong> a pagar no salão no dia do atendimento</span>
              </div>
            </div>
          `;
        }

        // OPÇÃO 3: PAGAR VALOR TOTAL (100% QUITADO VIA PIX)
        if (allowedModes.includes('full')) {
          const isAct = isFull;
          cardsHtml += `
            <div class="payment-rectangle ${isAct ? 'active' : ''}" data-mode="full" id="choice-deposit-full">
              <div class="payment-rect-top">
                <div class="payment-rect-header-left">
                  <span class="payment-rect-radio-dot"></span>
                  <span class="payment-rect-title">Pagar Valor Total (100%)</span>
                </div>
                <span class="payment-rect-badge ${isAct ? 'active' : ''}">${requireApproval ? '100% PIX • Análise' : 'Sem Pendências'}</span>
              </div>
              <div class="payment-rect-amount-row">
                <span class="payment-rect-now-label">Pagar agora via PIX:</span>
                <span class="payment-rect-val">R$ ${totalPrice.toFixed(2).replace('.', ',')}</span>
              </div>
              <div class="payment-rect-remaining-text">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;flex-shrink:0;"><polyline points="20 6 9 17 4 12"/></svg>
                <span><strong>Nada a pagar no salão</strong> no dia do atendimento (procedimento 100% quitado)</span>
              </div>
            </div>
          `;
        }

        let auxText = '';
        if (requireApproval) {
          auxText = isSalon
            ? 'Sua solicitação entra em análise e a confirmação chega no seu WhatsApp. O pagamento será acertado no estúdio no dia.'
            : 'Mesmo após pagar o PIX, seu agendamento entra em análise e só é confirmado após o aceite da nossa equipe no WhatsApp.';
        } else if (isSalon) {
          auxText = 'Seu horário ficará reservado. Você acerta o pagamento no dia do procedimento via Cartão, PIX ou Dinheiro no balcão.';
        } else if (isFull) {
          auxText = 'Seu agendamento ficará 100% quitado agora via PIX, sem pendências financeiras no dia do atendimento.';
        } else {
          auxText = `O sinal (${depInfo.shortLabel}) garante seu horário exclusivo na agenda. O restante é pago no dia.`;
        }

        const approvalNoticeHtml = requireApproval ? `
          <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:12px 14px;display:flex;gap:10px;align-items:flex-start;margin-top:12px;">
            <span style="font-size:1.1rem;line-height:1.2;">⏳</span>
            <div style="font-size:0.78rem;color:#78350F;line-height:1.45;">
              <strong>Aprovação manual ativa:</strong> mesmo após o pagamento do PIX, seu pedido entra <strong>Em Análise</strong> e você recebe a confirmação final no <strong>WhatsApp</strong> assim que nossa equipe aceitar. Caso não haja disponibilidade, o valor pago é devolvido integralmente.
            </div>
          </div>
        ` : '';

        paymentCard.innerHTML = `
          <div class="payment-card-header">
            <div>
              <span class="payment-card-title">Como prefere pagar?</span>
              <p style="font-size:0.75rem;color:#64748B;margin:2px 0 0 0;">Escolha a condição de pagamento mais conveniente para você</p>
            </div>
            <span class="payment-card-badge">${isSalon ? 'No Salão' : 'PIX Instantâneo'}</span>
          </div>

          <div class="payment-rectangles-stack">
            ${cardsHtml}
          </div>

          ${approvalNoticeHtml}

          <p class="payment-auxiliary-text">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            <span>${auxText}</span>
          </p>
        `;

        paymentCard.querySelectorAll('.payment-rectangle').forEach(rect => {
          rect.addEventListener('click', () => {
            this.selectedPaymentMode = rect.dataset.mode;
            this.renderReviewSummary();
          });
        });
      }

      // CARD 3: Lógica condicional da pergunta de alongamento anterior
      const isNails = allCatsLower.includes('unha') || allCatsLower.includes('nail') || allCatsLower.includes('alongamento') || allCatsLower.includes('fibra') || allCatsLower.includes('gel') || allCatsLower.includes('manicure');
      const nailsGroup = document.getElementById('previous-nails-group');
      if (nailsGroup) {
        nailsGroup.style.display = isNails ? 'block' : 'none';
      }

      // BOTÃO DE FINALIZAÇÃO:
      this.updateConfirmButtonText();
    }

    async handleSubmitBooking() {
      if (this._isSubmittingBooking) return;
      const name = document.getElementById('client-name').value.trim();
      const phone = document.getElementById('client-phone').value.trim();
      const notes = document.getElementById('client-notes').value.trim();
      const hasPreviousNails = document.querySelector('#previous-nails-group .radio-pill.active')?.textContent.trim() || 'Não';

      const phoneDigits = phone.replace(/\D/g, '');
      if (!name || phoneDigits.length < 10) {
        window.AppRouter.showToast('Informe seu nome e WhatsApp com DDD.', 'error');
        return;
      }

      const submitBtn = document.querySelector('#client-booking-form button[type="submit"]');
      const submitBtnText = document.getElementById('btn-submit-booking-text');
      const prevBtnText = submitBtnText ? submitBtnText.textContent : '';
      this._isSubmittingBooking = true;
      if (submitBtn) submitBtn.disabled = true;
      if (submitBtnText) submitBtnText.textContent = 'Finalizando agendamento...';

      const totalPrice = this.getTotalPrice();
      const totalDuration = this.getTotalDuration();
      const depInfo = this.calculateDepositInfo(totalPrice, this.selectedService);
      const isFull = this.selectedPaymentMode === 'full';
      const isSalon = this.selectedPaymentMode === 'salon';
      const depositVal = isFull ? totalPrice : (isSalon ? 0 : depInfo.depositVal);

      const selectedList = this.getActiveSelectedServices();
      const primaryService = selectedList[0] || this.selectedService;
      const extraServices = selectedList.slice(1);

      const bookingData = {
        clientName: name,
        clientPhone: phone,
        serviceId: primaryService.id,
        serviceName: this.getCombinedServiceName(),
        servicePrice: Number(primaryService.price || 0),
        staffId: this.selectedStaff ? this.selectedStaff.id : 'stf-1',
        staffName: this.selectedStaff ? this.selectedStaff.name : 'Profissional',
        addons: extraServices.map(a => ({ id: a.id, name: a.name, price: Number(a.price || 0), duration: Number(a.duration || 60) })),
        totalPrice: totalPrice,
        date: this.selectedDate,
        time: this.selectedTime,
        duration: totalDuration,
        notes: notes,
        hasPreviousNails: hasPreviousNails,
        chosenPaymentMode: this.selectedPaymentMode || 'salon',
        pixDepositAmount: depositVal
      };

      if (this.usePackageCredit && this.matchedClientPackage) {
        bookingData.isPackageSession = true;
        bookingData.clientPackageId = this.matchedClientPackage.id;
        bookingData.packageName = this.matchedClientPackage.packageName;
        bookingData.totalPrice = 0;
        bookingData.pixDepositAmount = 0;
        bookingData.status = 'pending_package_approval';
        bookingData.pixStatus = 'exempt';
        bookingData.chosenPaymentMode = 'package_credit';
        bookingData.notes = `[Sessão de Pacote: ${this.matchedClientPackage.packageName}] ${notes}`;
      }

      try {
        const appointment = await window.AppStore.createAppointment(bookingData);
        this.currentAppointment = appointment;

        if (bookingData.isPackageSession || isSalon || appointment.status === 'confirmed') {
          this.renderSuccessScreen(appointment);
        } else if (appointment.status === 'pending_pix') {
          this.renderPixPaymentScreen(appointment);
        } else {
          this.renderSuccessScreen(appointment);
        }
      } catch (err) {
        window.AppRouter.showToast((err && err.message) ? err.message : 'Erro ao criar agendamento. Tente novamente.', 'error');
      } finally {
        this._isSubmittingBooking = false;
        if (submitBtn) submitBtn.disabled = false;
        if (submitBtnText && prevBtnText) submitBtnText.textContent = prevBtnText;
      }
    }

    // =========================================================================
    // ETAPA 6: Pagamento do Sinal PIX
    // =========================================================================
    renderPixPaymentScreen(appointment) {
      this.goToStep('pix');
      const container = document.getElementById('booking-step-pix-container');
      if (!container) return;

      const settings = window.AppStore.getSettings() || {};
      const pixPaymentData = appointment.pixPaymentData || {};
      const depInfo = this.calculateDepositInfo(appointment.totalPrice || 0);
      const depositVal = Number(appointment.pixDepositAmount) || (this.selectedPaymentMode === 'full' ? appointment.totalPrice : depInfo.depositVal);
      const remainingVal = Math.max(0, appointment.totalPrice - depositVal);
      const isFull = (depositVal >= appointment.totalPrice);
      const requiresApproval = Boolean(
        appointment.requiresManualApproval ||
        pixPaymentData.requiresManualApproval ||
        settings.requireManualApproval !== false
      );
      const pixPayload = pixPaymentData.qrCode || `00020126580014BR.GOV.BCB.PIX0114${settings.pixKey || ''}520400005303986540${depositVal.toFixed(2)}5802BR5913${encodeURIComponent(settings.pixHolder || settings.studioName || 'Estúdio')}6009Sao Paulo62070503***6304`;
      const pixKey = pixPaymentData.pixKey || settings.pixKey || '';

      // QR Code Oficial retornado pelo Mercado Pago / Banco Central (base64) com fallback de alta resolução
      const rawBase64 = pixPaymentData.qrCodeBase64;
      const officialQrSrc = rawBase64 
        ? (rawBase64.startsWith('data:') ? rawBase64 : `data:image/png;base64,${rawBase64}`)
        : `https://api.qrserver.com/v1/create-qr-code/?size=250x250&margin=8&data=${encodeURIComponent(pixPayload)}`;

      const approvalPixBanner = requiresApproval ? `
        <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:10px 12px;margin:0 0 14px 0;text-align:left;font-size:0.76rem;color:#78350F;line-height:1.45;">
          ⏳ <strong>Aprovação manual ativa:</strong> após pagar o PIX, seu agendamento entra <strong>Em Análise</strong> e a confirmação final será enviada no seu WhatsApp. Se não houver disponibilidade, fazemos a devolução do valor.
        </div>
      ` : '';

      container.innerHTML = `
        <div class="pix-clean-card">
          <div class="pix-timer-badge">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            <span id="pix-countdown-display">15:00 min restantes</span>
          </div>

          <div style="font-size:0.80rem;font-weight:700;color:var(--color-gold-dark,#8C6D3B);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:2px;">
            ${isFull ? 'Pagamento Total (100%)' : `Sinal de Reserva (${depInfo.shortLabel})`}
          </div>
          <h3 style="font-size:1.75rem;font-weight:800;color:#064E3B;margin:0 0 4px 0;font-family:var(--font-sans);font-variant-numeric:tabular-nums lining-nums;letter-spacing:-0.01em;">
            R$ ${depositVal.toFixed(2).replace('.', ',')}
          </h3>
          <p style="font-size:0.78rem;color:#64748B;margin:0 0 14px 0;">
            ${isFull ? 'Procedimento 100% quitado antecipadamente via PIX' : `Restante de R$ ${remainingVal.toFixed(2).replace('.', ',')} a acertar no estúdio`}
          </p>

          ${approvalPixBanner}

          <div class="pix-qr-wrapper">
            <img src="${officialQrSrc}" alt="QR Code PIX Oficial" style="width:190px;height:190px;display:block;margin:0 auto;border-radius:8px;object-fit:contain;" id="pix-qr-image" onerror="this.onerror=null;this.src='https://api.qrserver.com/v1/create-qr-code/?size=250x250&margin=8&data=${encodeURIComponent(pixPayload)}';">
          </div>

          <div style="font-size:0.76rem;color:#475569;margin:-6px 0 16px 0;display:flex;align-items:center;justify-content:center;gap:6px;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:15px;height:15px;color:#059669;"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            <span>Aponte a câmera do aplicativo do seu banco para pagar</span>
          </div>

          <!-- Botão Principal de Copiar Código Pix -->
          <button type="button" class="btn-copy-pix-main" id="btn-copy-pix">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="width:18px;height:18px;"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span id="btn-copy-pix-text">Copiar Código Pix (Copia e Cola)</span>
          </button>

          <!-- AVISO PISCANTE APÓS COPIAR -->
          <div class="pix-copied-alert" id="pix-copied-notice">
            <div class="pix-copied-pulse-dot"></div>
            <div class="pix-copied-content">
              <strong class="pix-copied-title">Código Pix Copiado com sucesso!</strong>
              <p class="pix-copied-text">
                ${requiresApproval
                  ? 'Abra o app do seu banco e efetue o pagamento. <strong>Não feche esta página</strong>: assim que identificarmos o PIX, seu agendamento entrará <strong>Em Análise</strong> e você receberá a confirmação no WhatsApp.'
                  : 'Abra o app do seu banco e efetue o pagamento. <strong>Não feche esta página</strong>: a confirmação é <strong>100% automática</strong> e sua vaga será liberada na agenda assim que o pagamento for concluído.'}
              </p>
            </div>
          </div>

          <div class="pix-status-polling">
            <div class="pulse-indicator"></div>
            <span>${requiresApproval ? 'Aguardando pagamento PIX... após pago, o horário entra em análise' : 'Aguardando pagamento... confirmação 100% automática'}</span>
          </div>

          <div style="margin-top:14px;padding-top:10px;border-top:1px dashed #F1F5F9;">
            <a href="https://api.whatsapp.com/send?phone=${settings.phone || ''}&text=${encodeURIComponent('Olá! Estou na tela de pagamento PIX e gostaria de tirar uma dúvida.')}" target="_blank" style="font-size:0.75rem;color:#64748B;text-decoration:none;display:inline-flex;align-items:center;gap:4px;">
              <span>Precisa de ajuda? Falar no WhatsApp</span>
            </a>
          </div>
        </div>
      `;

      // Copy Button with Pulse Animation Activation
      document.getElementById('btn-copy-pix')?.addEventListener('click', () => {
        navigator.clipboard.writeText(pixPayload).then(() => {
          const btn = document.getElementById('btn-copy-pix');
          const btnText = document.getElementById('btn-copy-pix-text');
          const notice = document.getElementById('pix-copied-notice');

          if (btn) btn.classList.add('copied');
          if (btnText) btnText.textContent = '✓ Código Pix Copiado com Sucesso!';
          if (notice) notice.style.display = 'flex';

          window.AppRouter.showToast('Código Pix copiado! Aguardando pagamento...');
        }).catch(() => {
          const notice = document.getElementById('pix-copied-notice');
          if (notice) notice.style.display = 'flex';
        });
      });

      // Countdown Timer
      this.startPixCountdown(appointment.expiresAt);

      if (appointment.id && appointment.accessToken) {
        window.AppStore.setAppointmentAccessToken(appointment.id, appointment.accessToken);
      }

      // Start Real-Time Polling for Automatic Webhook Confirmation!
      this.startPollingPaymentStatus(appointment.id, appointment.accessToken || null);
    }

    startPollingPaymentStatus(aptId, accessToken = null) {
      if (this.pixPollingInterval) clearInterval(this.pixPollingInterval);

      this.pixPollingInterval = setInterval(async () => {
        if (typeof document !== 'undefined' && document.hidden) return;
        try {
          const apt = await window.AppStore.getAppointmentById(aptId, accessToken);
          if (apt && (apt.status === 'confirmed' || apt.pixStatus === 'paid')) {
            clearInterval(this.pixPollingInterval);
            if (this.pixTimerInterval) clearInterval(this.pixTimerInterval);
            window.AppRouter.showToast(
              apt.status === 'pending_approval'
                ? 'PIX recebido! Seu agendamento entrou em análise.'
                : 'Pagamento confirmado automaticamente!'
            );
            this.renderSuccessScreen(apt);
          }
        } catch (e) {
          console.warn("Polling error:", e);
        }
      }, 4000);
    }

    startPixCountdown(expiresAtStr) {
      if (this.pixTimerInterval) clearInterval(this.pixTimerInterval);

      const parsedExp = expiresAtStr ? new Date(expiresAtStr).getTime() : NaN;
      const expiresAt = !isNaN(parsedExp) ? parsedExp : (Date.now() + 15 * 60 * 1000);
      const display = document.getElementById('pix-countdown-display');

      const update = () => {
        const diff = expiresAt - Date.now();
        if (diff <= 0) {
          clearInterval(this.pixTimerInterval);
          if (this.pixPollingInterval) clearInterval(this.pixPollingInterval);
          if (display) display.textContent = "Tempo esgotado";
          window.AppRouter.showToast('Tempo de reserva expirado.');
          return;
        }
        const mins = Math.floor(diff / 60000);
        const secs = Math.floor((diff % 60000) / 1000);
        if (display) {
          display.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')} min restantes`;
        }
      };

      update();
      this.pixTimerInterval = setInterval(update, 1000);
    }

    // =========================================================================
    // ETAPA 7: Tela de Sucesso
    // =========================================================================
    renderSuccessScreen(appointment) {
      this.goToStep('success');
      if (this.pixTimerInterval) clearInterval(this.pixTimerInterval);
      if (this.pixPollingInterval) clearInterval(this.pixPollingInterval);

      const container = document.getElementById('booking-step-success-container');
      if (!container) return;

      const isPendingApproval = appointment.status === 'pending_approval';
      const isSalon = appointment.chosenPaymentMode === 'salon' || appointment.pixStatus === 'waived';
      const isFull = appointment.chosenPaymentMode === 'full' || (Number(appointment.pixDepositAmount) >= Number(appointment.totalPrice));
      const isPixPaid = appointment.pixStatus === 'paid' && Number(appointment.pixDepositAmount || 0) > 0;

      const isPackage = appointment.isPackageSession || appointment.chosenPaymentMode === 'package_credit';
      let payStatusBadge = '';
      let waPaymentTxt = '';
      if (isPackage) {
        payStatusBadge = `
          <div style="font-size:0.75rem;color:#6D28D9;margin-top:8px;font-weight:600;background:#EDE9FE;border:1px solid #DDD6FE;padding:6px 10px;border-radius:6px;display:flex;align-items:center;gap:6px;">
            <span>🎟️ Sessão agendada pelo Pacote (${appointment.packageName || 'Pacote de Sessões'}) • Valor R$ 0,00</span>
          </div>
        `;
        waPaymentTxt = `🎟️ Pagamento: Sessão agendada pelo Pacote (${appointment.packageName || 'Pacote de Sessões'}) - Valor R$ 0,00`;
      } else if (isPendingApproval) {
        if (isPixPaid) {
          const dep = Number(appointment.pixDepositAmount || 0);
          const rem = Math.max(0, Number(appointment.totalPrice || 0) - dep);
          const depStr = dep.toFixed(2).replace('.', ',');
          const remStr = rem.toFixed(2).replace('.', ',');
          payStatusBadge = `
            <div style="font-size:0.75rem;color:#065F46;margin-top:8px;font-weight:600;background:#DCFCE7;border:1px solid #86EFAC;padding:8px 10px;border-radius:6px;display:flex;align-items:center;gap:6px;">
              <span>✓ ${isFull ? `PIX de R$ ${depStr} recebido (100% quitado)` : `Sinal PIX de R$ ${depStr} recebido (Restante R$ ${remStr} no dia)`} • ⏳ Em análise</span>
            </div>
          `;
          waPaymentTxt = isFull
            ? `💳 PIX de R$ ${depStr} pago (100% quitado) • ⏳ Aguardando análise da equipe`
            : `💳 Sinal PIX de R$ ${depStr} pago (Restante de R$ ${remStr} no estúdio) • ⏳ Aguardando análise da equipe`;
        } else {
          payStatusBadge = `
            <div style="font-size:0.75rem;color:#92400E;margin-top:8px;font-weight:600;background:#FEF3C7;border:1px solid #FDE68A;padding:8px 10px;border-radius:6px;display:flex;align-items:center;gap:6px;">
              <span>⏳ Solicitação em análise • Sem cobrança agora (R$ ${Number(appointment.totalPrice || 0).toFixed(2).replace('.', ',')} no dia)</span>
            </div>
          `;
          waPaymentTxt = `⏳ Status: Solicitação em análise (R$ ${Number(appointment.totalPrice || 0).toFixed(2).replace('.', ',')} no dia do atendimento)`;
        }
      } else if (isSalon) {
        payStatusBadge = `
          <div style="font-size:0.75rem;color:#1E293B;margin-top:8px;font-weight:600;background:#F1F5F9;border:1px solid #CBD5E1;padding:6px 10px;border-radius:6px;display:flex;align-items:center;gap:6px;">
            <span>📍 Pagamento Presencial: R$ ${Number(appointment.totalPrice || 0).toFixed(2).replace('.', ',')} a pagar no estúdio no dia</span>
          </div>
        `;
        waPaymentTxt = `💵 Pagamento: No salão no dia do atendimento (R$ ${Number(appointment.totalPrice || 0).toFixed(2).replace('.', ',')})`;
      } else if (isFull) {
        payStatusBadge = `
          <div style="font-size:0.75rem;color:#065F46;margin-top:8px;font-weight:600;background:#DCFCE7;border:1px solid #86EFAC;padding:6px 10px;border-radius:6px;display:flex;align-items:center;gap:6px;">
            <span>✓ Procedimento 100% quitado antecipadamente via PIX</span>
          </div>
        `;
        waPaymentTxt = `✅ Pagamento: 100% Quitado via PIX (R$ ${Number(appointment.totalPrice || 0).toFixed(2).replace('.', ',')})`;
      } else {
        const dep = Number(appointment.pixDepositAmount || 0);
        const rem = Math.max(0, Number(appointment.totalPrice || 0) - dep);
        payStatusBadge = `
          <div style="font-size:0.75rem;color:#065F46;margin-top:8px;font-weight:600;background:#DCFCE7;border:1px solid #86EFAC;padding:6px 10px;border-radius:6px;display:flex;align-items:center;gap:6px;">
            <span>✓ Sinal de R$ ${dep.toFixed(2).replace('.', ',')} pago via PIX • Restante de R$ ${rem.toFixed(2).replace('.', ',')} no dia</span>
          </div>
        `;
        waPaymentTxt = `💳 Pagamento: Sinal de R$ ${dep.toFixed(2).replace('.', ',')} pago via PIX (Restante de R$ ${rem.toFixed(2).replace('.', ',')} no estúdio)`;
      }

      const settings = window.AppStore.getSettings() || {};
      const cleanPhone = (settings.phone || '').replace(/\D/g, '');
      const fullStudioPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
      const waMsg = encodeURIComponent(
        (isPendingApproval
          ? `Olá! Acabei de enviar a solicitação de agendamento #${appointment.id} no site e aguardo a análise:\n\n`
          : `Olá, ${settings.studioName || window.__TENANT__?.name || 'equipe'}! Acabei de realizar o agendamento #${appointment.id} no site:\n\n`) +
        `💅 Procedimento: ${appointment.serviceName}\n` +
        `📅 Data: ${appointment.date} às ${appointment.time}h\n` +
        `👩‍💼 Profissional: ${appointment.staffName || 'Profissional'}\n` +
        `👤 Cliente: ${appointment.clientName}\n` +
        `${waPaymentTxt}\n\n` +
        (isPendingApproval ? `Aguardo a confirmação de disponibilidade!` : `Gostaria de confirmar o agendamento!`)
      );
      const waLink = `https://api.whatsapp.com/send?phone=${fullStudioPhone}&text=${waMsg}`;

      const iconHtml = isPendingApproval
        ? `<div style="width:56px;height:56px;border-radius:50%;background:#FEF3C7;color:#B45309;display:flex;align-items:center;justify-content:center;margin:0 auto 14px auto;border:1px solid #FDE68A;">
             <svg style="width:28px;height:28px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
           </div>`
        : `<div style="width:52px;height:52px;border-radius:50%;background:#D1FAE5;color:#065F46;display:flex;align-items:center;justify-content:center;margin:0 auto 14px auto;">
             <svg style="width:28px;height:28px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
           </div>`;

      const titleText = isPendingApproval
        ? (isPixPaid ? 'PIX Recebido! Agendamento em Análise' : 'Solicitação em Análise!')
        : 'Agendamento Confirmado!';
      const subtitleHtml = isPendingApproval
        ? `<p style="font-size:0.84rem;color:var(--text-muted);max-width:380px;margin:4px auto 16px auto;line-height:1.45;">
             ${isPixPaid
               ? `Recebemos seu pagamento PIX e seu pedido (código <strong>${appointment.id}</strong>) entrou em análise. Assim que nossa equipe aceitar, você receberá a confirmação final no <strong>WhatsApp</strong>.`
               : `Recebemos seu pedido (código <strong>${appointment.id}</strong>). Assim que nossa equipe confirmar a disponibilidade, você receberá a confirmação no seu <strong>WhatsApp</strong>.`}
           </p>`
        : `<div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:18px;">
             Código de reserva: <strong>${appointment.id}</strong>
           </div>`;

      container.innerHTML = `
        <div style="text-align:center;padding:24px 10px;">
          ${iconHtml}

          <h2 style="font-size:1.4rem;font-weight:700;color:var(--text-main);margin-bottom:2px;">
            ${titleText}
          </h2>
          ${subtitleHtml}

          <div class="review-selection-card" style="text-align:left;background:#FFFFFF;border-radius:12px;padding:16px;border:1px solid var(--border-soft,#E5E7EB);box-shadow:0 2px 8px rgba(0,0,0,0.04);">
            <div style="font-weight:700;font-size:1.05rem;color:var(--color-forest,#0B2820);">${appointment.serviceName}</div>
            <div style="font-size:0.8rem;color:var(--text-muted);margin-top:4px;">
              👩‍💼 Profissional: <strong>${appointment.staffName || 'Profissional'}</strong>
            </div>
            <div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">
              📅 Data: ${appointment.date} às ${appointment.time}h (${appointment.duration} min)
            </div>
            <div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">
              Cliente: ${appointment.clientName} (${appointment.clientPhone})
            </div>
            <div style="display:flex;justify-content:space-between;margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-soft,#E5E7EB);font-size:0.95rem;font-weight:700;">
              <span>Valor Total:</span>
              <span>R$ ${Number(appointment.totalPrice || 0).toFixed(2).replace('.', ',')}</span>
            </div>
            ${payStatusBadge}
          </div>

          <div style="display:flex;flex-direction:column;gap:10px;margin-top:22px;">
            <a href="${waLink}" target="_blank" class="btn btn-block" style="background:#15803D;color:#FFF;display:flex;align-items:center;justify-content:center;gap:8px;font-weight:700;text-decoration:none;border-radius:10px;padding:12px 16px;box-shadow:0 2px 6px rgba(21,128,61,0.25);">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px;"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
              <span>Enviar Confirmação no WhatsApp</span>
            </a>
            <button type="button" class="btn btn-outline btn-block" onclick="window.BookingController.resetBooking();">
              Fazer Outro Agendamento
            </button>
            <button type="button" class="btn btn-ghost btn-block" style="color:var(--text-muted);font-size:0.84rem;" onclick="window.location.hash='#/home';location.reload();">
              Voltar ao Início do Site
            </button>
          </div>
        </div>
      `;
    }

    // =========================================================================
    // CLIENT PACKAGES & SESSIONS LOGIC (PUNCH-CARD / WALLET)
    // =========================================================================
    async checkPhoneForPackage(phoneStr) {
      const noticeEl = document.getElementById('package-match-notice');
      if (!noticeEl) return;

      const clean = (phoneStr || '').replace(/\D/g, '');
      if (clean.length < 10) {
        noticeEl.style.display = 'none';
        noticeEl.innerHTML = '';
        this.matchedClientPackage = null;
        this.usePackageCredit = false;
        this.updateConfirmButtonText();
        return;
      }

      const packages = await window.AppStore.getClientPackagesByPhone(clean);
      this.lastLookedUpPackages = packages || [];
      this.lastLookedUpPhone = phoneStr || clean;
      const activePkg = (packages || []).find(p => p.status === 'active' && p.remainingSessions > 0);

      if (activePkg) {
        this.matchedClientPackage = activePkg;
        this.usePackageCredit = true;
        noticeEl.style.display = 'block';
        noticeEl.innerHTML = `
          <div class="package-applied-box" style="background:#FAF5FF;border:1px solid #DDD6FE;border-radius:10px;padding:12px;margin-top:8px;">
            <div style="display:flex;align-items:flex-start;gap:10px;">
              <span style="font-size:1.4rem;line-height:1;">🎟️</span>
              <div style="flex:1;">
                <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
                  <strong style="color:#6D28D9;font-size:0.9rem;">Pacote Encontrado: ${activePkg.packageName}</strong>
                  <span class="badge" style="background:#EDE9FE;color:#6D28D9;border:1px solid #DDD6FE;font-size:0.72rem;font-weight:700;">
                    ${activePkg.remainingSessions} de ${activePkg.totalSessions} sessões livres
                  </span>
                </div>
                <div style="font-size:0.75rem;color:var(--text-muted);margin:3px 0 8px 0;">
                  Validade: até ${this.formatPackageDate(activePkg.expiresAt)}
                </div>
                <label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;font-weight:600;color:#4C1D95;cursor:pointer;background:#FFFFFF;padding:8px 10px;border-radius:6px;border:1px solid #C4B5FD;">
                  <input type="checkbox" id="chk-use-package-credit" checked onchange="BookingController.toggleUsePackageCredit(this.checked)">
                  <span>Utilizar 1 sessão deste pacote (Total: <strong>R$ 0,00</strong> • Sem cobrança de sinal)</span>
                </label>
              </div>
            </div>
          </div>
        `;
        this.updateConfirmButtonText();
      } else {
        noticeEl.style.display = 'none';
        noticeEl.innerHTML = '';
        this.matchedClientPackage = null;
        this.usePackageCredit = false;
        this.updateConfirmButtonText();
      }
    }

    toggleUsePackageCredit(checked) {
      this.usePackageCredit = Boolean(checked);
      this.updateConfirmButtonText();
      const mini = document.getElementById('contact-mini-summary');
      if (mini && this.selectedService) {
        const d = new Date(this.selectedDate + 'T00:00:00');
        const dateTxt = d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
        const price = this.getTotalPrice();
        const depInfo = this.calculateDepositInfo(price, this.selectedService);
        const isFull = this.selectedPaymentMode === 'full';
        const isSalon = this.selectedPaymentMode === 'salon';

        const requireApproval = window.AppStore.getSettings()?.requireManualApproval !== false;
        let payTxt = '';
        if (this.usePackageCredit && this.matchedClientPackage) {
          payTxt = `Sessão do Pacote: <strong>R$ 0,00</strong> (${this.matchedClientPackage.packageName})`;
        } else if (requireApproval) {
          if (isSalon) {
            payTxt = `Valor no estúdio: <strong>R$ ${price.toFixed(2).replace('.', ',')}</strong> (Sem cobrança agora • Em análise)`;
          } else if (isFull) {
            payTxt = `Pagar agora via PIX: <strong>R$ ${price.toFixed(2).replace('.', ',')}</strong> (100% PIX • Sujeito à análise)`;
          } else {
            payTxt = `Sinal agora via PIX: <strong>R$ ${depInfo.depositVal.toFixed(2).replace('.', ',')}</strong> (Sujeito à análise • Restante no estúdio)`;
          }
        } else if (isSalon) {
          payTxt = `Total no estúdio: <strong>R$ ${price.toFixed(2).replace('.', ',')}</strong> (Pagar no salão)`;
        } else if (isFull) {
          payTxt = `Pagar agora via PIX: <strong>R$ ${price.toFixed(2).replace('.', ',')}</strong> (100% Quitado)`;
        } else {
          payTxt = `Sinal agora: <strong>R$ ${depInfo.depositVal.toFixed(2).replace('.', ',')}</strong> (Restante no estúdio)`;
        }

        mini.innerHTML = `
          <div class="mini-sum-main">${this.getCombinedServiceName()}</div>
          <div class="mini-sum-sub">${dateTxt} • ${this.selectedTime}h (${this.formatDurationLabel(this.getTotalDuration())}) • ${this.selectedStaff ? this.selectedStaff.name : ''}</div>
          <div class="mini-sum-pay">${payTxt}</div>
        `;
      }
    }

    openPackageLookupModal() {
      const modal = document.getElementById('package-lookup-modal');
      const results = document.getElementById('package-lookup-results');
      const phoneInput = document.getElementById('lookup-phone');
      if (results) results.innerHTML = '';
      if (phoneInput) {
        phoneInput.value = '';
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

    async handlePackageLookupSubmit(event) {
      if (event) event.preventDefault();
      const phoneInput = document.getElementById('lookup-phone');
      const results = document.getElementById('package-lookup-results');
      if (!phoneInput || !results) return;

      const clean = phoneInput.value.replace(/\D/g, '');
      if (clean.length < 10) {
        window.AppRouter.showToast('Informe o DDD e o número completo do WhatsApp.');
        return;
      }

      results.innerHTML = `
        <div style="text-align:center;padding:20px;color:var(--text-muted);font-size:0.86rem;">
          <div style="font-size:1.4rem;margin-bottom:6px;">⏳</div>
          Consultando seus pacotes ativos...
        </div>
      `;

      const packages = await window.AppStore.getClientPackagesByPhone(clean);
      this.lastLookedUpPackages = packages || [];
      this.lastLookedUpPhone = phoneInput.value || clean;

      if (!packages || packages.length === 0) {
        const settings = window.AppStore.getSettings() || {};
        const rawPhone = (settings.phone || '').replace(/\D/g, '');
        const studioWa = rawPhone.startsWith('55') ? rawPhone : `55${rawPhone}`;
        results.innerHTML = `
          <div style="text-align:center;padding:24px 16px;background:#F8FAFC;border-radius:12px;border:1px solid #E2E8F0;">
            <div style="font-size:1.6rem;margin-bottom:6px;">🔎</div>
            <strong style="color:#1E293B;font-size:0.92rem;display:block;">Nenhum pacote encontrado</strong>
            <p style="font-size:0.78rem;color:#64748B;margin:6px 0 14px 0;">Não identificamos pacotes ativos vinculados ao número <strong>${phoneInput.value}</strong>. Se você comprou no estúdio, entre em contato com nossa equipe!</p>
            <a href="https://api.whatsapp.com/send?phone=${studioWa}&text=${encodeURIComponent('Olá! Gostaria de consultar sobre meu pacote no estúdio.')}" target="_blank" class="btn btn-outline btn-sm" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none;">
              Falar no WhatsApp do Studio
            </a>
          </div>
        `;
        return;
      }

      results.innerHTML = packages.map(pkg => {
        const isCompleted = pkg.status === 'completed' || pkg.remainingSessions <= 0;
        const total = pkg.totalSessions || 4;
        const used = pkg.usedSessions || 0;
        const remaining = Math.max(0, total - used);
        const expDate = pkg.expiresAt ? this.formatPackageDate(pkg.expiresAt) : 'Sem validade fixa';

        let dotsHtml = '';
        for (let i = 0; i < total; i++) {
          if (i < used) {
            dotsHtml += `<span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:#10B981;margin-right:4px;" title="Sessão ${i+1}: Realizada"></span>`;
          } else {
            dotsHtml += `<span style="display:inline-block;width:14px;height:14px;border-radius:50%;border:2px solid #CBD5E1;background:#FFF;margin-right:4px;" title="Sessão ${i+1}: Disponível"></span>`;
          }
        }

        return `
          <div class="package-client-card" style="background:#FFFFFF;border:1px solid rgba(201,165,106,0.35);border-radius:12px;padding:16px;margin-bottom:12px;box-shadow:0 2px 8px rgba(0,0,0,0.04);">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
              <div>
                <span class="badge" style="background:${remaining > 0 ? '#FEF3C7' : '#F1F5F9'};color:${remaining > 0 ? '#92400E' : '#64748B'};font-size:0.68rem;font-weight:700;padding:2px 8px;border-radius:4px;">
                  ${remaining > 0 ? 'PACOTE ATIVO' : 'CONCLUÍDO'}
                </span>
                <h4 style="font-size:1.02rem;color:var(--color-forest,#0B2820);margin:6px 0 2px 0;font-family:var(--font-serif);">${pkg.packageName}</h4>
                <div style="font-size:0.75rem;color:var(--text-muted);">Titular: <strong>${pkg.clientName}</strong> • Validade: ${expDate}</div>
              </div>
              <div style="text-align:right;">
                <div style="font-size:1.35rem;font-weight:800;color:${remaining > 0 ? '#059669' : '#DC2626'};line-height:1;">${remaining}</div>
                <div style="font-size:0.68rem;text-transform:uppercase;color:var(--text-muted);font-weight:600;margin-top:2px;">Sessões Livres</div>
              </div>
            </div>

            <div style="margin:14px 0 10px 0;background:#F8FAFC;padding:10px 12px;border-radius:8px;">
              <div style="display:flex;align-items:center;justify-content:space-between;font-size:0.75rem;color:var(--text-muted);margin-bottom:6px;">
                <span>Progresso:</span>
                <strong>${used} de ${total} sessões utilizadas</strong>
              </div>
              <div style="display:flex;align-items:center;">${dotsHtml}</div>
            </div>

            ${remaining > 0 ? `
              <button type="button" class="btn btn-primary btn-block" onclick="BookingController.startBookingWithPackage('${pkg.id}')" style="margin-top:10px;">
                📅 Agendar Próxima Sessão (R$ 0,00)
              </button>
            ` : `
              <div style="text-align:center;font-size:0.78rem;color:#64748B;font-weight:600;padding:6px 0;">
                Todas as sessões deste pacote já foram realizadas.
              </div>
            `}
          </div>
        `;
      }).join('');
    }

    startBookingWithPackage(packageId) {
      const allPkgs = [...(this.lastLookedUpPackages || []), ...(window.AppStore.getClientPackages() || [])];
      const pkg = allPkgs.find(p => p.id === packageId);
      if (!pkg) return;

      document.getElementById('package-lookup-modal')?.classList.remove('active');
      window.location.hash = '#/agendar';

      this.activeClientPackage = pkg;
      this.usePackageCredit = true;

      // Pre-fill client name and phone
      setTimeout(() => {
        const nameInput = document.getElementById('client-name');
        const phoneInput = document.getElementById('client-phone');
        if (nameInput) nameInput.value = pkg.clientName || '';
        if (phoneInput) {
          phoneInput.value = pkg.clientPhoneFormatted || pkg.clientPhone || this.lastLookedUpPhone || '';
          this.checkPhoneForPackage(phoneInput.value);
        }
      }, 500);

      window.AppRouter.showToast(`Pacote "${pkg.packageName}" pronto! Escolha a data da sua sessão.`);
    }

    formatPackageDate(dStr) {
      if (!dStr) return '';
      const p = dStr.split('-');
      if (p.length === 3) return `${p[2]}/${p[1]}/${p[0]}`;
      return dStr;
    }
  }

  window.BookingController = new BookingController();
})(window);

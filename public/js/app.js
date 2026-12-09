/**
 * Main App Router, Global Shell & Dynamic Vitrine Hydration (Multi-Tenant)
 */
(function(window) {
  window.openModal = function(modalOrId) {
    const el = typeof modalOrId === 'string' ? document.getElementById(modalOrId) : modalOrId;
    if (!el) return;
    el.style.removeProperty('display');
    el.style.removeProperty('opacity');
    el.style.removeProperty('pointer-events');
    el.style.removeProperty('visibility');
    el.classList.add('active');
  };

  window.closeModal = function(modalOrId) {
    const el = typeof modalOrId === 'string' ? document.getElementById(modalOrId) : modalOrId;
    if (!el) return;
    el.classList.remove('active');
    el.style.removeProperty('display');
    el.style.removeProperty('opacity');
    el.style.removeProperty('pointer-events');
    el.style.removeProperty('visibility');
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBrl(val) {
    return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  class AppRouter {
    constructor() {
      this.currentRoute = 'welcome';
      this.selectedVitrineCategory = 'all';
      this._revealObserver = null;
    }

    init() {
      window.addEventListener('hashchange', () => this.handleRoute());
      this.bindGlobalEvents();
      this.handleRoute();
      this.updateBrandingHeader();
      this.renderDynamicVitrine();
      this.initStickyBookingBar();
      this.initHeroCarousel();
      this.initScrollReveal();

      window.AppStore?.subscribe(() => {
        this.updateBrandingHeader();
        this.renderDynamicVitrine();
      });

      if (window.BookingController && !window.BookingController._initialized) {
        window.BookingController.init();
        window.BookingController._initialized = true;
      }
      if (window.AdminController && !window.AdminController._initialized) {
        window.AdminController.init();
        window.AdminController._initialized = true;
      }
    }

    handleRoute() {
      const hash = window.location.hash || '#/home';
      const isAdminRoute = hash.startsWith('#/admin');
      if (this.currentRoute === 'admin' && !isAdminRoute) {
        window.closeModal('admin-login-modal');
      }

      const welcomeView = document.getElementById('view-welcome');
      const clientView = document.getElementById('view-client');
      const adminView = document.getElementById('view-admin');
      const adminNav = document.getElementById('admin-bottom-nav');
      const clientHeader = document.getElementById('main-client-header') || document.querySelector('.luxury-header');
      const adminHeader = document.getElementById('admin-top-header');
      const stickyBar = document.getElementById('mobile-sticky-bar') || document.querySelector('.mobile-sticky-booking-bar');

      if (isAdminRoute) {
        this.currentRoute = 'admin';
        document.body.classList.add('admin-mode');
        if (clientHeader) clientHeader.style.display = 'none';
        if (adminHeader) adminHeader.style.display = 'block';
        if (welcomeView) welcomeView.style.display = 'none';
        if (clientView) clientView.style.display = 'none';
        if (adminView) adminView.style.display = 'block';
        if (adminNav) adminNav.style.display = 'block';
        stickyBar?.classList.remove('is-visible');
        window.AdminController?.checkAuthAndOpen();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (hash.startsWith('#/agendar')) {
        this.currentRoute = 'booking';
        document.body.classList.remove('admin-mode');
        if (clientHeader) clientHeader.style.display = 'block';
        if (adminHeader) adminHeader.style.display = 'none';
        if (welcomeView) welcomeView.style.display = 'none';
        if (clientView) clientView.style.display = 'block';
        if (adminView) adminView.style.display = 'none';
        if (adminNav) adminNav.style.display = 'none';
        stickyBar?.classList.remove('is-visible');
        window.BookingController?.goToStep('categories');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        this.currentRoute = 'welcome';
        document.body.classList.remove('admin-mode');
        if (clientHeader) clientHeader.style.display = 'block';
        if (adminHeader) adminHeader.style.display = 'none';
        if (welcomeView) welcomeView.style.display = 'block';
        if (clientView) clientView.style.display = 'none';
        if (adminView) adminView.style.display = 'none';
        if (adminNav) adminNav.style.display = 'none';

        if (hash === '#/home' || hash === '' || hash === '#') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
          stickyBar?.classList.remove('is-visible');
        } else {
          const targetId = hash.replace(/^#\/?/, '');
          const targetEl = document.getElementById(targetId);
          if (targetEl) {
            targetEl.scrollIntoView({ behavior: 'smooth' });
          }
        }
      }

      document.body.setAttribute('data-route', this.currentRoute);
    }

    bindGlobalEvents() {
      document.querySelectorAll('.modal-overlay').forEach((modal) => {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) {
            if (modal.id === 'admin-force-pin-modal') return;
            window.closeModal(modal);
          }
        });
      });

      document.querySelectorAll('.modal-close').forEach((btn) => {
        btn.addEventListener('click', () => {
          const modal = btn.closest('.modal-overlay');
          if (modal) window.closeModal(modal);
        });
      });

      document.addEventListener('click', (e) => {
        const closeBtn = e.target.closest('.modal-close');
        if (closeBtn) {
          const modal = closeBtn.closest('.modal-overlay');
          if (modal) window.closeModal(modal);
        }
      });

      const openBtn = document.getElementById('mobile-menu-open');
      const closeBtn = document.getElementById('mobile-menu-close');
      const drawer = document.getElementById('mobile-nav-drawer');
      const overlay = document.getElementById('mobile-drawer-overlay');

      const openDrawer = () => {
        const isAdmin = window.location.hash.includes('/admin');
        const clientMenu = document.getElementById('drawer-client-menu');
        const adminMenu = document.getElementById('drawer-admin-menu');
        const titleEl = document.getElementById('drawer-brand-title');
        const settings = window.AppStore?.getSettings() || {};
        const fallbackName = window.__TENANT__?.name || 'Menu';

        if (isAdmin) {
          if (clientMenu) clientMenu.style.display = 'none';
          if (adminMenu) adminMenu.style.display = 'block';
          if (titleEl) titleEl.textContent = 'Painel Profissional';
        } else {
          if (clientMenu) clientMenu.style.display = 'block';
          if (adminMenu) adminMenu.style.display = 'none';
          if (titleEl) titleEl.textContent = settings.studioName || fallbackName;
        }

        drawer?.classList.add('active');
        overlay?.classList.add('active');
        document.body.style.overflow = 'hidden';
      };

      const closeDrawer = () => {
        drawer?.classList.remove('active');
        overlay?.classList.remove('active');
        document.body.style.overflow = '';
      };

      openBtn?.addEventListener('click', openDrawer);
      closeBtn?.addEventListener('click', closeDrawer);
      overlay?.addEventListener('click', closeDrawer);

      document.querySelectorAll('.mobile-drawer-link, .mobile-drawer-btn, #drawer-agendar-btn').forEach((link) => {
        link.addEventListener('click', closeDrawer);
      });

      document.querySelectorAll('.admin-nav-action').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tab = btn.dataset.tab;
          if (window.AdminController && tab) {
            window.AdminController.switchTab(tab);
          }
          closeDrawer();
        });
      });

      document.getElementById('drawer-admin-logout')?.addEventListener('click', () => {
        window.AppStore?.clearAdminSession?.();
        if (window.AdminController) {
          window.AdminController.isAuthenticated = false;
        }
        closeDrawer();
        window.location.hash = '#/home';
      });
    }

    updateBrandingHeader() {
      const settings = window.AppStore?.getSettings() || {};
      const tenantName = window.__TENANT__?.name || 'Meu Studio';
      const studioName = settings.studioName || tenantName;
      const tagline = settings.tagline || settings.studioTagline || 'Beleza, Cuidado e Bem-Estar';

      document.querySelectorAll('.brand-dynamic-name').forEach((el) => {
        el.textContent = studioName;
      });
      if (studioName) {
        document.title = `${studioName} — ${tagline}`;
      }
      document.querySelectorAll('.brand-dynamic-tagline').forEach((el) => {
        el.textContent = tagline;
      });

      const rawSource = settings.phoneFormatted || settings.phone || '';
      const rawPhone = String(rawSource).replace(/\D/g, '');
      const cleanPhone = rawPhone ? (rawPhone.startsWith('55') ? rawPhone : `55${rawPhone}`) : '';
      const phoneDisplay = settings.phoneFormatted || settings.phone || 'Atendimento via WhatsApp';

      document.querySelectorAll('.brand-dynamic-phone').forEach((el) => {
        el.textContent = phoneDisplay;
      });
      document.querySelectorAll('.brand-dynamic-wa-link').forEach((el) => {
        if (cleanPhone.length >= 10) {
          el.href = `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(
            'Olá! Gostaria de tirar uma dúvida sobre os procedimentos do ' + studioName + '.'
          )}`;
          el.style.removeProperty('display');
        } else {
          el.href = '#/agendar';
        }
      });

      if (settings.address) {
        document.querySelectorAll('.brand-dynamic-address').forEach((el) => {
          el.textContent = settings.address;
        });
        document.querySelectorAll('.brand-dynamic-maps-link').forEach((el) => {
          el.href = `https://maps.google.com/?q=${encodeURIComponent(settings.address)}`;
        });
      }

      if (settings.instagram) {
        const handle = settings.instagram.startsWith('@') ? settings.instagram : `@${settings.instagram}`;
        const handleRaw = settings.instagram.replace('@', '').trim();
        document.querySelectorAll('.brand-dynamic-instagram-handle').forEach((el) => {
          el.textContent = handle;
        });
        document.querySelectorAll('.brand-dynamic-instagram-link').forEach((el) => {
          el.href = `https://instagram.com/${handleRaw}`;
        });
      }

      document.querySelectorAll('.footer-year').forEach((el) => {
        el.textContent = String(new Date().getFullYear());
      });

      if (settings.workingHours) {
        const dayNamesShort = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
        const activeDays = [];
        for (let i = 0; i <= 6; i++) {
          if (settings.workingHours[i] && settings.workingHours[i].active) {
            activeDays.push({ idx: i, name: dayNamesShort[i], ...settings.workingHours[i] });
          }
        }
        let hoursLabel = 'Atendimento com Hora Marcada';
        if (activeDays.length > 0) {
          const first = activeDays[0];
          const last = activeDays[activeDays.length - 1];
          const daySpan = activeDays.length === 1 ? first.name : `${first.name} a ${last.name}`;
          hoursLabel = `${daySpan} · ${first.start || '08:30'} às ${first.end || '19:00'}`;
        }
        document.querySelectorAll('.brand-dynamic-hours').forEach((el) => {
          el.textContent = hoursLabel;
        });
      }
    }

    renderDynamicVitrine() {
      const gridEl = document.getElementById('vitrine-services-grid');
      const tabsEl = document.getElementById('vitrine-category-tabs');
      const staffGridEl = document.getElementById('vitrine-staff-grid');
      if (!gridEl && !staffGridEl) return;

      const store = window.AppStore;
      if (!store) return;

      const services = (store.getServices?.() || []).filter((s) => s && s.active !== false && !s.isAddon);
      const defaultImg = store.getDefaultServiceImage?.() || '/tenants/_default/assets/placeholder-service.svg';

      if (tabsEl) {
        const catNames = [...new Set(services.map((s) => s.category).filter(Boolean))];
        if (catNames.length > 1) {
          const pills = ['all', ...catNames];
          tabsEl.innerHTML = pills
            .map((cat) => {
              const active = this.selectedVitrineCategory === cat;
              const label = cat === 'all' ? 'Todos' : escapeHtml(cat);
              return `<button type="button" class="vitrine-cat-pill${active ? ' active' : ''}" data-vitrine-cat="${escapeHtml(cat)}">${label}</button>`;
            })
            .join('');
          tabsEl.querySelectorAll('[data-vitrine-cat]').forEach((btn) => {
            btn.addEventListener('click', () => {
              this.selectedVitrineCategory = btn.getAttribute('data-vitrine-cat') || 'all';
              this.renderDynamicVitrine();
            });
          });
        } else {
          tabsEl.innerHTML = '';
        }
      }

      if (gridEl) {
        if (!store._loadedOnce) {
          return;
        }
        const filtered =
          this.selectedVitrineCategory === 'all'
            ? services
            : services.filter((s) => s.category === this.selectedVitrineCategory);

        if (filtered.length === 0) {
          gridEl.innerHTML = `
            <div class="vitrine-empty-state">
              <p>Em breve novos procedimentos disponíveis para agendamento online.</p>
              <a href="#/agendar" class="vitrine-btn-primary">Abrir Agendamento</a>
            </div>`;
        } else {
          gridEl.innerHTML = filtered
            .slice(0, 9)
            .map((srv) => {
              const imgSrc = srv.image || defaultImg;
              const durationTxt = `${Number(srv.duration || 60)} min`;
              const priceTxt = formatBrl(srv.price);
              const desc = srv.description ? escapeHtml(srv.description) : 'Atendimento personalizado com hora marcada.';
              return `
              <article class="vitrine-service-card">
                <div class="vitrine-service-media">
                  <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(srv.name)}" loading="lazy" onerror="this.onerror=null;this.src='${escapeHtml(defaultImg)}';" />
                  ${srv.popular ? '<span class="vitrine-badge-popular">Destaque</span>' : ''}
                </div>
                <div class="vitrine-service-body">
                  <div class="vitrine-service-meta">
                    <span class="vitrine-service-cat">${escapeHtml(srv.category || 'Procedimento')}</span>
                    <span class="vitrine-service-duration">${durationTxt}</span>
                  </div>
                  <h3 class="vitrine-service-title">${escapeHtml(srv.name)}</h3>
                  <p class="vitrine-service-desc">${desc}</p>
                  <div class="vitrine-service-footer">
                    <strong class="vitrine-service-price">${priceTxt}</strong>
                    <a href="#/agendar" class="vitrine-service-cta" data-service-id="${escapeHtml(srv.id)}">
                      <span>Agendar</span>
                      <span class="vitrine-cta-circle" aria-hidden="true">→</span>
                    </a>
                  </div>
                </div>
              </article>`;
            })
            .join('');
        }
      }

      if (staffGridEl) {
        const staff = (store.getStaff?.() || []).filter((st) => st && st.active !== false);
        if (staff.length > 0) {
          staffGridEl.innerHTML = staff
            .map((st) => {
              const initials = String(st.name || 'P')
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((p) => p[0] || '')
                .join('')
                .toUpperCase();
              return `
              <div class="vitrine-staff-card">
                <div class="vitrine-staff-avatar" style="background:${escapeHtml(st.color || '#1B3629')}">${escapeHtml(initials)}</div>
                <div>
                  <h3 class="vitrine-staff-name">${escapeHtml(st.name)}</h3>
                  <p class="vitrine-staff-role">${escapeHtml(st.role || 'Especialista')}</p>
                </div>
              </div>`;
            })
            .join('');
        }
      }
    }

    initScrollReveal() {
      const targets = document.querySelectorAll('[data-reveal]');
      if (!targets.length || typeof IntersectionObserver === 'undefined') {
        targets.forEach((el) => el.classList.add('is-revealed'));
        return;
      }
      this._revealObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-revealed');
              this._revealObserver.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.12, rootMargin: '0px 0px -32px 0px' }
      );
      targets.forEach((el) => this._revealObserver.observe(el));
      setTimeout(() => {
        targets.forEach((el) => el.classList.add('is-revealed'));
      }, 500);
    }

    initStickyBookingBar() {
      const stickyBar = document.getElementById('mobile-sticky-bar');
      const heroCta = document.getElementById('hero-main-cta');
      const contact = document.getElementById('contato');
      if (!stickyBar || !heroCta || !contact) return;

      const evaluateVisibility = () => {
        const heroHasPassed = heroCta.getBoundingClientRect().bottom < 0;
        const contactIsAhead = contact.getBoundingClientRect().top >= window.innerHeight;
        stickyBar.classList.toggle('is-visible', this.currentRoute === 'welcome' && heroHasPassed && contactIsAhead);
      };

      window.addEventListener('scroll', evaluateVisibility, { passive: true });
      window.addEventListener('resize', evaluateVisibility, { passive: true });
      evaluateVisibility();
    }

    initHeroCarousel() {
      const container = document.getElementById('hero-pro-carousel');
      if (!container) return;

      const slides = Array.from(container.querySelectorAll('.hero-pro-slide'));
      const dots = Array.from(document.querySelectorAll('.home-carousel-dots .hero-carousel-dot'));
      if (slides.length === 0) return;

      let currentIndex = 0;
      let timerId;

      const applySlide = (nextIndex) => {
        currentIndex = ((nextIndex % slides.length) + slides.length) % slides.length;
        slides.forEach((slide, index) => {
          slide.classList.toggle('active', index === currentIndex);
        });
        dots.forEach((dot, index) => {
          const selected = index === currentIndex;
          dot.classList.toggle('active', selected);
          dot.setAttribute('aria-pressed', String(selected));
        });
      };

      window.setHeroSlide = (index) => {
        clearInterval(timerId);
        applySlide(Number(index) || 0);
      };

      dots.forEach((dot, index) => {
        dot.addEventListener('click', () => window.setHeroSlide(index));
      });

      applySlide(0);
      if (slides.length > 1 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        timerId = setInterval(() => {
          if (this.currentRoute === 'welcome' && !document.hidden) applySlide(currentIndex + 1);
        }, 6500);
      }
    }

    showToast(message, typeOrDuration = 3500, durationOverride = null) {
      const container = document.getElementById('toast-container');
      if (!container) return;

      let type = 'info';
      let duration = 3500;
      if (typeof typeOrDuration === 'string') {
        const normType = typeOrDuration.trim().toLowerCase();
        type = ['error', 'success', 'warning', 'info'].includes(normType) ? normType : 'info';
        duration =
          typeof durationOverride === 'number' && Number.isFinite(durationOverride) && durationOverride > 0
            ? durationOverride
            : type === 'error'
              ? 4500
              : 3500;
      } else if (typeof typeOrDuration === 'number' && Number.isFinite(typeOrDuration) && typeOrDuration > 0) {
        duration = typeOrDuration;
      }

      const iconSvg =
        type === 'error'
          ? '<svg style="width:18px;height:18px;color:#FCA5A5;flex-shrink:0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>'
          : type === 'success'
            ? '<svg style="width:18px;height:18px;color:#34D399;flex-shrink:0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>'
            : '<svg style="width:18px;height:18px;color:var(--color-gold);flex-shrink:0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';

      const toast = document.createElement('div');
      toast.className = `toast toast-${type}`;
      toast.innerHTML = `${iconSvg}<span>${escapeHtml(message)}</span>`;
      container.appendChild(toast);

      setTimeout(() => {
        toast.classList.add('removing');
        setTimeout(() => toast.remove(), 300);
      }, duration);
    }
  }

  window.App = new AppRouter();
  window.AppRouter = window.App;

  document.addEventListener('DOMContentLoaded', async () => {
    if (window.AppStore) {
      await window.AppStore.init();
    }
    window.App.init();
  });
})(window);

/**
 * Multi-Tenant WhatsApp Admin Controller
 * Gerencia status da conexão WhatsApp, QR Code e réguas de automação (lembretes, manutenção, pós-venda)
 */
const WhatsAppAdmin = {
  timer: null,
  cachedAutomations: null,

  async checkStatus(manual = false) {
    const badge = document.getElementById('wa-connection-badge');
    const dot = document.getElementById('wa-status-dot');
    const text = document.getElementById('wa-status-text');

    const paneBadge = document.getElementById('wa-pane-badge');
    const paneDot = document.getElementById('wa-pane-dot');
    const paneText = document.getElementById('wa-pane-text');

    const liveDot = document.getElementById('admin-wa-dot-live');
    const liveLabel = document.getElementById('admin-wa-label-live');
    const topPill = document.getElementById('admin-top-wa-pill');

    if (manual) {
      if (text) text.textContent = 'Verificando...';
      if (paneText) paneText.textContent = 'Verificando...';
    }

    try {
      const token = window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '';
      if (!token) return;
      const res = window.AppStore?.authFetch
        ? await window.AppStore.authFetch(window.AppStore.apiUrl('/whatsapp/status'))
        : await fetch(window.AppStore.apiUrl('/whatsapp/status'), { headers: { 'Authorization': `Bearer ${token}` } });
      if (!res.ok) return;
      const data = await res.json();
      const isConnected = data.connected || data.state === 'open';
      const isConnecting = data.state === 'connecting';
      const isWorkerOffline = data.state === 'worker_offline';
      const workerOnline = data.workerOnline !== undefined ? Boolean(data.workerOnline) : !isWorkerOffline;

      // Atualizar telemetria do servidor doméstico, trava de disparos e fila
      const srvEl = document.getElementById('wa-server-status-text');
      const hbEl = document.getElementById('wa-heartbeat-text');
      const dispEl = document.getElementById('wa-dispatch-badge');
      const btnDisc = document.getElementById('btn-wa-disconnect');
      const qPendEl = document.getElementById('wa-q-pending');
      const qSentEl = document.getElementById('wa-q-sent');
      const qFailEl = document.getElementById('wa-q-failed');
      const qFailWrap = document.getElementById('wa-q-failed-wrap');
      const qExpEl = document.getElementById('wa-q-expired');

      if (srvEl) {
        if (workerOnline) {
          srvEl.textContent = '🟢 Servidor Online';
          srvEl.style.color = '#059669';
        } else {
          srvEl.textContent = '🔴 Servidor Offline';
          srvEl.style.color = '#B45309';
        }
      }
      if (hbEl) {
        if (data.lastHeartbeatAt) {
          try {
            hbEl.textContent = new Date(data.lastHeartbeatAt).toLocaleString('pt-BR', {
              timeZone: 'America/Sao_Paulo',
              day: '2-digit',
              month: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit'
            });
          } catch (_) {
            hbEl.textContent = String(data.lastHeartbeatAt);
          }
        } else {
          hbEl.textContent = 'Sem registro';
        }
      }
      if (dispEl) {
        if (data.transport === 'direct') {
          dispEl.textContent = '▶️ Modo Direto';
          dispEl.style.color = '#059669';
        } else if (data.dispatchEnabled) {
          dispEl.textContent = '▶️ Disparos Ativos';
          dispEl.style.color = '#059669';
        } else {
          dispEl.textContent = '⏸️ Disparos Pausados';
          dispEl.style.color = '#B45309';
        }
      }

      const qs = (data.queueStats && typeof data.queueStats === 'object') ? data.queueStats : {};
      const pendingCount = Number(qs.pending || 0) + Number(qs.processing || 0);
      const sentCount = Number(qs.sent || 0);
      const failedCount = Number(qs.failed || 0);
      const uncertainCount = Number(qs.uncertain || 0);
      const expiredCount = Number(qs.expired || 0);
      if (qPendEl) qPendEl.textContent = String(pendingCount);
      if (qSentEl) qSentEl.textContent = String(sentCount);
      if (qFailEl) qFailEl.textContent = String(failedCount + uncertainCount);
      if (qFailWrap) {
        qFailWrap.title = uncertainCount > 0
          ? `Falhas: ${failedCount} | Resultado incerto (sem reenvio automático): ${uncertainCount}`
          : `Falhas: ${failedCount}`;
      }
      if (qExpEl) qExpEl.textContent = String(expiredCount);

      if (btnDisc) {
        btnDisc.style.display = ((isConnected || isConnecting) && workerOnline) ? 'inline-flex' : 'none';
      }

      if (isConnected) {
        // Modal / Card
        if (badge) { badge.style.background = '#DEF7EC'; badge.style.color = '#03543F'; }
        if (dot) dot.style.background = '#0E9F6E';
        if (text) text.textContent = '🟢 Conectado ao WhatsApp';

        // Pane WhatsApp
        if (paneBadge) { paneBadge.style.background = '#DEF7EC'; paneBadge.style.color = '#03543F'; }
        if (paneDot) paneDot.style.background = '#0E9F6E';
        if (paneText) paneText.textContent = '🟢 Conectado ao WhatsApp';

        // Topbar live pill
        if (liveDot) liveDot.style.background = '#10B981';
        if (liveLabel) liveLabel.textContent = 'WhatsApp On';
        if (topPill) {
          topPill.style.borderColor = 'rgba(16, 185, 129, 0.4)';
          topPill.style.background = 'rgba(16, 185, 129, 0.08)';
        }
      } else if (isConnecting) {
        if (badge) { badge.style.background = '#FEF08A'; badge.style.color = '#854D0E'; }
        if (dot) dot.style.background = '#EAB308';
        if (text) text.textContent = '🟡 Conectando...';

        if (paneBadge) { paneBadge.style.background = '#FEF08A'; paneBadge.style.color = '#854D0E'; }
        if (paneDot) paneDot.style.background = '#EAB308';
        if (paneText) paneText.textContent = '🟡 Conectando...';

        if (liveDot) liveDot.style.background = '#F59E0B';
        if (liveLabel) liveLabel.textContent = 'Conectando...';
        if (topPill) {
          topPill.style.borderColor = 'rgba(245, 158, 11, 0.4)';
          topPill.style.background = 'rgba(245, 158, 11, 0.08)';
        }
      } else if (isWorkerOffline) {
        if (badge) { badge.style.background = '#FEF3C7'; badge.style.color = '#92400E'; }
        if (dot) dot.style.background = '#D97706';
        if (text) text.textContent = '⚫ Servidor WhatsApp Offline (fila ativa no Supabase)';

        if (paneBadge) { paneBadge.style.background = '#FEF3C7'; paneBadge.style.color = '#92400E'; }
        if (paneDot) paneDot.style.background = '#D97706';
        if (paneText) paneText.textContent = '⚫ Servidor WhatsApp Offline (fila ativa no Supabase)';

        if (liveDot) liveDot.style.background = '#F59E0B';
        if (liveLabel) liveLabel.textContent = 'Servidor Offline';
        if (topPill) {
          topPill.style.borderColor = 'rgba(217, 119, 6, 0.4)';
          topPill.style.background = 'rgba(245, 158, 11, 0.08)';
        }
      } else {
        if (badge) { badge.style.background = '#FDE8E8'; badge.style.color = '#9B1C1C'; }
        if (dot) dot.style.background = '#E02424';
        if (text) text.textContent = '🔴 Desconectado';

        if (paneBadge) { paneBadge.style.background = '#FDE8E8'; paneBadge.style.color = '#9B1C1C'; }
        if (paneDot) paneDot.style.background = '#E02424';
        if (paneText) paneText.textContent = '🔴 Desconectado';

        if (liveDot) liveDot.style.background = '#EF4444';
        if (liveLabel) liveLabel.textContent = 'WhatsApp Off';
        if (topPill) {
          topPill.style.borderColor = 'rgba(239, 68, 68, 0.4)';
          topPill.style.background = 'rgba(239, 68, 68, 0.08)';
        }
      }

      if (manual) {
        const msg = isConnected
          ? 'WhatsApp Conectado com Sucesso!'
          : (isConnecting
            ? 'WhatsApp Conectando...'
            : (isWorkerOffline
              ? 'Servidor doméstico do WhatsApp offline no momento — mensagens ficam salvas na fila do Supabase.'
              : 'WhatsApp Desconectado.'));
        if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
          window.AppRouter.showToast(msg);
        } else if (typeof Toast !== 'undefined') {
          Toast.show(msg);
        }
      }
    } catch (err) {
      if (text) text.textContent = '⚠️ Erro ao consultar';
      if (paneText) paneText.textContent = '⚠️ Erro ao consultar';
      if (liveLabel) liveLabel.textContent = 'WhatsApp';
    }
  },

  currentMode: 'code',
  pairingWatcher: null,

  async openModal(preferredMode = 'qrcode') {
    const modal = document.getElementById('modal-whatsapp-connect');
    if (!modal) return;
    modal.style.display = 'flex';
    modal.style.visibility = 'visible';
    modal.style.opacity = '1';
    modal.classList.add('active');

    // Pré-carrega o telefone do salão no campo de pareamento
    const settings = window.AppStore?.getSettings ? window.AppStore.getSettings() : {};
    const phoneInput = document.getElementById('wa-pairing-phone-input');
    if (phoneInput && !phoneInput.value) {
      phoneInput.value = settings.phoneFormatted || settings.phone || '';
    }

    // Abre no modo QR Code por padrão ou modo preferido
    this.switchMode(preferredMode);
  },

  switchMode(mode) {
    this.currentMode = mode;
    const tabCode = document.getElementById('wa-tab-code');
    const tabQr = document.getElementById('wa-tab-qrcode');
    const wrapCode = document.getElementById('wa-mode-code-wrap');
    const wrapQr = document.getElementById('wa-mode-qrcode-wrap');

    if (mode === 'code') {
      if (tabCode) {
        tabCode.style.background = '#FFFFFF';
        tabCode.style.color = '#0F172A';
        tabCode.style.fontWeight = '700';
        tabCode.style.boxShadow = '0 1px 3px rgba(0,0,0,0.08)';
      }
      if (tabQr) {
        tabQr.style.background = 'transparent';
        tabQr.style.color = '#64748B';
        tabQr.style.fontWeight = '600';
        tabQr.style.boxShadow = 'none';
      }
      if (wrapCode) wrapCode.style.display = 'block';
      if (wrapQr) wrapQr.style.display = 'none';
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
    } else {
      if (tabQr) {
        tabQr.style.background = '#FFFFFF';
        tabQr.style.color = '#0F172A';
        tabQr.style.fontWeight = '700';
        tabQr.style.boxShadow = '0 1px 3px rgba(0,0,0,0.08)';
      }
      if (tabCode) {
        tabCode.style.background = 'transparent';
        tabCode.style.color = '#64748B';
        tabCode.style.fontWeight = '600';
        tabCode.style.boxShadow = 'none';
      }
      if (wrapQr) wrapQr.style.display = 'block';
      if (wrapCode) wrapCode.style.display = 'none';
      this.loadQrCode();
      if (this.timer) clearInterval(this.timer);
      this.timer = setInterval(() => {
        this.loadQrCode();
        this.checkStatus();
      }, 15000);
    }
  },

  async requestPairingCode() {
    const phoneInput = document.getElementById('wa-pairing-phone-input');
    const btn = document.getElementById('btn-request-pairing-code');
    const display = document.getElementById('wa-pairing-code-display');
    const resultWrap = document.getElementById('wa-pairing-result-wrap');

    const phone = phoneInput ? phoneInput.value.trim() : '';
    if (!phone || phone.replace(/\D/g, '').length < 10) {
      if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
        window.AppRouter.showToast('Informe o número de WhatsApp com DDD.');
      } else {
        alert('Informe o número de WhatsApp com DDD.');
      }
      if (phoneInput) phoneInput.focus();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Gerando...';
    }

    try {
      const token = window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : (window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '');
      const res = await fetch(window.AppStore.apiUrl('/whatsapp/pairing-code'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ phone })
      });
      const data = await res.json();

      if (data.ok && data.pairingCode) {
        const rawCode = String(data.pairingCode);
        const formatted = rawCode.length === 8 ? `${rawCode.slice(0, 4)} - ${rawCode.slice(4)}` : rawCode;
        if (display) display.textContent = formatted;
        if (resultWrap) resultWrap.style.display = 'block';

        if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
          window.AppRouter.showToast('Código gerado! Digite no seu WhatsApp.');
        }

        // Monitora o status a cada 3s para fechar o modal assim que parear
        if (this.pairingWatcher) clearInterval(this.pairingWatcher);
        this.pairingWatcher = setInterval(async () => {
          try {
            const sRes = await fetch(window.AppStore.apiUrl('/whatsapp/status'), {
              headers: { 'Authorization': `Bearer ${token}` }
            });
            const sData = await sRes.json();
            if (sData.connected || sData.state === 'open') {
              clearInterval(this.pairingWatcher);
              this.pairingWatcher = null;
              this.closeModal();
              if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
                window.AppRouter.showToast('🎉 WhatsApp conectado com sucesso!');
              }
              this.checkStatus(true);
            }
          } catch (_) {}
        }, 3000);
      } else {
        alert(data.error || 'Não foi possível gerar o código. Verifique se o número possui DDD.');
      }
    } catch (err) {
      alert('Erro de conexão ao gerar código: ' + err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Gerar Código';
      }
    }
  },

  copyPairingCode() {
    const display = document.getElementById('wa-pairing-code-display');
    const code = display ? display.textContent.replace(/[\s-]/g, '') : '';
    if (code) {
      navigator.clipboard.writeText(code).then(() => {
        if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
          window.AppRouter.showToast(`Código ${code} copiado!`);
        } else {
          alert(`Código ${code} copiado!`);
        }
      });
    }
  },

  closeModal() {
    const modal = document.getElementById('modal-whatsapp-connect');
    if (modal) {
      modal.style.display = 'none';
      modal.style.visibility = 'hidden';
      modal.classList.remove('active');
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.pairingWatcher) {
      clearInterval(this.pairingWatcher);
      this.pairingWatcher = null;
    }
    this.checkStatus();
  },

  async disconnectWhatsApp() {
    const confirmed = window.confirm('Deseja realmente desconectar o WhatsApp do salão? Você precisará parear novamente para enviar mensagens.');
    if (!confirmed) return;

    const btn = document.getElementById('btn-wa-disconnect');
    const prevText = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = 'Desconectando...';
    }

    try {
      const token = window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : (window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '');
      const res = window.AppStore?.authFetch
        ? await window.AppStore.authFetch(window.AppStore.apiUrl('/whatsapp/disconnect'), { method: 'POST' })
        : await fetch(window.AppStore.apiUrl('/whatsapp/disconnect'), {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
          });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const msg = 'WhatsApp desconectado com segurança.';
      if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
        window.AppRouter.showToast(msg);
      } else {
        alert(msg);
      }
      await this.checkStatus(true);
    } catch (err) {
      const errMsg = 'Erro ao desconectar WhatsApp: ' + err.message;
      if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
        window.AppRouter.showToast(errMsg);
      } else {
        alert(errMsg);
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = prevText;
      }
    }
  },

  async loadQrCode() {
    const container = document.getElementById('wa-qrcode-container');
    if (!container) return;

    container.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:20px;"><div class="spinner" style="border: 3px solid #E5E7EB; border-top: 3px solid #25D366; border-radius: 50%; width: 36px; height: 36px; animation: spin 1s linear infinite;"></div><span style="font-size:13px;color:#6B7280;">Gerando QR Code oficial...</span></div>';

    try {
      const res = window.AppStore?.authFetch
        ? await window.AppStore.authFetch(window.AppStore.apiUrl('/whatsapp/qrcode'))
        : await fetch(window.AppStore.apiUrl('/whatsapp/qrcode'));
      const data = await res.json();

      // Se já estiver conectado
      if (data.state === 'open' || data.connected) {
        container.innerHTML = '<div style="color: #0E9F6E; font-weight: 600; padding: 24px;"><svg viewBox="0 0 24 24" width="48" height="48" fill="currentColor" style="margin-bottom:8px;"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg><br>WhatsApp já está conectado com sucesso!</div>';
        this.checkStatus();
        return;
      }

      // Base64 QR Code
      const qrcodeImg = data.base64 || data.qrcode?.base64;
      if (qrcodeImg) {
        container.innerHTML = `<img src="${qrcodeImg}" alt="QR Code WhatsApp" style="width: 220px; height: 220px; border-radius: 8px; box-shadow: 0 2px 8px rgba(0,0,0,0.1);">`;
      } else if (data.pairingCode) {
        container.innerHTML = `<div style="padding: 16px;"><p style="font-size:13px; color:#4B5563;">Código de Emparelhamento:</p><div style="font-size:24px; font-weight:700; letter-spacing:2px; color:#111827; background:#FFF; padding:10px 16px; border-radius:8px; border:1px solid #D1D5DB; margin-top:8px;">${data.pairingCode}</div></div>`;
      } else {
        container.innerHTML = '<p style="color:#DC2626; font-size:13px; padding:20px;">Não foi possível obter o QR Code. O WhatsApp pode já estar conectado.</p>';
      }
    } catch (err) {
      container.innerHTML = `<p style="color:#DC2626; font-size:13px; padding:20px;">Erro ao carregar QR Code: ${err.message}</p>`;
    }
  },

  // Inserção da tag oficial na posição do cursor do textarea ativo
  insertTag(textareaId, tag) {
    const textarea = document.getElementById(textareaId);
    if (!textarea) return;

    const start = textarea.selectionStart !== undefined ? textarea.selectionStart : textarea.value.length;
    const end = textarea.selectionEnd !== undefined ? textarea.selectionEnd : textarea.value.length;
    const oldVal = textarea.value;

    textarea.value = oldVal.substring(0, start) + tag + oldVal.substring(end);
    const newPos = start + tag.length;
    textarea.setSelectionRange(newPos, newPos);
    textarea.focus();

    // Disparar input event para atualizar imediatamente a prévia ao vivo
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  },

  // Formatação em tempo real simulando o WhatsApp com dados de amostra reais
  formatPreviewText(rawText, type = 'reminder') {
    if (!rawText || !rawText.trim()) {
      return '<span style="color:#94A3B8;font-style:italic;">Digite a mensagem no campo acima para visualizar a prévia oficial do WhatsApp...</span>';
    }

    const settings = window.AppStore?.getSettings ? window.AppStore.getSettings() : {};
    const studioName = settings?.studioName || (window.__TENANT__?.name || 'Meu Studio');
    const address = settings?.address || '';
    const instagram = settings?.instagram || '';
    const bookingLink = window.location.origin + window.location.pathname + '#/home';
    const maintenanceDays = document.getElementById('wa-cfg-maintenance-days')?.value || '20';

    let text = String(rawText);
    if (!text.includes('{dia_atendimento}')) {
      const dateSuffix = !text.includes('{data}') ? ' (25/10/2026)' : '';
      text = text.replace(/\b(amanhã|amanha|hoje)\s+às\b/gi, `hoje (sábado)${dateSuffix} às`);
    }

    // Substituição rigorosa das tags oficiais preservadas
    let parsed = text
      .replace(/\{cliente\}/g, 'Juliana Silva')
      .replace(/\{servico\}/g, 'Alongamento em Fibra de Vidro')
      .replace(/\{dia_atendimento\}/g, 'hoje (sábado)')
      .replace(/\{dia_semana\}/g, 'sábado')
      .replace(/\{data\}/g, '25/10/2026')
      .replace(/\{horario\}/g, '14:30')
      .replace(/\{endereco\}/g, address)
      .replace(/\{estudio\}/g, studioName)
      .replace(/\{dias\}/g, String(maintenanceDays))
      .replace(/\{link\}/g, bookingLink)
      .replace(/\{instagram\}/g, instagram)
      .replace(/\{motivo\}/g, '📌 *Motivo:* Imprevisto pessoal neste horário')
      .replace(/\n{3,}/g, '\n\n');

    // Sanitização de HTML antes da formatação Markdown
    parsed = parsed
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    // Markdown oficial do WhatsApp
    // *negrito* -> <strong>negrito</strong>
    parsed = parsed.replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>');
    // _itálico_ -> <em>itálico</em>
    parsed = parsed.replace(/_([^_\n]+)_/g, '<em>$1</em>');
    // ~tachado~ -> <del>tachado</del>
    parsed = parsed.replace(/~([^~\n]+)~/g, '<del>$1</del>');
    // Quebras de linha reais
    parsed = parsed.replace(/\n/g, '<br>');

    return parsed;
  },

  // Atualizador de preview dinâmico
  updateLivePreview(type) {
    const types = type ? [type] : ['reminder', 'maintenance', 'followup', 'confirm', 'pix', 'pending', 'approved', 'rejected'];

    types.forEach(t => {
      const textarea = document.getElementById(`wa-cfg-${t}-template`);
      const previewEl = document.getElementById(`wa-preview-content-${t}`);
      if (textarea && previewEl) {
        previewEl.innerHTML = this.formatPreviewText(textarea.value, t);
      }
    });
  },

  async loadAutomations() {
    this.checkStatus();
    try {
      let data = null;
      if (window.AppStore && typeof window.AppStore.getWhatsAppAutomations === 'function') {
        data = await window.AppStore.getWhatsAppAutomations();
      } else {
        const res = await fetch(window.AppStore.apiUrl('/whatsapp/automations'));
        data = await res.json();
      }

      if (!data) return;
      this.cachedAutomations = data;

      // 1. Lembrete de Horário
      const remActive = document.getElementById('wa-cfg-reminder-active');
      const remHours = document.getElementById('wa-cfg-reminder-hours');
      const remTpl = document.getElementById('wa-cfg-reminder-template');
      if (remActive) remActive.checked = data.reminder?.active !== false;
      if (remHours && data.reminder?.hoursBefore) remHours.value = String(data.reminder.hoursBefore);
      if (remTpl && data.reminder?.template) remTpl.value = data.reminder.template;

      // 2. Lembrete de Manutenção
      const mainActive = document.getElementById('wa-cfg-maintenance-active');
      const mainDays = document.getElementById('wa-cfg-maintenance-days');
      const mainTpl = document.getElementById('wa-cfg-maintenance-template');
      if (mainActive) mainActive.checked = data.maintenance?.active !== false;
      if (mainDays && data.maintenance?.daysAfter) mainDays.value = String(data.maintenance.daysAfter);
      if (mainTpl && data.maintenance?.template) mainTpl.value = data.maintenance.template;

      // 3. Pós-Atendimento
      const folActive = document.getElementById('wa-cfg-followup-active');
      const folHours = document.getElementById('wa-cfg-followup-hours');
      const folTpl = document.getElementById('wa-cfg-followup-template');
      if (folActive) folActive.checked = data.followup?.active !== false;
      if (folHours && data.followup?.hoursAfter) folHours.value = String(data.followup.hoursAfter);
      if (folTpl && data.followup?.template) folTpl.value = data.followup.template;

      // 4. Confirmação Imediata de Agendamento
      const confActive = document.getElementById('wa-cfg-confirm-active');
      const confTpl = document.getElementById('wa-cfg-confirm-template');
      if (confActive) confActive.checked = data.confirmBooking?.active !== false;
      if (confTpl && data.confirmBooking?.template) confTpl.value = data.confirmBooking.template;

      // 5. Confirmação de Sinal PIX
      const pixActive = document.getElementById('wa-cfg-pix-active');
      const pixTpl = document.getElementById('wa-cfg-pix-template');
      if (pixActive) pixActive.checked = data.confirmPix?.active !== false;
      if (pixTpl && data.confirmPix?.template) pixTpl.value = data.confirmPix.template;

      // 6. Solicitação em Análise (Agendamento pelo Link)
      const pendActive = document.getElementById('wa-cfg-pending-active');
      const pendTpl = document.getElementById('wa-cfg-pending-template');
      if (pendActive) pendActive.checked = data.pendingApproval?.active !== false;
      if (pendTpl && data.pendingApproval?.template) pendTpl.value = data.pendingApproval.template;

      // 7. Agendamento Aceito / Confirmado
      const apprActive = document.getElementById('wa-cfg-approved-active');
      const apprTpl = document.getElementById('wa-cfg-approved-template');
      if (apprActive) apprActive.checked = data.bookingApproved?.active !== false;
      if (apprTpl && data.bookingApproved?.template) apprTpl.value = data.bookingApproved.template;

      // 8. Agendamento Não Aceito (Convite para Nova Data)
      const rejActive = document.getElementById('wa-cfg-rejected-active');
      const rejTpl = document.getElementById('wa-cfg-rejected-template');
      if (rejActive) rejActive.checked = data.bookingRejected?.active !== false;
      if (rejTpl && data.bookingRejected?.template) rejTpl.value = data.bookingRejected.template;

      // Inicializa todas as pré-visualizações do WhatsApp
      this.updateLivePreview();

    } catch (e) {
      console.warn('Erro ao carregar automações de WhatsApp:', e);
    }
  },

  async saveAutomationsFromForm() {
    const btn = document.getElementById('btn-save-wa-automations');
    const prevText = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = 'Salvando configurações...';
    }

    try {
      const payload = {
        reminder: {
          active: document.getElementById('wa-cfg-reminder-active')?.checked ?? true,
          hoursBefore: Number(document.getElementById('wa-cfg-reminder-hours')?.value || 2),
          template: (document.getElementById('wa-cfg-reminder-template')?.value || '').trim()
        },
        maintenance: {
          active: document.getElementById('wa-cfg-maintenance-active')?.checked ?? true,
          daysAfter: Number(document.getElementById('wa-cfg-maintenance-days')?.value || 20),
          template: (document.getElementById('wa-cfg-maintenance-template')?.value || '').trim()
        },
        followup: {
          active: document.getElementById('wa-cfg-followup-active')?.checked ?? true,
          hoursAfter: Number(document.getElementById('wa-cfg-followup-hours')?.value || 3),
          template: (document.getElementById('wa-cfg-followup-template')?.value || '').trim()
        },
        confirmBooking: {
          active: document.getElementById('wa-cfg-confirm-active')?.checked ?? true,
          template: (document.getElementById('wa-cfg-confirm-template')?.value || '').trim()
        },
        confirmPix: {
          active: document.getElementById('wa-cfg-pix-active')?.checked ?? true,
          template: (document.getElementById('wa-cfg-pix-template')?.value || '').trim()
        },
        pendingApproval: {
          active: document.getElementById('wa-cfg-pending-active')?.checked ?? true,
          template: (document.getElementById('wa-cfg-pending-template')?.value || '').trim()
        },
        bookingApproved: {
          active: document.getElementById('wa-cfg-approved-active')?.checked ?? true,
          template: (document.getElementById('wa-cfg-approved-template')?.value || '').trim()
        },
        bookingRejected: {
          active: document.getElementById('wa-cfg-rejected-active')?.checked ?? true,
          template: (document.getElementById('wa-cfg-rejected-template')?.value || '').trim()
        }
      };

      let result = null;
      if (window.AppStore && typeof window.AppStore.saveWhatsAppAutomations === 'function') {
        result = await window.AppStore.saveWhatsAppAutomations(payload);
      } else {
        const res = await fetch(window.AppStore.apiUrl('/whatsapp/automations'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        result = await res.json();
      }

      this.cachedAutomations = result?.automations || payload;
      this.updateLivePreview();

      if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
        window.AppRouter.showToast('Configurações do WhatsApp salvas com sucesso!');
      } else {
        alert('Configurações do WhatsApp salvas com sucesso!');
      }
    } catch (err) {
      console.error('Erro ao salvar automações:', err);
      if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
        window.AppRouter.showToast('Erro ao salvar configurações do WhatsApp.');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = prevText;
      }
    }
  },

  async runAutomationsNow() {
    const btn = document.getElementById('btn-run-wa-automations');
    const prevText = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '⏳ Verificando e processando lembretes...';
    }

    try {
      let result = null;
      if (window.AppStore && typeof window.AppStore.authFetch === 'function') {
        const res = await window.AppStore.authFetch(window.AppStore.apiUrl('/whatsapp/run-automations'), { method: 'POST' });
        result = await res.json();
      } else {
        const token = (window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '');
        const res = await fetch(window.AppStore.apiUrl('/whatsapp/run-automations'), {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + token }
        });
        result = await res.json();
      }

      const remindersSent = result?.remindersSent || 0;
      const totalChecked = result?.totalChecked || 0;
      const msg = `Verificação concluída: ${remindersSent} lembrete(s) disparado(s) de ${totalChecked} agendamentos verificados. Zero duplicidades.`;
      if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
        window.AppRouter.showToast(msg);
      } else {
        alert(msg);
      }
    } catch (err) {
      console.error('Erro ao acionar automações:', err);
      if (window.AppRouter && typeof window.AppRouter.showToast === 'function') {
        window.AppRouter.showToast('Erro ao processar lembretes.');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = prevText;
      }
    }
  }
};

window.WhatsAppAdmin = WhatsAppAdmin;

// Auto-check ao carregar a página + pulso automático de lembretes a cada 5 minutos (apenas em sessão Admin)
document.addEventListener('DOMContentLoaded', () => {
  const canPollAdmin = () => Boolean(
    window.AppStore &&
    typeof window.AppStore.isAdminSessionActive === 'function' &&
    window.AppStore.isAdminSessionActive()
  );
  const pollAutomations = () => {
    if (!canPollAdmin()) return;
    if (window.AppStore && typeof window.AppStore.authFetch === 'function') {
      window.AppStore.authFetch(window.AppStore.apiUrl('/whatsapp/run-automations')).catch(() => {});
    } else {
      const token = window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : (window.AppStore?.getAdminToken ? window.AppStore.getAdminToken() : '');
      fetch(window.AppStore.apiUrl('/whatsapp/run-automations'), {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      }).catch(() => {});
    }
  };
  setTimeout(() => {
    if (canPollAdmin()) WhatsAppAdmin.checkStatus();
  }, 1200);
  setTimeout(pollAutomations, 5000);
  setInterval(pollAutomations, 5 * 60 * 1000);
});

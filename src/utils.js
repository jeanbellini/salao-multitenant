const crypto = require('crypto');

const RESERVED_SLUGS = new Set([
  'superadmin',
  'api',
  'assets',
  'tenants',
  'styles',
  'js',
  's',
  'admin',
  'booking',
  'agendar',
  '_default'
]);

const DEFAULT_WORKING_HOURS = {
  0: { active: false, start: '08:00', end: '18:00' },
  1: { active: false, start: '08:00', end: '18:00' },
  2: { active: true, start: '08:30', end: '19:00', lunchStart: '12:00', lunchEnd: '13:00' },
  3: { active: true, start: '08:30', end: '19:00', lunchStart: '12:00', lunchEnd: '13:00' },
  4: { active: true, start: '08:30', end: '19:00', lunchStart: '12:00', lunchEnd: '13:00' },
  5: { active: true, start: '08:30', end: '19:30', lunchStart: '12:00', lunchEnd: '13:00' },
  6: { active: true, start: '08:30', end: '18:00', lunchStart: '12:00', lunchEnd: '13:00' }
};

const DEFAULT_BOOKING_RULES = {
  allowPayAtSalon: true,
  allowDeposit: true,
  allowFullPay: true,
  maxBookingAdvanceDays: 30,
  minBookingAdvanceHours: 2,
  cancellationPolicyHours: 24,
  delayToleranceMinutes: 15
};

const DEFAULT_WHATSAPP_AUTOMATIONS = {
  confirmBooking: {
    active: true,
    template:
      'Olá, *{cliente}*! ✨ Recebemos seu agendamento no *{estudio}*!\n\n' +
      '🗓️ *Data:* {data}\n⏰ *Horário:* {horario}\n💅 *Procedimento:* {servico}\n📍 *Endereço:* {endereco}\n\n' +
      'Te esperamos com muito carinho! 💕'
  },
  confirmPix: {
    active: true,
    template:
      '🎉 *Pagamento do Sinal Confirmado!*\n\n' +
      'Olá, *{cliente}*! Confirmamos seu sinal PIX com sucesso. Sua vaga para *{servico}* no dia *{data}* às *{horario}* está 100% garantida!\n\n' +
      '📍 *Endereço:* {endereco}\n\nAté breve! 💕'
  },
  reminder: {
    active: true,
    hoursBefore: 24,
    template:
      'Olá, *{cliente}*! Passando para lembrar do seu atendimento de *{servico}* {dia_atendimento} ({data}) às *{horario}* no *{estudio}*.\n\n' +
      '📍 *Endereço:* {endereco}\n\n' +
      'Por favor, confirme se poderá comparecer respondendo com um *OK*! Até logo ✨'
  },
  maintenance: {
    active: true,
    daysAfter: 20,
    template:
      'Oi, *{cliente}*! Tudo bem? Já se passaram {dias} dias desde o seu último atendimento de *{servico}* no *{estudio}*.\n\n' +
      'Para manter o resultado sempre impecável, que tal agendar o seu retorno? Escolha seu horário pelo nosso link: {link}\n\n' +
      'Estamos te esperando! ✨'
  },
  followup: {
    active: true,
    hoursAfter: 3,
    template:
      'Olá, *{cliente}*! Adoramos te receber hoje no *{estudio}*! 💕\n\n' +
      'O que achou do seu atendimento? Se puder tirar uma fotinho do resultado e nos marcar no Instagram *{instagram}*, vamos amar repostar! Tenha um dia maravilhoso! ✨'
  },
  pendingApproval: {
    active: true,
    template:
      'Olá, *{cliente}*! ✨ Recebemos sua solicitação de agendamento no *{estudio}*.\n\n' +
      '🗓️ *Data:* {data}\n⏰ *Horário:* {horario}\n💅 *Procedimento:* {servico}\n\n' +
      '⏳ *Status:* Em análise! Assim que nossa equipe confirmar a disponibilidade, você receberá a confirmação por aqui. 💕'
  },
  bookingApproved: {
    active: true,
    template:
      '✅ *Agendamento Confirmado!*\n\n' +
      'Olá, *{cliente}*! Ótima notícia: seu agendamento no *{estudio}* foi aceito e está confirmado! ✨\n\n' +
      '🗓️ *Data:* {data}\n⏰ *Horário:* {horario}\n💅 *Procedimento:* {servico}\n📍 *Endereço:* {endereco}\n\n' +
      'Te esperamos com muito carinho! 💕'
  },
  bookingRejected: {
    active: true,
    template:
      'Olá, *{cliente}*. Infelizmente não conseguimos aceitar o seu agendamento de *{servico}* para o dia *{data}* às *{horario}*.\n\n' +
      '{motivo}\n\nMas você pode escolher uma nova data e horário pelo nosso link: {link} 💕\n\n' +
      'Qualquer dúvida, estamos à disposição por aqui!'
  }
};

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
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function getBrazilNow() {
  const now = new Date();
  const todayStr = todayInSaoPaulo();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = {};
  fmt.formatToParts(now).forEach((p) => {
    parts[p.type] = p.value;
  });
  const hours = parseInt(parts.hour, 10) % 24;
  const minutes = parseInt(parts.minute, 10);
  return {
    now,
    todayStr,
    hours,
    minutes,
    currentMins: hours * 60 + minutes
  };
}

function toMins(str) {
  if (!str) return 0;
  const [h, m] = String(str).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function toEndMins(str, startMins = 0) {
  if (!str) return 1440;
  const trimmed = String(str).trim();
  if (trimmed === '00:00' || trimmed === '24:00') return 1440;
  const mins = toMins(trimmed);
  if (mins === 0 && startMins > 0) return 1440;
  return mins;
}

function toTimeStr(mins) {
  const h = Math.floor(mins / 60).toString().padStart(2, '0');
  const m = (mins % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}

function hasValidLunch(cfg) {
  if (!cfg || !cfg.lunchStart || !cfg.lunchEnd) return false;
  return toMins(cfg.lunchEnd) > toMins(cfg.lunchStart);
}

function getRelativeAppointmentDayInfo(aptDateStr) {
  if (!aptDateStr || typeof aptDateStr !== 'string') {
    return { diaAtendimento: '', diaSemana: '', dateFormatted: '', diffDays: null };
  }
  const cleanDate = aptDateStr.trim();
  const parts = cleanDate.split('-');
  const dateFormatted = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : cleanDate;

  const weekdays = [
    'domingo',
    'segunda-feira',
    'terça-feira',
    'quarta-feira',
    'quinta-feira',
    'sexta-feira',
    'sábado'
  ];
  const weekdaysWithPrep = [
    'no domingo',
    'na segunda-feira',
    'na terça-feira',
    'na quarta-feira',
    'na quinta-feira',
    'na sexta-feira',
    'no sábado'
  ];

  const aptDateObj = new Date(`${cleanDate}T12:00:00-03:00`);
  if (isNaN(aptDateObj.getTime())) {
    return { diaAtendimento: `no dia ${dateFormatted}`, diaSemana: '', dateFormatted, diffDays: null };
  }

  const dow = aptDateObj.getUTCDay();
  const diaSemana = weekdays[dow] || '';
  const todayStr = todayInSaoPaulo();
  const todayObj = new Date(`${todayStr}T12:00:00-03:00`);
  const diffDays = Math.round((aptDateObj.getTime() - todayObj.getTime()) / (1000 * 60 * 60 * 24));

  let diaAtendimento = '';
  if (diffDays === 0) {
    diaAtendimento = `hoje (${diaSemana})`;
  } else if (diffDays === 1) {
    diaAtendimento = `amanhã (${diaSemana})`;
  } else {
    diaAtendimento = weekdaysWithPrep[dow] || `no dia ${dateFormatted}`;
  }

  return { diaAtendimento, diaSemana, dateFormatted, diffDays };
}

function formatMonitorTimestampSP(isoOrDate) {
  if (!isoOrDate) return 'Sem registro';
  try {
    const dt = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
    if (isNaN(dt.getTime())) return 'Sem registro';
    return dt.toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch (_) {
    return String(isoOrDate);
  }
}

function normalizeWhatsAppPhone(rawPhone) {
  const cleanPhone = String(rawPhone || '').replace(/\D/g, '');
  if (cleanPhone.length < 10) return '';
  return cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
}

function normalizePhoneCompare(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length > 11) {
    return digits.slice(2);
  }
  return digits;
}

function isInactiveAppointmentStatus(status) {
  return status === 'cancelled' || status === 'rejected';
}

const APPOINTMENT_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function generateUniqueAppointmentId() {
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += APPOINTMENT_ID_ALPHABET[bytes[i] % APPOINTMENT_ID_ALPHABET.length];
  }
  return `AG-${code}`;
}

function generateTenantId() {
  return `tnt_${crypto.randomBytes(6).toString('hex')}`;
}

function isValidSlug(slug) {
  if (typeof slug !== 'string') return false;
  const clean = slug.trim().toLowerCase();
  if (!clean || clean.length < 2 || clean.length > 60) return false;
  if (RESERVED_SLUGS.has(clean)) return false;
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clean);
}

function sanitizeLandingFolder(folder) {
  const clean = String(folder || '_default').trim();
  if (!clean || clean === '_default') return '_default';
  if (/^[a-z0-9][a-z0-9_-]*$/i.test(clean)) return clean;
  return '_default';
}

function stripQrBase64FromPaymentData(paymentData) {
  if (!paymentData || typeof paymentData !== 'object') return paymentData;
  if (!paymentData.qrCodeBase64) return paymentData;
  const { qrCodeBase64, ...rest } = paymentData;
  return rest;
}

function getSecureClientIp(req) {
  const vercelRealIp = req.headers?.['x-real-ip'];
  if (vercelRealIp) {
    return String(vercelRealIp).trim().replace(/[^a-zA-Z0-9.:_-]/g, '_');
  }
  const vercelForwarded = req.headers?.['x-vercel-forwarded-for'];
  if (vercelForwarded) {
    const parts = String(vercelForwarded).split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) {
      return parts[0].replace(/[^a-zA-Z0-9.:_-]/g, '_');
    }
  }
  const rawIp = req.ip || req.socket?.remoteAddress || 'local';
  return String(rawIp).replace(/[^a-zA-Z0-9.:_-]/g, '_');
}

function getPublicBaseUrl(req) {
  const envUrl = String(process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  if (req && req.get) {
    const proto = String(req.headers?.['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers?.['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
    if (host) return `${proto}://${host}`;
  }
  return '';
}

function getTenantPublicUrl(tenant, req = null) {
  if (!tenant) return getPublicBaseUrl(req);
  if (tenant.customDomain) {
    return `https://${tenant.customDomain}`;
  }
  const base = getPublicBaseUrl(req);
  if (base) return `${base}/s/${tenant.slug}`;
  return `/s/${tenant.slug}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

module.exports = {
  RESERVED_SLUGS,
  DEFAULT_WORKING_HOURS,
  DEFAULT_BOOKING_RULES,
  DEFAULT_WHATSAPP_AUTOMATIONS,
  todayInSaoPaulo,
  dateKeyInSaoPaulo,
  getBrazilNow,
  toMins,
  toEndMins,
  toTimeStr,
  hasValidLunch,
  getRelativeAppointmentDayInfo,
  formatMonitorTimestampSP,
  normalizeWhatsAppPhone,
  normalizePhoneCompare,
  isInactiveAppointmentStatus,
  generateUniqueAppointmentId,
  generateTenantId,
  isValidSlug,
  sanitizeLandingFolder,
  stripQrBase64FromPaymentData,
  getSecureClientIp,
  getPublicBaseUrl,
  getTenantPublicUrl,
  escapeHtml,
  safeJsonForScript
};

const {
  supabase,
  isTestMode,
  testStore,
  sb,
  ensureDatabaseAvailable
} = require('./supabase');
const {
  DEFAULT_WORKING_HOURS,
  DEFAULT_BOOKING_RULES,
  DEFAULT_WHATSAPP_AUTOMATIONS,
  generateTenantId,
  sanitizeLandingFolder,
  stripQrBase64FromPaymentData
} = require('./utils');
const {
  READ_CACHE_TTL_MS,
  CATALOG_CACHE_TTL_MS,
  tenantBySlugCache,
  tenantByDomainCache,
  settingsCache,
  servicesCache,
  categoriesCache,
  staffCache,
  invalidateTenantCache,
  invalidateSettingsCache,
  invalidateCategoriesCache,
  invalidateStaffCache,
  invalidateServicesCache,
  invalidateAllForTenant
} = require('./cache');

// =========================================================================
// MAPPERS
// =========================================================================
function mapTenantRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    customDomain: row.custom_domain || null,
    name: row.name,
    status: row.status || 'active',
    landingFolder: sanitizeLandingFolder(row.landing_folder || '_default'),
    evolutionInstance: row.evolution_instance || null,
    whatsappDispatchEnabled: row.whatsapp_dispatch_enabled !== false,
    seoTitle: row.seo_title || '',
    seoDescription: row.seo_description || '',
    seoImageUrl: row.seo_image_url || '',
    planPrice: Number(row.plan_price ?? 100),
    billingDueDay: Number(row.billing_due_day ?? 10),
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapSettingsRow(row) {
  if (!row) return null;
  const wh = (row.working_hours && typeof row.working_hours === 'object') ? row.working_hours : DEFAULT_WORKING_HOURS;
  const br = (row.booking_rules && typeof row.booking_rules === 'object') ? row.booking_rules : DEFAULT_BOOKING_RULES;
  const wa = (row.whatsapp_automations && typeof row.whatsapp_automations === 'object') ? row.whatsapp_automations : {};
  return {
    tenantId: row.tenant_id,
    studioName: row.studio_name || 'Meu Studio',
    tagline: row.tagline || '',
    phone: row.phone || '',
    phoneFormatted: row.phone_formatted || '',
    instagram: row.instagram || '',
    address: row.address || '',
    adminPin: String(row.admin_pin || '').trim(),
    requireManualApproval: row.require_manual_approval !== false,
    pixRequired: row.pix_required !== false,
    allowPayAtSalon: br.allowPayAtSalon !== false,
    allowDeposit: br.allowDeposit !== false,
    allowFullPay: br.allowFullPay !== false,
    pixMode: row.pix_mode || 'automatic',
    pixType: row.pix_type || 'fixed',
    pixAmount: Number(row.pix_amount ?? 30),
    mercadopagoToken: row.mercadopago_token || '',
    mercadopagoWebhookSecret: row.mercadopago_webhook_secret || '',
    mercadopagoOAuth: (br.mercadopagoOAuth && typeof br.mercadopagoOAuth === 'object') ? br.mercadopagoOAuth : null,
    pixKey: row.pix_key || '',
    pixKeyType: row.pix_key_type || 'Celular',
    pixHolder: row.pix_holder || '',
    pixBank: row.pix_bank || '',
    pixCity: row.pix_city || 'SAO PAULO',
    maxBookingAdvanceDays: Number(br.maxBookingAdvanceDays || 30),
    minBookingAdvanceHours: Number(br.minBookingAdvanceHours ?? 2),
    cancellationPolicyHours: Number(br.cancellationPolicyHours ?? 24),
    delayToleranceMinutes: Number(br.delayToleranceMinutes ?? 15),
    reservationHoldMinutes: Number(row.reservation_hold_minutes ?? 15),
    bufferMinutes: Number(row.buffer_minutes ?? 0),
    workingHours: wh,
    whatsappAutomations: { ...DEFAULT_WHATSAPP_AUTOMATIONS, ...wa },
    manualTransactions: Array.isArray(row.manual_transactions) ? row.manual_transactions : [],
    updatedAt: row.updated_at
  };
}

function sanitizePublicSettings(internal, isAdmin = false) {
  const safe = { ...(internal || {}) };
  const rawToken = String(safe.mercadopagoToken || '').trim();
  const hasToken = rawToken.length > 15 && !rawToken.includes('•');
  const maskedToken = hasToken ? `${rawToken.slice(0, 8)}••••••••••••${rawToken.slice(-4)}` : '';

  const rawWebhookSecret = String(safe.mercadopagoWebhookSecret || '').trim();
  const hasWebhookSecret = rawWebhookSecret.length > 8 && !rawWebhookSecret.includes('•');

  const rawPin = String(safe.adminPin || '').trim();
  const isHashed = rawPin.startsWith('scrypt$');
  const oauth = (safe.mercadopagoOAuth && typeof safe.mercadopagoOAuth === 'object') ? safe.mercadopagoOAuth : null;

  delete safe.mercadopagoToken;
  delete safe.mercadopagoWebhookSecret;
  delete safe.mercadopagoOAuth;
  delete safe.adminPin;

  const cleanedWh = {};
  if (safe.workingHours && typeof safe.workingHours === 'object') {
    for (let d = 0; d <= 6; d++) {
      if (safe.workingHours[d]) cleanedWh[d] = safe.workingHours[d];
    }
  }
  safe.workingHours = cleanedWh;

  if (!isAdmin) {
    delete safe.manualTransactions;
    delete safe.whatsappAutomations;
    return {
      studioName: safe.studioName,
      tagline: safe.tagline,
      phone: safe.phone,
      phoneFormatted: safe.phoneFormatted,
      instagram: safe.instagram,
      address: safe.address,
      requireManualApproval: safe.requireManualApproval !== false,
      pixRequired: safe.pixRequired,
      allowPayAtSalon: safe.allowPayAtSalon,
      allowDeposit: safe.allowDeposit,
      allowFullPay: safe.allowFullPay,
      pixMode: safe.pixMode,
      pixType: safe.pixType,
      pixAmount: safe.pixAmount,
      pixKey: safe.pixKey,
      pixKeyType: safe.pixKeyType,
      pixHolder: safe.pixHolder,
      pixBank: safe.pixBank,
      pixCity: safe.pixCity,
      maxBookingAdvanceDays: safe.maxBookingAdvanceDays,
      minBookingAdvanceHours: safe.minBookingAdvanceHours,
      cancellationPolicyHours: safe.cancellationPolicyHours,
      delayToleranceMinutes: safe.delayToleranceMinutes,
      reservationHoldMinutes: safe.reservationHoldMinutes,
      bufferMinutes: safe.bufferMinutes,
      workingHours: safe.workingHours
    };
  }

  return {
    ...safe,
    hasMercadoPagoToken: hasToken,
    mercadopagoTokenMasked: maskedToken,
    hasMercadoPagoWebhookSecret: hasWebhookSecret,
    mpOAuthConnected: Boolean(hasToken && oauth?.connected),
    mpOAuthUserId: oauth?.userId ? String(oauth.userId) : '',
    mpOAuthNickname: oauth?.nickname ? String(oauth.nickname) : '',
    mpOAuthEmail: oauth?.email ? String(oauth.email) : '',
    mpOAuthConnectedAt: oauth?.connectedAt || null,
    mpOAuthExpiresAt: oauth?.expiresAt || null,
    hasCustomPin: true,
    mustChangePin: false,
    pinLength: isHashed ? 6 : rawPin.length
  };
}

function mapServiceRow(s) {
  if (!s) return null;
  return {
    id: s.id,
    tenantId: s.tenant_id,
    name: s.name,
    category: s.category,
    price: Number(s.price || 0),
    duration: Number(s.duration || 60),
    description: s.description || '',
    image: s.image || '',
    popular: Boolean(s.popular),
    isAddon: Boolean(s.is_addon),
    isPackage: Boolean(s.is_package),
    sessionsCount: Number(s.sessions_count || 1),
    includedServiceIds: Array.isArray(s.included_service_ids) ? s.included_service_ids : [],
    paymentRule: s.payment_rule || 'inherit',
    customDepositType: s.custom_deposit_type || '',
    customDepositAmount: Number(s.custom_deposit_amount || 0),
    maintenanceIntervalDays: Number(s.maintenance_interval_days || 0),
    assignedStaffIds: Array.isArray(s.assigned_staff_ids) ? s.assigned_staff_ids : [],
    dateRangeEnabled: Boolean(s.date_range_enabled),
    startDate: s.start_date || '',
    endDate: s.end_date || '',
    advanceEnabled: Boolean(s.advance_enabled),
    advanceDays: Number(s.advance_days || 0),
    specialDaysEnabled: Boolean(s.special_days_enabled),
    specialDaysMode: s.special_days_mode || 'all',
    specialDaysList: Array.isArray(s.special_days_list) ? s.special_days_list : [0, 1, 2, 3, 4, 5, 6],
    specialDaysStart: s.special_days_start || '08:30',
    specialDaysEnd: s.special_days_end || '19:00',
    active: s.active !== false,
    createdAt: s.created_at
  };
}

function mapStaffRow(st) {
  if (!st) return null;
  return {
    id: st.id,
    tenantId: st.tenant_id,
    name: st.name,
    role: st.role,
    phone: st.phone || '',
    color: st.color || '#1B3629',
    customHoursEnabled: Boolean(st.custom_hours_enabled),
    workingHours: st.working_hours || null,
    active: st.active !== false,
    createdAt: st.created_at
  };
}

function mapCategoryRow(c) {
  if (!c) return null;
  return {
    id: c.id,
    tenantId: c.tenant_id,
    name: String(c.name || '').trim(),
    order: Number(c.display_order || 1),
    active: c.active !== false
  };
}

function mapSupabaseAppointment(row) {
  if (!row) return null;
  const paymentData = (row.pix_payment_data && typeof row.pix_payment_data === 'object') ? row.pix_payment_data : {};
  return {
    id: row.id,
    tenantId: row.tenant_id,
    clientName: row.client_name,
    clientPhone: row.client_phone,
    serviceId: row.service_id || null,
    serviceName: row.service_name,
    servicePrice: Number(row.service_price || 0),
    staffId: row.staff_id || paymentData.staffId || null,
    staffName: row.staff_name || paymentData.staffName || '',
    addons: Array.isArray(row.addons) ? row.addons : [],
    totalPrice: Number(row.total_price || 0),
    date: row.date,
    time: row.time,
    duration: Number(row.duration || 60),
    status: row.status,
    pixDepositAmount: Number(row.pix_deposit_amount || 0),
    pixStatus: row.pix_status || 'waived',
    pixPaymentData: paymentData,
    notes: row.notes || '',
    hasPreviousNails: row.has_previous_nails || 'Não',
    isPackageSession: Boolean(row.is_package_session || paymentData.isPackageSession),
    packageName: row.package_name || paymentData.packageName || '',
    reminderSent: Boolean(row.reminder_sent || paymentData.reminderSent),
    reminderSentAt: row.reminder_sent_at || paymentData.reminderSentAt || null,
    maintenanceSent: Boolean(row.maintenance_sent || paymentData.maintenanceSent),
    maintenanceSentAt: row.maintenance_sent_at || paymentData.maintenanceSentAt || null,
    followupSent: Boolean(row.followup_sent || paymentData.followupSent),
    followupSentAt: row.followup_sent_at || paymentData.followupSentAt || null,
    completedAt: row.completed_at || null,
    paidAt: row.paid_at || null,
    requiresManualApproval: Boolean(paymentData.requiresManualApproval),
    pixRefunded: Boolean(row.pix_refunded || paymentData.pixRefunded),
    pixRefundedAt: row.pix_refunded_at || paymentData.pixRefundedAt || null,
    chosenPaymentMode: row.chosen_payment_mode || paymentData.chosenPaymentMode || undefined,
    rejectionReason: row.rejection_reason || paymentData.rejectionReason || '',
    rejectedAt: row.rejected_at || paymentData.rejectedAt || null,
    approvedAt: row.approved_at || paymentData.approvedAt || null,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  };
}

function sanitizeAppointmentForPublicClient(apt, accessToken = null) {
  if (!apt) return null;
  const pData = apt.pixPaymentData || {};
  const requiresManual = Boolean(apt.requiresManualApproval || pData.requiresManualApproval);
  const payload = {
    id: apt.id,
    clientName: apt.clientName,
    serviceId: apt.serviceId,
    serviceName: apt.serviceName,
    addons: apt.addons || [],
    staffId: apt.staffId,
    staffName: apt.staffName,
    date: apt.date,
    time: apt.time,
    duration: apt.duration,
    totalPrice: apt.totalPrice,
    pixDepositAmount: apt.pixDepositAmount,
    status: apt.status,
    pixStatus: apt.pixStatus,
    chosenPaymentMode: apt.chosenPaymentMode || pData.chosenPaymentMode,
    requiresManualApproval: requiresManual,
    isPackageSession: apt.isPackageSession,
    packageName: apt.packageName,
    expiresAt: apt.expiresAt,
    paidAt: apt.paidAt,
    pixPaymentData: {
      gateway: pData.gateway,
      qrCode: pData.qrCode,
      qrCodeBase64: pData.qrCodeBase64,
      pixKey: pData.pixKey,
      requiresManualApproval: requiresManual
    }
  };
  if (accessToken) {
    payload.accessToken = accessToken;
  }
  return payload;
}

function mapClientPackageRow(p) {
  if (!p) return null;
  return {
    id: p.id,
    tenantId: p.tenant_id,
    clientName: p.client_name,
    clientPhone: p.client_phone,
    clientPhoneFormatted: p.client_phone_formatted || p.client_phone,
    serviceId: p.service_id || '',
    packageName: p.package_name || 'Pacote Promocional',
    totalSessions: Number(p.total_sessions || 4),
    usedSessions: Number(p.used_sessions || 0),
    remainingSessions: Number(p.remaining_sessions ?? Math.max(0, Number(p.total_sessions || 4) - Number(p.used_sessions || 0))),
    status: p.status || 'active',
    createdAt: p.created_at_text || (p.created_at ? String(p.created_at).slice(0, 10) : ''),
    expiresAt: p.expires_at_text || '',
    notes: p.notes || '',
    history: Array.isArray(p.history) ? p.history : []
  };
}

// =========================================================================
// TENANTS CRUD
// =========================================================================
async function listTenants() {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    return Array.from(testStore.tenants.values())
      .map(mapTenantRow)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }
  const data = await sb(
    supabase.from('tenants').select('*').order('created_at', { ascending: false }),
    'listTenants'
  );
  return (data || []).map(mapTenantRow);
}

async function getTenantById(tenantId) {
  const mode = ensureDatabaseAvailable();
  if (!tenantId) return null;
  if (mode === 'test') {
    return mapTenantRow(testStore.tenants.get(tenantId) || null);
  }
  const { data, error } = await supabase.from('tenants').select('*').eq('id', tenantId).maybeSingle();
  if (error) throw error;
  return mapTenantRow(data);
}

async function getTenantBySlug(slug, { bypassCache = false } = {}) {
  const mode = ensureDatabaseAvailable();
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean) return null;
  if (!bypassCache) {
    const cached = tenantBySlugCache.get(clean);
    if (cached) return cached;
  }
  let tenant = null;
  if (mode === 'test') {
    const found = Array.from(testStore.tenants.values()).find((t) => t.slug === clean);
    tenant = mapTenantRow(found || null);
  } else {
    const { data, error } = await supabase.from('tenants').select('*').eq('slug', clean).maybeSingle();
    if (error) throw error;
    tenant = mapTenantRow(data);
  }
  if (tenant) {
    tenantBySlugCache.set(clean, tenant);
    if (tenant.customDomain) tenantByDomainCache.set(tenant.customDomain, tenant);
  }
  return tenant;
}

async function getTenantByDomain(domain, { bypassCache = false } = {}) {
  const mode = ensureDatabaseAvailable();
  const clean = String(domain || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '');
  if (!clean) return null;
  if (!bypassCache) {
    const cached = tenantByDomainCache.get(clean);
    if (cached) return cached;
  }
  let tenant = null;
  if (mode === 'test') {
    const found = Array.from(testStore.tenants.values()).find((t) => t.custom_domain === clean);
    tenant = mapTenantRow(found || null);
  } else {
    const { data, error } = await supabase.from('tenants').select('*').eq('custom_domain', clean).maybeSingle();
    if (error) throw error;
    tenant = mapTenantRow(data);
  }
  if (tenant) {
    tenantByDomainCache.set(clean, tenant);
    tenantBySlugCache.set(tenant.slug, tenant);
  }
  return tenant;
}

async function createTenantWithDefaults(tenantInput, settingsInput = {}, initialCategories = null) {
  const mode = ensureDatabaseAvailable();
  const nowIso = new Date().toISOString();
  const tenantId = tenantInput.id || generateTenantId();
  const cleanSlug = String(tenantInput.slug || '').trim().toLowerCase();
  const cleanDomain = tenantInput.customDomain
    ? String(tenantInput.customDomain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '')
    : null;
  const evolutionInstance = tenantInput.evolutionInstance
    ? String(tenantInput.evolutionInstance).trim()
    : cleanSlug;

  const tenantRow = {
    id: tenantId,
    slug: cleanSlug,
    custom_domain: cleanDomain || null,
    name: String(tenantInput.name || cleanSlug).trim(),
    status: tenantInput.status || 'active',
    landing_folder: sanitizeLandingFolder(tenantInput.landingFolder || '_default'),
    evolution_instance: evolutionInstance || null,
    whatsapp_dispatch_enabled: tenantInput.whatsappDispatchEnabled !== false,
    seo_title: tenantInput.seoTitle || `${tenantInput.name || cleanSlug} | Agendamento Online`,
    seo_description: tenantInput.seoDescription || 'Agende seu horário online com praticidade.',
    seo_image_url: tenantInput.seoImageUrl || '',
    plan_price: Number(tenantInput.planPrice ?? 100),
    billing_due_day: Number(tenantInput.billingDueDay ?? 10),
    notes: tenantInput.notes || '',
    created_at: nowIso,
    updated_at: nowIso
  };

  const settingsRow = {
    tenant_id: tenantId,
    studio_name: settingsInput.studioName || tenantRow.name,
    tagline: settingsInput.tagline || 'Beleza, Cuidado e Bem-Estar',
    phone: settingsInput.phone || '',
    phone_formatted: settingsInput.phoneFormatted || '',
    instagram: settingsInput.instagram || '',
    address: settingsInput.address || '',
    admin_pin: settingsInput.adminPinHash,
    require_manual_approval: settingsInput.requireManualApproval !== false,
    pix_required: settingsInput.pixRequired !== false,
    pix_mode: settingsInput.pixMode || 'automatic',
    pix_type: settingsInput.pixType || 'fixed',
    pix_amount: Number(settingsInput.pixAmount ?? 30),
    mercadopago_token: settingsInput.mercadopagoToken || '',
    mercadopago_webhook_secret: settingsInput.mercadopagoWebhookSecret || '',
    pix_key: settingsInput.pixKey || '',
    pix_key_type: settingsInput.pixKeyType || 'Celular',
    pix_holder: settingsInput.pixHolder || tenantRow.name,
    pix_bank: settingsInput.pixBank || '',
    pix_city: settingsInput.pixCity || 'SAO PAULO',
    reservation_hold_minutes: Number(settingsInput.reservationHoldMinutes ?? 15),
    buffer_minutes: Number(settingsInput.bufferMinutes ?? 0),
    working_hours: settingsInput.workingHours || DEFAULT_WORKING_HOURS,
    booking_rules: settingsInput.bookingRules || DEFAULT_BOOKING_RULES,
    whatsapp_automations: settingsInput.whatsappAutomations || DEFAULT_WHATSAPP_AUTOMATIONS,
    manual_transactions: [],
    updated_at: nowIso
  };

  const defaultCats = Array.isArray(initialCategories) && initialCategories.length > 0
    ? initialCategories
    : [
        { id: `cat-${Date.now()}-1`, name: 'Principais', order: 1, active: true },
        { id: `cat-${Date.now()}-2`, name: 'Adicionais', order: 2, active: true }
      ];

  const defaultStaff = {
    id: `stf-${Date.now()}`,
    name: settingsInput.defaultStaffName || tenantRow.name,
    role: settingsInput.defaultStaffRole || 'Especialista',
    phone: settingsInput.phoneFormatted || '',
    color: '#1B3629',
    custom_hours_enabled: false,
    working_hours: null,
    active: true,
    created_at: nowIso
  };

  if (mode === 'test') {
    for (const existing of testStore.tenants.values()) {
      if (existing.slug === tenantRow.slug) {
        const err = new Error('Slug já está em uso por outro salão.');
        err.status = 409;
        throw err;
      }
      if (tenantRow.custom_domain && existing.custom_domain === tenantRow.custom_domain) {
        const err = new Error('Domínio customizado já está em uso.');
        err.status = 409;
        throw err;
      }
    }
    testStore.tenants.set(tenantId, tenantRow);
    testStore.tenantSettings.set(tenantId, settingsRow);
    testStore.categories.set(
      tenantId,
      defaultCats.map((c, idx) => ({
        tenant_id: tenantId,
        id: c.id || `cat-${idx + 1}`,
        name: c.name,
        display_order: Number(c.order || idx + 1),
        active: c.active !== false
      }))
    );
    testStore.staff.set(tenantId, [{ tenant_id: tenantId, ...defaultStaff }]);
    testStore.services.set(tenantId, []);
    testStore.appointments.set(tenantId, []);
    testStore.blocks.set(tenantId, []);
    testStore.clientPackages.set(tenantId, []);
    return mapTenantRow(tenantRow);
  }

  await sb(supabase.from('tenants').insert(tenantRow), 'createTenantWithDefaults:tenants');
  try {
    await sb(supabase.from('tenant_settings').insert(settingsRow), 'createTenantWithDefaults:settings');
    await sb(
      supabase.from('categories').insert(
        defaultCats.map((c, idx) => ({
          tenant_id: tenantId,
          id: c.id || `cat-${Date.now()}-${idx + 1}`,
          name: c.name,
          display_order: Number(c.order || idx + 1),
          active: c.active !== false
        }))
      ),
      'createTenantWithDefaults:categories'
    );
    await sb(
      supabase.from('staff').insert({ tenant_id: tenantId, ...defaultStaff }),
      'createTenantWithDefaults:staff'
    );
  } catch (err) {
    await supabase.from('tenants').delete().eq('id', tenantId).catch(() => {});
    throw err;
  }

  const mapped = mapTenantRow(tenantRow);
  invalidateTenantCache(mapped);
  return mapped;
}

async function updateTenantById(tenantId, updates) {
  const mode = ensureDatabaseAvailable();
  const existing = await getTenantById(tenantId);
  if (!existing) return null;

  const patch = {
    updated_at: new Date().toISOString()
  };
  if (updates.name !== undefined) patch.name = String(updates.name).trim();
  if (updates.slug !== undefined) patch.slug = String(updates.slug).trim().toLowerCase();
  if (updates.customDomain !== undefined) {
    const clean = updates.customDomain
      ? String(updates.customDomain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '')
      : null;
    patch.custom_domain = clean || null;
  }
  if (updates.status !== undefined) patch.status = updates.status;
  if (updates.landingFolder !== undefined) patch.landing_folder = sanitizeLandingFolder(updates.landingFolder);
  if (updates.evolutionInstance !== undefined) patch.evolution_instance = updates.evolutionInstance ? String(updates.evolutionInstance).trim() : null;
  if (updates.whatsappDispatchEnabled !== undefined) patch.whatsapp_dispatch_enabled = Boolean(updates.whatsappDispatchEnabled);
  if (updates.seoTitle !== undefined) patch.seo_title = updates.seoTitle || '';
  if (updates.seoDescription !== undefined) patch.seo_description = updates.seoDescription || '';
  if (updates.seoImageUrl !== undefined) patch.seo_image_url = updates.seoImageUrl || '';
  if (updates.planPrice !== undefined) patch.plan_price = Number(updates.planPrice || 0);
  if (updates.billingDueDay !== undefined) patch.billing_due_day = Number(updates.billingDueDay || 10);
  if (updates.notes !== undefined) patch.notes = String(updates.notes || '');

  invalidateTenantCache(existing);

  if (mode === 'test') {
    const current = testStore.tenants.get(tenantId);
    const next = { ...current, ...patch };
    testStore.tenants.set(tenantId, next);
    const mapped = mapTenantRow(next);
    invalidateTenantCache(mapped);
    return mapped;
  }

  const data = await sb(
    supabase.from('tenants').update(patch).eq('id', tenantId).select('*').single(),
    'updateTenantById'
  );
  const mapped = mapTenantRow(data);
  invalidateTenantCache(mapped);
  return mapped;
}

async function deleteTenantById(tenantId) {
  const mode = ensureDatabaseAvailable();
  const existing = await getTenantById(tenantId);
  if (!existing) return false;

  invalidateAllForTenant(existing);

  if (mode === 'test') {
    testStore.tenants.delete(tenantId);
    testStore.tenantSettings.delete(tenantId);
    testStore.categories.delete(tenantId);
    testStore.staff.delete(tenantId);
    testStore.services.delete(tenantId);
    testStore.appointments.delete(tenantId);
    testStore.blocks.delete(tenantId);
    testStore.clientPackages.delete(tenantId);
    return true;
  }

  await sb(supabase.from('tenants').delete().eq('id', tenantId), 'deleteTenantById');
  return true;
}

// =========================================================================
// TENANT SETTINGS
// =========================================================================
async function getTenantSettingsInternal(tenantId, { bypassCache = false } = {}) {
  const mode = ensureDatabaseAvailable();
  if (!tenantId) return null;
  if (!bypassCache) {
    const cached = settingsCache.get(tenantId);
    if (cached) return cached;
  }

  let mapped = null;
  if (mode === 'test') {
    mapped = mapSettingsRow(testStore.tenantSettings.get(tenantId) || null);
  } else {
    const { data, error } = await supabase
      .from('tenant_settings')
      .select('*')
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (error) throw error;
    mapped = mapSettingsRow(data);
  }

  if (mapped) {
    settingsCache.set(tenantId, mapped, READ_CACHE_TTL_MS);
  }
  return mapped;
}

async function saveTenantSettingsInternal(tenantId, nextSettings) {
  const mode = ensureDatabaseAvailable();
  const nowIso = new Date().toISOString();
  const bookingRules = {
    allowPayAtSalon: nextSettings.allowPayAtSalon !== false,
    allowDeposit: nextSettings.allowDeposit !== false,
    allowFullPay: nextSettings.allowFullPay !== false,
    maxBookingAdvanceDays: Number(nextSettings.maxBookingAdvanceDays || 30),
    minBookingAdvanceHours: Number(nextSettings.minBookingAdvanceHours ?? 2),
    cancellationPolicyHours: Number(nextSettings.cancellationPolicyHours ?? 24),
    delayToleranceMinutes: Number(nextSettings.delayToleranceMinutes ?? 15),
    ...(nextSettings.mercadopagoOAuth && typeof nextSettings.mercadopagoOAuth === 'object'
      ? { mercadopagoOAuth: nextSettings.mercadopagoOAuth }
      : {})
  };

  const payload = {
    tenant_id: tenantId,
    studio_name: nextSettings.studioName,
    tagline: nextSettings.tagline,
    phone: nextSettings.phone,
    phone_formatted: nextSettings.phoneFormatted,
    instagram: nextSettings.instagram,
    address: nextSettings.address,
    admin_pin: nextSettings.adminPin,
    require_manual_approval: nextSettings.requireManualApproval !== false,
    pix_required: nextSettings.pixRequired !== false,
    pix_mode: nextSettings.pixMode || 'automatic',
    pix_type: nextSettings.pixType || 'fixed',
    pix_amount: Number(nextSettings.pixAmount ?? 30),
    mercadopago_token: nextSettings.mercadopagoToken || '',
    mercadopago_webhook_secret: nextSettings.mercadopagoWebhookSecret || '',
    pix_key: nextSettings.pixKey || '',
    pix_key_type: nextSettings.pixKeyType || 'Celular',
    pix_holder: nextSettings.pixHolder || '',
    pix_bank: nextSettings.pixBank || '',
    pix_city: nextSettings.pixCity || 'SAO PAULO',
    reservation_hold_minutes: Number(nextSettings.reservationHoldMinutes ?? 15),
    buffer_minutes: Number(nextSettings.bufferMinutes ?? 0),
    working_hours: nextSettings.workingHours || DEFAULT_WORKING_HOURS,
    booking_rules: bookingRules,
    whatsapp_automations: nextSettings.whatsappAutomations || DEFAULT_WHATSAPP_AUTOMATIONS,
    manual_transactions: Array.isArray(nextSettings.manualTransactions) ? nextSettings.manualTransactions : [],
    updated_at: nowIso
  };

  if (mode === 'test') {
    testStore.tenantSettings.set(tenantId, payload);
    invalidateSettingsCache(tenantId);
    return mapSettingsRow(payload);
  }

  const data = await sb(
    supabase.from('tenant_settings').upsert(payload).select('*').single(),
    'saveTenantSettingsInternal'
  );
  invalidateSettingsCache(tenantId);
  return mapSettingsRow(data);
}

// =========================================================================
// RUNTIME STATE (tenant_runtime_state & platform_runtime_state)
// =========================================================================
async function getRuntimeState(tenantId, stateKey, defaultState = {}) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const key = `${tenantId}:${stateKey}`;
    const row = testStore.runtimeState.get(key);
    if (!row) return { exists: false, version: 0, state: { ...defaultState } };
    return { exists: true, version: row.version, state: { ...defaultState, ...row.state } };
  }
  const { data, error } = await supabase
    .from('tenant_runtime_state')
    .select('state, version')
    .eq('tenant_id', tenantId)
    .eq('state_key', stateKey)
    .maybeSingle();
  if (error || !data) {
    return { exists: false, version: 0, state: { ...defaultState } };
  }
  return {
    exists: true,
    version: Number(data.version || 0),
    state: { ...defaultState, ...(data.state || {}) }
  };
}

async function saveRuntimeState(tenantId, stateKey, nextState, expectedVersion = null) {
  const mode = ensureDatabaseAvailable();
  const nowIso = new Date().toISOString();
  if (mode === 'test') {
    const key = `${tenantId}:${stateKey}`;
    const cur = testStore.runtimeState.get(key);
    if (expectedVersion !== null && cur && cur.version !== expectedVersion) {
      return { saved: false, conflict: true };
    }
    const nextVersion = (cur ? cur.version : 0) + 1;
    testStore.runtimeState.set(key, { version: nextVersion, state: { ...nextState }, updated_at: nowIso });
    return { saved: true, version: nextVersion, state: nextState };
  }

  if (expectedVersion === null || expectedVersion === 0) {
    const { data: existing } = await supabase
      .from('tenant_runtime_state')
      .select('version')
      .eq('tenant_id', tenantId)
      .eq('state_key', stateKey)
      .maybeSingle();

    if (!existing) {
      const { error: insErr } = await supabase.from('tenant_runtime_state').insert({
        tenant_id: tenantId,
        state_key: stateKey,
        state: nextState,
        version: 1,
        updated_at: nowIso
      });
      if (insErr) return { saved: false, conflict: true };
      return { saved: true, version: 1, state: nextState };
    }
    expectedVersion = Number(existing.version || 0);
  }

  const nextVersion = expectedVersion + 1;
  const { data: updated, error: updErr } = await supabase
    .from('tenant_runtime_state')
    .update({ state: nextState, version: nextVersion, updated_at: nowIso })
    .eq('tenant_id', tenantId)
    .eq('state_key', stateKey)
    .eq('version', expectedVersion)
    .select('version');

  if (updErr || !Array.isArray(updated) || updated.length === 0) {
    return { saved: false, conflict: true };
  }
  return { saved: true, version: nextVersion, state: nextState };
}

async function getPlatformRuntimeState(stateKey, defaultState = {}) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const row = testStore.platformRuntimeState.get(stateKey);
    if (!row) return { exists: false, version: 0, state: { ...defaultState } };
    return { exists: true, version: row.version, state: { ...defaultState, ...row.state } };
  }
  const { data, error } = await supabase
    .from('platform_runtime_state')
    .select('state, version')
    .eq('state_key', stateKey)
    .maybeSingle();
  if (error || !data) {
    return { exists: false, version: 0, state: { ...defaultState } };
  }
  return {
    exists: true,
    version: Number(data.version || 0),
    state: { ...defaultState, ...(data.state || {}) }
  };
}

async function savePlatformRuntimeState(stateKey, nextState, expectedVersion = null) {
  const mode = ensureDatabaseAvailable();
  const nowIso = new Date().toISOString();
  if (mode === 'test') {
    const cur = testStore.platformRuntimeState.get(stateKey);
    if (expectedVersion !== null && cur && cur.version !== expectedVersion) {
      return { saved: false, conflict: true };
    }
    const nextVersion = (cur ? cur.version : 0) + 1;
    testStore.platformRuntimeState.set(stateKey, { version: nextVersion, state: { ...nextState }, updated_at: nowIso });
    return { saved: true, version: nextVersion, state: nextState };
  }

  if (expectedVersion === null || expectedVersion === 0) {
    const { data: existing } = await supabase
      .from('platform_runtime_state')
      .select('version')
      .eq('state_key', stateKey)
      .maybeSingle();

    if (!existing) {
      const { error: insErr } = await supabase.from('platform_runtime_state').insert({
        state_key: stateKey,
        state: nextState,
        version: 1,
        updated_at: nowIso
      });
      if (insErr) return { saved: false, conflict: true };
      return { saved: true, version: 1, state: nextState };
    }
    expectedVersion = Number(existing.version || 0);
  }

  const nextVersion = expectedVersion + 1;
  const { data: updated, error: updErr } = await supabase
    .from('platform_runtime_state')
    .update({ state: nextState, version: nextVersion, updated_at: nowIso })
    .eq('state_key', stateKey)
    .eq('version', expectedVersion)
    .select('version');

  if (updErr || !Array.isArray(updated) || updated.length === 0) {
    return { saved: false, conflict: true };
  }
  return { saved: true, version: nextVersion, state: nextState };
}

// =========================================================================
// CATEGORIES
// =========================================================================
async function getTenantCategories(tenantId, { bypassCache = false } = {}) {
  const mode = ensureDatabaseAvailable();
  if (!bypassCache) {
    const cached = categoriesCache.get(tenantId);
    if (cached) return cached;
  }

  let list = [];
  if (mode === 'test') {
    list = (testStore.categories.get(tenantId) || []).map(mapCategoryRow);
  } else {
    const data = await sb(
      supabase
        .from('categories')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('display_order', { ascending: true }),
      'getTenantCategories'
    );
    list = (data || []).map(mapCategoryRow);
  }

  list.sort((a, b) => (a.order || 0) - (b.order || 0));
  categoriesCache.set(tenantId, list, CATALOG_CACHE_TTL_MS);
  return list;
}

async function saveTenantCategories(tenantId, categoriesList) {
  const mode = ensureDatabaseAvailable();
  const normalized = (categoriesList || [])
    .slice()
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
    .map((c, idx) => ({
      tenant_id: tenantId,
      id: String(c.id || `cat-${Date.now()}-${idx}`),
      name: String(c.name || 'Categoria').trim(),
      display_order: idx + 1,
      active: c.active !== false
    }));

  if (mode === 'test') {
    testStore.categories.set(tenantId, normalized);
    invalidateCategoriesCache(tenantId);
    return normalized.map(mapCategoryRow);
  }

  if (normalized.length > 0) {
    await sb(
      supabase.from('categories').upsert(normalized, { onConflict: 'tenant_id,id' }),
      'saveTenantCategories'
    );
  }
  invalidateCategoriesCache(tenantId);
  return normalized.map(mapCategoryRow);
}

async function ensureCategoryExists(tenantId, categoryName) {
  const name = String(categoryName || '').trim();
  if (!name) return;
  const list = await getTenantCategories(tenantId);
  const norm = name.toLowerCase();
  if (list.some((c) => c.name.toLowerCase() === norm)) return;
  const maxOrder = list.reduce((max, c) => Math.max(max, Number(c.order) || 0), 0);
  const next = [
    ...list,
    {
      id: `cat-${Date.now()}`,
      name,
      order: maxOrder + 1,
      active: true
    }
  ];
  await saveTenantCategories(tenantId, next);
}

async function deleteTenantCategory(tenantId, categoryId) {
  const mode = ensureDatabaseAvailable();
  const current = await getTenantCategories(tenantId, { bypassCache: true });
  const filtered = current.filter((c) => c.id !== categoryId);

  if (mode === 'test') {
    testStore.categories.set(
      tenantId,
      filtered.map((c, idx) => ({
        tenant_id: tenantId,
        id: c.id,
        name: c.name,
        display_order: idx + 1,
        active: c.active !== false
      }))
    );
    invalidateCategoriesCache(tenantId);
    return true;
  }

  await sb(
    supabase.from('categories').delete().eq('tenant_id', tenantId).eq('id', categoryId),
    'deleteTenantCategory'
  );
  await saveTenantCategories(tenantId, filtered);
  return true;
}

// =========================================================================
// STAFF
// =========================================================================
async function getTenantStaff(tenantId, { bypassCache = false } = {}) {
  const mode = ensureDatabaseAvailable();
  if (!bypassCache) {
    const cached = staffCache.get(tenantId);
    if (cached) return cached;
  }

  let list = [];
  if (mode === 'test') {
    list = (testStore.staff.get(tenantId) || []).map(mapStaffRow);
  } else {
    const data = await sb(
      supabase
        .from('staff')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: true }),
      'getTenantStaff'
    );
    list = (data || []).map(mapStaffRow);
  }

  staffCache.set(tenantId, list, CATALOG_CACHE_TTL_MS);
  return list;
}

async function saveTenantStaffMember(tenantId, staffObj) {
  const mode = ensureDatabaseAvailable();
  const row = {
    tenant_id: tenantId,
    id: staffObj.id,
    name: staffObj.name,
    role: staffObj.role,
    phone: staffObj.phone || '',
    color: staffObj.color || '#1B3629',
    custom_hours_enabled: Boolean(staffObj.customHoursEnabled),
    working_hours: staffObj.workingHours || null,
    active: staffObj.active !== false,
    created_at: staffObj.createdAt || new Date().toISOString()
  };

  if (mode === 'test') {
    const list = testStore.staff.get(tenantId) || [];
    const idx = list.findIndex((s) => s.id === row.id);
    if (idx >= 0) list[idx] = row;
    else list.push(row);
    testStore.staff.set(tenantId, list);
    invalidateStaffCache(tenantId);
    return mapStaffRow(row);
  }

  const data = await sb(
    supabase.from('staff').upsert(row, { onConflict: 'tenant_id,id' }).select('*').single(),
    'saveTenantStaffMember'
  );
  invalidateStaffCache(tenantId);
  return mapStaffRow(data);
}

async function deleteTenantStaffMember(tenantId, staffId) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const list = (testStore.staff.get(tenantId) || []).filter((s) => s.id !== staffId);
    testStore.staff.set(tenantId, list);
    invalidateStaffCache(tenantId);
    return true;
  }

  await sb(
    supabase.from('staff').delete().eq('tenant_id', tenantId).eq('id', staffId),
    'deleteTenantStaffMember'
  );
  invalidateStaffCache(tenantId);
  return true;
}

// =========================================================================
// SERVICES
// =========================================================================
async function getTenantServices(tenantId, { bypassCache = false } = {}) {
  const mode = ensureDatabaseAvailable();
  if (!bypassCache) {
    const cached = servicesCache.get(tenantId);
    if (cached) return cached;
  }

  let list = [];
  if (mode === 'test') {
    list = (testStore.services.get(tenantId) || []).map(mapServiceRow);
  } else {
    const data = await sb(
      supabase
        .from('services')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: true }),
      'getTenantServices'
    );
    list = (data || []).map(mapServiceRow);
  }

  servicesCache.set(tenantId, list, CATALOG_CACHE_TTL_MS);
  return list;
}

async function getTenantServiceById(tenantId, serviceId) {
  if (!serviceId) return null;
  const list = await getTenantServices(tenantId);
  return list.find((s) => s.id === serviceId) || null;
}

async function getServiceInfo(tenantId, serviceId) {
  if (!serviceId) return { found: false, duration: null, price: 0, eligibleStaffIds: [], active: false };
  const svc = await getTenantServiceById(tenantId, serviceId);
  if (!svc) return { found: false, duration: null, price: 0, eligibleStaffIds: [], active: false };
  return {
    found: true,
    ...svc,
    eligibleStaffIds: Array.isArray(svc.assignedStaffIds) ? svc.assignedStaffIds : []
  };
}

async function upsertTenantService(tenantId, serviceObj) {
  const mode = ensureDatabaseAvailable();
  const row = {
    tenant_id: tenantId,
    id: serviceObj.id,
    name: serviceObj.name,
    category: serviceObj.category,
    price: Number(serviceObj.price || 0),
    duration: Number(serviceObj.duration || 60),
    description: serviceObj.description || '',
    image: serviceObj.image || '',
    popular: Boolean(serviceObj.popular),
    is_addon: Boolean(serviceObj.isAddon),
    is_package: Boolean(serviceObj.isPackage),
    sessions_count: Number(serviceObj.sessionsCount || 1),
    included_service_ids: Array.isArray(serviceObj.includedServiceIds) ? serviceObj.includedServiceIds : [],
    payment_rule: serviceObj.paymentRule || 'inherit',
    custom_deposit_type: serviceObj.customDepositType || '',
    custom_deposit_amount: Number(serviceObj.customDepositAmount || 0),
    maintenance_interval_days: Number(serviceObj.maintenanceIntervalDays || 0),
    assigned_staff_ids: Array.isArray(serviceObj.assignedStaffIds) ? serviceObj.assignedStaffIds : [],
    date_range_enabled: Boolean(serviceObj.dateRangeEnabled),
    start_date: serviceObj.startDate ? String(serviceObj.startDate).trim() || null : null,
    end_date: serviceObj.endDate ? String(serviceObj.endDate).trim() || null : null,
    advance_enabled: Boolean(serviceObj.advanceEnabled),
    advance_days: Number(serviceObj.advanceDays || 0),
    special_days_enabled: Boolean(serviceObj.specialDaysEnabled),
    special_days_mode: serviceObj.specialDaysMode || 'all',
    special_days_list: Array.isArray(serviceObj.specialDaysList) ? serviceObj.specialDaysList : [0, 1, 2, 3, 4, 5, 6],
    special_days_start: serviceObj.specialDaysStart || '08:30',
    special_days_end: serviceObj.specialDaysEnd || '19:00',
    active: serviceObj.active !== false,
    created_at: serviceObj.createdAt || new Date().toISOString()
  };

  if (mode === 'test') {
    const list = testStore.services.get(tenantId) || [];
    const idx = list.findIndex((s) => s.id === row.id);
    if (idx >= 0) list[idx] = row;
    else list.push(row);
    testStore.services.set(tenantId, list);
    invalidateServicesCache(tenantId, row.id);
    return mapServiceRow(row);
  }

  const data = await sb(
    supabase.from('services').upsert(row, { onConflict: 'tenant_id,id' }).select('*').single(),
    'upsertTenantService'
  );
  invalidateServicesCache(tenantId, row.id);
  return mapServiceRow(data);
}

async function deleteTenantService(tenantId, serviceId) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const apts = testStore.appointments.get(tenantId) || [];
    apts.forEach((a) => {
      if (a.service_id === serviceId) a.service_id = null;
    });
    const list = (testStore.services.get(tenantId) || []).filter((s) => s.id !== serviceId);
    testStore.services.set(tenantId, list);
    invalidateServicesCache(tenantId, serviceId);
    return true;
  }

  await sb(
    supabase
      .from('appointments')
      .update({ service_id: null })
      .eq('tenant_id', tenantId)
      .eq('service_id', serviceId),
    'deleteTenantService:unlinkAppointments'
  );
  await sb(
    supabase.from('services').delete().eq('tenant_id', tenantId).eq('id', serviceId),
    'deleteTenantService'
  );
  invalidateServicesCache(tenantId, serviceId);
  return true;
}

// =========================================================================
// BLOCKS
// =========================================================================
function parseBlockRecord(rawBlock, staffList = []) {
  if (!rawBlock) return null;
  const rawReason = String(rawBlock.reason || '');
  const staffMatch = rawReason.match(/\[STAFF:([^\]]+)\]/);
  const extractedStaffId = rawBlock.staff_id || rawBlock.staffId || (staffMatch ? staffMatch[1].trim() : '');
  const normalizedStaffId = extractedStaffId && extractedStaffId !== 'all' ? extractedStaffId : null;
  const cleanReason = rawReason.replace(/\s*\[STAFF:[^\]]+\]\s*/g, ' ').trim();
  const startTime = rawBlock.startTime || rawBlock.start_time || '00:00';
  const endTime = rawBlock.endTime || rawBlock.end_time || '23:59';
  const fullDay = Boolean(rawBlock.fullDay || (startTime === '00:00' && (endTime === '23:59' || endTime === '23:50')));
  const staffObj = normalizedStaffId ? (staffList || []).find((s) => s.id === normalizedStaffId) : null;
  return {
    id: rawBlock.id,
    date: rawBlock.date,
    startTime,
    endTime,
    fullDay,
    staffId: normalizedStaffId,
    staffName: staffObj ? staffObj.name : (rawBlock.staffName || null),
    reason: cleanReason || 'Bloqueio de Agenda'
  };
}

function encodeBlockReasonForStorage(reason, staffId) {
  const base = String(reason || 'Bloqueio de Agenda').replace(/\s*\[STAFF:[^\]]+\]\s*/g, ' ').trim();
  const normStaff = staffId && staffId !== 'all' ? String(staffId).trim() : '';
  if (!normStaff) return base;
  if (base.startsWith('[EXTRA]')) {
    return `[EXTRA][STAFF:${normStaff}] ${base.replace(/^\[EXTRA\]\s*/, '')}`.trim();
  }
  if (base.startsWith('[SLOT_OFF]')) {
    return `[SLOT_OFF][STAFF:${normStaff}] ${base.replace(/^\[SLOT_OFF\]\s*/, '')}`.trim();
  }
  return `[STAFF:${normStaff}] ${base}`.trim();
}

async function getTenantBlocks(tenantId, { date = null } = {}) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    let list = testStore.blocks.get(tenantId) || [];
    if (date) list = list.filter((b) => b.date === date);
    return list.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }

  let q = supabase.from('blocks').select('*').eq('tenant_id', tenantId);
  if (date) q = q.eq('date', date);
  else q = q.order('date', { ascending: true });

  const data = await sb(q, 'getTenantBlocks');
  return data || [];
}

async function insertTenantBlocks(tenantId, blockRows) {
  const mode = ensureDatabaseAvailable();
  const rows = blockRows.map((b) => ({
    tenant_id: tenantId,
    id: b.id,
    date: b.date,
    start_time: b.startTime,
    end_time: b.endTime,
    reason: b.reason,
    staff_id: b.staffId || null,
    created_at: new Date().toISOString()
  }));

  if (mode === 'test') {
    const list = testStore.blocks.get(tenantId) || [];
    list.push(...rows);
    testStore.blocks.set(tenantId, list);
    return rows;
  }

  const data = await sb(supabase.from('blocks').insert(rows).select('*'), 'insertTenantBlocks');
  return data || rows;
}

async function deleteTenantBlock(tenantId, blockId) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const list = (testStore.blocks.get(tenantId) || []).filter((b) => b.id !== blockId);
    testStore.blocks.set(tenantId, list);
    return true;
  }
  await sb(
    supabase.from('blocks').delete().eq('tenant_id', tenantId).eq('id', blockId),
    'deleteTenantBlock'
  );
  return true;
}

// =========================================================================
// APPOINTMENTS
// =========================================================================
async function getTenantAppointments(tenantId, { date = null, activeOnly = false, stripQr = false } = {}) {
  const mode = ensureDatabaseAvailable();
  let rows = [];
  if (mode === 'test') {
    rows = (testStore.appointments.get(tenantId) || []).filter((a) => {
      if (date && a.date !== date) return false;
      if (activeOnly && (a.status === 'cancelled' || a.status === 'rejected')) return false;
      return true;
    });
    rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  } else {
    let q = supabase.from('appointments').select('*').eq('tenant_id', tenantId);
    if (date) q = q.eq('date', date);
    if (activeOnly) q = q.neq('status', 'cancelled').neq('status', 'rejected');
    if (!date) q = q.order('date', { ascending: false });
    rows = (await sb(q, 'getTenantAppointments')) || [];
  }

  return rows.map((row) => {
    const apt = mapSupabaseAppointment(row);
    if (stripQr && apt.pixPaymentData) {
      apt.pixPaymentData = stripQrBase64FromPaymentData(apt.pixPaymentData);
    }
    return apt;
  });
}

async function getTenantAppointmentById(tenantId, appointmentId) {
  const mode = ensureDatabaseAvailable();
  if (!appointmentId) return null;
  if (mode === 'test') {
    const found = (testStore.appointments.get(tenantId) || []).find((a) => a.id === appointmentId);
    return mapSupabaseAppointment(found || null);
  }
  const { data, error } = await supabase
    .from('appointments')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', appointmentId)
    .maybeSingle();
  if (error) throw error;
  return mapSupabaseAppointment(data);
}

async function insertTenantAppointment(tenantId, aptObj) {
  const mode = ensureDatabaseAvailable();
  const row = {
    tenant_id: tenantId,
    id: aptObj.id,
    client_name: aptObj.clientName,
    client_phone: aptObj.clientPhone,
    service_id: aptObj.serviceId || null,
    service_name: aptObj.serviceName,
    service_price: Number(aptObj.servicePrice || 0),
    staff_id: aptObj.staffId || null,
    staff_name: aptObj.staffName || '',
    addons: Array.isArray(aptObj.addons) ? aptObj.addons : [],
    total_price: Number(aptObj.totalPrice || 0),
    date: aptObj.date,
    time: aptObj.time,
    duration: Number(aptObj.duration || 60),
    status: aptObj.status || 'confirmed',
    pix_deposit_amount: Number(aptObj.pixDepositAmount || 0),
    pix_status: aptObj.pixStatus || 'waived',
    pix_payment_data: aptObj.pixPaymentData || {},
    chosen_payment_mode: aptObj.chosenPaymentMode || null,
    notes: aptObj.notes || '',
    has_previous_nails: aptObj.hasPreviousNails || 'Não',
    is_package_session: Boolean(aptObj.isPackageSession),
    package_name: aptObj.packageName || '',
    created_at: aptObj.createdAt || new Date().toISOString(),
    expires_at: aptObj.expiresAt || null
  };

  if (mode === 'test') {
    const list = testStore.appointments.get(tenantId) || [];
    if (list.some((a) => a.id === row.id)) {
      const err = new Error('duplicate key');
      err.code = '23505';
      throw err;
    }
    list.push(row);
    testStore.appointments.set(tenantId, list);
    return mapSupabaseAppointment(row);
  }

  const data = await sb(
    supabase.from('appointments').insert(row).select('*').single(),
    'insertTenantAppointment'
  );
  return mapSupabaseAppointment(data);
}

async function updateTenantAppointment(tenantId, appointmentId, patch) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const list = testStore.appointments.get(tenantId) || [];
    const idx = list.findIndex((a) => a.id === appointmentId);
    if (idx < 0) return null;
    list[idx] = { ...list[idx], ...patch };
    return mapSupabaseAppointment(list[idx]);
  }
  const data = await sb(
    supabase
      .from('appointments')
      .update(patch)
      .eq('tenant_id', tenantId)
      .eq('id', appointmentId)
      .select('*')
      .maybeSingle(),
    'updateTenantAppointment'
  );
  return mapSupabaseAppointment(data);
}

async function atomicMarkAppointmentPaid(tenantId, appointmentId, nextStatus, paidAtIso, nextPaymentData) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const list = testStore.appointments.get(tenantId) || [];
    const idx = list.findIndex((a) => a.id === appointmentId && a.status === 'pending_pix');
    if (idx < 0) return null;
    list[idx] = {
      ...list[idx],
      status: nextStatus,
      pix_status: 'paid',
      paid_at: paidAtIso,
      pix_payment_data: nextPaymentData
    };
    return mapSupabaseAppointment(list[idx]);
  }

  const { data, error } = await supabase
    .from('appointments')
    .update({
      status: nextStatus,
      pix_status: 'paid',
      paid_at: paidAtIso,
      pix_payment_data: nextPaymentData
    })
    .eq('tenant_id', tenantId)
    .eq('id', appointmentId)
    .eq('status', 'pending_pix')
    .select('*');

  if (error || !Array.isArray(data) || data.length === 0) return null;
  return mapSupabaseAppointment(data[0]);
}

async function deleteTenantAppointment(tenantId, appointmentId) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const list = (testStore.appointments.get(tenantId) || []).filter((a) => a.id !== appointmentId);
    testStore.appointments.set(tenantId, list);
    return true;
  }
  await sb(
    supabase.from('appointments').delete().eq('tenant_id', tenantId).eq('id', appointmentId),
    'deleteTenantAppointment'
  );
  return true;
}

// =========================================================================
// CLIENT PACKAGES
// =========================================================================
async function getTenantClientPackages(tenantId) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    return (testStore.clientPackages.get(tenantId) || [])
      .slice()
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .map(mapClientPackageRow);
  }
  const data = await sb(
    supabase
      .from('client_packages')
      .select('*')
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false }),
    'getTenantClientPackages'
  );
  return (data || []).map(mapClientPackageRow);
}

async function insertTenantClientPackage(tenantId, pkg) {
  const mode = ensureDatabaseAvailable();
  const row = {
    tenant_id: tenantId,
    id: pkg.id,
    client_name: pkg.clientName,
    client_phone: pkg.clientPhone,
    client_phone_formatted: pkg.clientPhoneFormatted || pkg.clientPhone,
    service_id: pkg.serviceId ? String(pkg.serviceId).trim() || null : null,
    package_name: pkg.packageName || 'Pacote Promocional',
    total_sessions: Number(pkg.totalSessions || 4),
    used_sessions: Number(pkg.usedSessions || 0),
    remaining_sessions: Number(pkg.remainingSessions ?? pkg.totalSessions ?? 4),
    status: pkg.status || 'active',
    created_at_text: pkg.createdAt || '',
    expires_at_text: pkg.expiresAt || '',
    notes: pkg.notes || '',
    history: Array.isArray(pkg.history) ? pkg.history : [],
    created_at: new Date().toISOString()
  };

  if (mode === 'test') {
    const list = testStore.clientPackages.get(tenantId) || [];
    list.unshift(row);
    testStore.clientPackages.set(tenantId, list);
    return mapClientPackageRow(row);
  }

  const data = await sb(
    supabase.from('client_packages').insert(row).select('*').single(),
    'insertTenantClientPackage'
  );
  return mapClientPackageRow(data);
}

async function updateTenantClientPackage(tenantId, pkgId, patch) {
  const mode = ensureDatabaseAvailable();
  const supaPatch = {};
  if (patch.clientName !== undefined) supaPatch.client_name = patch.clientName;
  if (patch.clientPhone !== undefined) supaPatch.client_phone = patch.clientPhone;
  if (patch.clientPhoneFormatted !== undefined) supaPatch.client_phone_formatted = patch.clientPhoneFormatted;
  if (patch.serviceId !== undefined) supaPatch.service_id = patch.serviceId ? String(patch.serviceId).trim() || null : null;
  if (patch.packageName !== undefined) supaPatch.package_name = patch.packageName;
  if (patch.totalSessions !== undefined) supaPatch.total_sessions = Number(patch.totalSessions);
  if (patch.usedSessions !== undefined) supaPatch.used_sessions = Number(patch.usedSessions);
  if (patch.remainingSessions !== undefined) supaPatch.remaining_sessions = Number(patch.remainingSessions);
  if (patch.status !== undefined) supaPatch.status = patch.status;
  if (patch.expiresAt !== undefined) supaPatch.expires_at_text = patch.expiresAt;
  if (patch.notes !== undefined) supaPatch.notes = patch.notes;
  if (patch.history !== undefined) supaPatch.history = patch.history;

  if (mode === 'test') {
    const list = testStore.clientPackages.get(tenantId) || [];
    const idx = list.findIndex((p) => p.id === pkgId);
    if (idx < 0) return null;
    list[idx] = { ...list[idx], ...supaPatch };
    return mapClientPackageRow(list[idx]);
  }

  const data = await sb(
    supabase
      .from('client_packages')
      .update(supaPatch)
      .eq('tenant_id', tenantId)
      .eq('id', pkgId)
      .select('*')
      .maybeSingle(),
    'updateTenantClientPackage'
  );
  return mapClientPackageRow(data);
}

async function deleteTenantClientPackage(tenantId, pkgId) {
  const mode = ensureDatabaseAvailable();
  if (mode === 'test') {
    const list = (testStore.clientPackages.get(tenantId) || []).filter((p) => p.id !== pkgId);
    testStore.clientPackages.set(tenantId, list);
    return true;
  }
  await sb(
    supabase.from('client_packages').delete().eq('tenant_id', tenantId).eq('id', pkgId),
    'deleteTenantClientPackage'
  );
  return true;
}

// =========================================================================
// PAYMENT RULES ENGINE
// =========================================================================
function getAllowedPaymentModesServer(svcInfo, settings) {
  const st = settings || {};
  const rule = (svcInfo && svcInfo.paymentRule) || 'inherit';
  if (rule === 'all') return ['salon', 'deposit', 'full'];
  if (rule === 'deposit_or_full') return ['deposit', 'full'];
  if (rule === 'deposit_only') return ['deposit'];
  if (rule === 'full_only') return ['full'];
  if (rule === 'salon_only') return ['salon'];

  const modes = [];
  if (st.allowPayAtSalon !== false) modes.push('salon');
  if (st.allowDeposit !== false && st.pixRequired !== false) modes.push('deposit');
  if (st.allowFullPay !== false && st.pixRequired !== false) modes.push('full');
  return modes.length > 0 ? modes : ['salon'];
}

function getCombinedAllowedPaymentModesServer(svcInfos, settings) {
  const list = (svcInfos || []).filter(Boolean);
  if (list.length === 0) return getAllowedPaymentModesServer(null, settings);
  let modes = getAllowedPaymentModesServer(list[0], settings);
  for (let i = 1; i < list.length; i++) {
    const nextModes = getAllowedPaymentModesServer(list[i], settings);
    const inter = modes.filter((m) => nextModes.includes(m));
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

function calculateServerDeposit(totalPrice, svcInfo, settings) {
  const st = settings || {};
  let pixType = st.pixType === 'fixed' ? 'fixed' : 'percentage';
  let rawAmount = Number(st.pixAmount || 30);
  if (svcInfo && Number(svcInfo.customDepositAmount || 0) > 0) {
    pixType = svcInfo.customDepositType === 'fixed' ? 'fixed' : 'percentage';
    rawAmount = Number(svcInfo.customDepositAmount);
  }
  if (pixType === 'fixed') {
    return Math.round(Math.min(rawAmount, totalPrice) * 100) / 100;
  }
  const pct = rawAmount > 0 && rawAmount <= 100 ? rawAmount : 30;
  return Math.round(totalPrice * (pct / 100) * 100) / 100;
}

module.exports = {
  mapTenantRow,
  mapSettingsRow,
  sanitizePublicSettings,
  mapServiceRow,
  mapStaffRow,
  mapCategoryRow,
  mapSupabaseAppointment,
  sanitizeAppointmentForPublicClient,
  mapClientPackageRow,
  listTenants,
  getTenantById,
  getTenantBySlug,
  getTenantByDomain,
  createTenantWithDefaults,
  updateTenantById,
  deleteTenantById,
  getTenantSettingsInternal,
  saveTenantSettingsInternal,
  getRuntimeState,
  saveRuntimeState,
  getPlatformRuntimeState,
  savePlatformRuntimeState,
  getTenantCategories,
  saveTenantCategories,
  ensureCategoryExists,
  deleteTenantCategory,
  getTenantStaff,
  saveTenantStaffMember,
  deleteTenantStaffMember,
  getTenantServices,
  getTenantServiceById,
  getServiceInfo,
  upsertTenantService,
  deleteTenantService,
  parseBlockRecord,
  encodeBlockReasonForStorage,
  getTenantBlocks,
  insertTenantBlocks,
  deleteTenantBlock,
  getTenantAppointments,
  getTenantAppointmentById,
  insertTenantAppointment,
  updateTenantAppointment,
  atomicMarkAppointmentPaid,
  deleteTenantAppointment,
  getTenantClientPackages,
  insertTenantClientPackage,
  updateTenantClientPackage,
  deleteTenantClientPackage,
  getAllowedPaymentModesServer,
  getCombinedAllowedPaymentModesServer,
  calculateServerDeposit
};

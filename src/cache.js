class TenantLRU {
  constructor(maxEntries = 300, defaultTtlMs = 60 * 1000) {
    this.maxEntries = Math.max(10, Number(maxEntries) || 300);
    this.defaultTtlMs = Math.max(1000, Number(defaultTtlMs) || 60000);
    this.map = new Map();
  }

  get(key) {
    if (!key) return undefined;
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    if (!key) return;
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, {
      value,
      expiresAt: Date.now() + Math.max(500, Number(ttlMs) || this.defaultTtlMs)
    });
  }

  delete(key) {
    if (!key) return;
    this.map.delete(key);
  }

  deleteByPrefix(prefix) {
    if (!prefix) return;
    for (const k of this.map.keys()) {
      if (String(k).startsWith(prefix)) {
        this.map.delete(k);
      }
    }
  }

  clear() {
    this.map.clear();
  }
}

const READ_CACHE_TTL_MS = 60 * 1000;
const CATALOG_CACHE_TTL_MS = 120 * 1000;
const IMAGE_CACHE_TTL_MS = 10 * 60 * 1000;

const tenantBySlugCache = new TenantLRU(500, 60 * 1000);
const tenantByDomainCache = new TenantLRU(500, 60 * 1000);
const settingsCache = new TenantLRU(500, READ_CACHE_TTL_MS);
const servicesCache = new TenantLRU(500, CATALOG_CACHE_TTL_MS);
const categoriesCache = new TenantLRU(500, CATALOG_CACHE_TTL_MS);
const staffCache = new TenantLRU(500, CATALOG_CACHE_TTL_MS);
const securityAuthCache = new TenantLRU(500, 15 * 1000);
const serviceImagesCache = new TenantLRU(1000, IMAGE_CACHE_TTL_MS);
const recentlySentAutomationsCache = new TenantLRU(2000, 24 * 60 * 60 * 1000);

function invalidateTenantCache(tenant) {
  if (!tenant) {
    tenantBySlugCache.clear();
    tenantByDomainCache.clear();
    return;
  }
  if (tenant.slug) tenantBySlugCache.delete(String(tenant.slug).toLowerCase());
  if (tenant.customDomain) tenantByDomainCache.delete(String(tenant.customDomain).toLowerCase());
  if (tenant.custom_domain) tenantByDomainCache.delete(String(tenant.custom_domain).toLowerCase());
}

function invalidateSettingsCache(tenantId) {
  if (!tenantId) {
    settingsCache.clear();
    return;
  }
  settingsCache.delete(tenantId);
}

function invalidateCategoriesCache(tenantId) {
  if (!tenantId) {
    categoriesCache.clear();
    return;
  }
  categoriesCache.delete(tenantId);
}

function invalidateStaffCache(tenantId) {
  if (!tenantId) {
    staffCache.clear();
    return;
  }
  staffCache.delete(tenantId);
}

function invalidateServicesCache(tenantId, serviceId = null) {
  if (!tenantId) {
    servicesCache.clear();
    categoriesCache.clear();
    serviceImagesCache.clear();
    return;
  }
  servicesCache.delete(tenantId);
  categoriesCache.delete(tenantId);
  if (serviceId) {
    serviceImagesCache.delete(`${tenantId}:${serviceId}`);
  } else {
    serviceImagesCache.deleteByPrefix(`${tenantId}:`);
  }
}

function invalidateSecurityAuthCache(tenantId) {
  if (!tenantId) {
    securityAuthCache.clear();
    return;
  }
  securityAuthCache.delete(tenantId);
}

function invalidateAllForTenant(tenant) {
  if (!tenant) return;
  const tenantId = typeof tenant === 'string' ? tenant : tenant.id;
  if (typeof tenant === 'object') invalidateTenantCache(tenant);
  invalidateSettingsCache(tenantId);
  invalidateCategoriesCache(tenantId);
  invalidateStaffCache(tenantId);
  invalidateServicesCache(tenantId);
  invalidateSecurityAuthCache(tenantId);
}

function setReadCacheHeaders(res, isPrivateOrAdmin, publicMaxAge = 60, sMaxAge = 120) {
  if (isPrivateOrAdmin) {
    res.setHeader('Cache-Control', 'private, no-store');
  } else {
    res.setHeader(
      'Cache-Control',
      `public, max-age=${publicMaxAge}, s-maxage=${sMaxAge}, stale-while-revalidate=${sMaxAge * 2}`
    );
  }
}

module.exports = {
  TenantLRU,
  READ_CACHE_TTL_MS,
  CATALOG_CACHE_TTL_MS,
  IMAGE_CACHE_TTL_MS,
  tenantBySlugCache,
  tenantByDomainCache,
  settingsCache,
  servicesCache,
  categoriesCache,
  staffCache,
  securityAuthCache,
  serviceImagesCache,
  recentlySentAutomationsCache,
  invalidateTenantCache,
  invalidateSettingsCache,
  invalidateCategoriesCache,
  invalidateStaffCache,
  invalidateServicesCache,
  invalidateSecurityAuthCache,
  invalidateAllForTenant,
  setReadCacheHeaders
};

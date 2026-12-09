const crypto = require('crypto');
const { supabase, isTestMode } = require('./supabase');

const BUCKET_NAME = 'service-images';
const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2MB
const ALLOWED_MIME_EXT = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png'
};

function isDataImageUrl(str) {
  return typeof str === 'string' && str.startsWith('data:image/');
}

function extractStoragePathFromPublicUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const marker = `/storage/v1/object/public/${BUCKET_NAME}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const rawPath = url.slice(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(rawPath);
  } catch (_) {
    return rawPath;
  }
}

async function deleteServiceImageByUrl(tenantId, imageUrl) {
  if (!tenantId || !imageUrl || !supabase) return false;
  const objectPath = extractStoragePathFromPublicUrl(imageUrl);
  if (!objectPath || !objectPath.startsWith(`${tenantId}/`)) {
    return false;
  }
  try {
    const { error } = await supabase.storage.from(BUCKET_NAME).remove([objectPath]);
    if (error) {
      console.warn(`[Storage] Erro ao remover imagem antiga (${objectPath}):`, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[Storage] Falha ao remover imagem:', err.message);
    return false;
  }
}

async function uploadServiceImage(tenantId, serviceId, dataUrl, previousImageUrl = '') {
  if (!tenantId || !serviceId) {
    throw new Error('tenantId e serviceId são obrigatórios para upload de imagem.');
  }
  if (!isDataImageUrl(dataUrl)) {
    return dataUrl;
  }

  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) {
    const err = new Error('Formato de imagem inválido (esperado data URL base64).');
    err.status = 400;
    throw err;
  }

  const mime = match[1].toLowerCase();
  const ext = ALLOWED_MIME_EXT[mime];
  if (!ext) {
    const err = new Error('Tipo de imagem não permitido. Use WebP, JPEG ou PNG.');
    err.status = 400;
    throw err;
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error('A imagem deve ter no máximo 2MB.');
    err.status = 400;
    throw err;
  }

  const hash = crypto.createHash('md5').update(buffer).digest('hex').slice(0, 10);
  const safeSvcId = String(serviceId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const objectPath = `${tenantId}/${safeSvcId}-${hash}.${ext}`;

  if (!supabase && isTestMode) {
    return `/mock-storage/${objectPath}`;
  }

  if (!supabase) {
    const err = new Error('Supabase Storage não configurado.');
    err.status = 503;
    throw err;
  }

  const { error: uploadErr } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(objectPath, buffer, {
      contentType: mime === 'image/jpg' ? 'image/jpeg' : mime,
      cacheControl: '31536000',
      upsert: true
    });

  if (uploadErr) {
    const err = new Error(`Falha ao enviar imagem para o Storage: ${uploadErr.message}`);
    err.status = 500;
    throw err;
  }

  const { data: pubData } = supabase.storage.from(BUCKET_NAME).getPublicUrl(objectPath);
  const publicUrl = pubData?.publicUrl || '';

  if (previousImageUrl && previousImageUrl !== publicUrl) {
    const prevPath = extractStoragePathFromPublicUrl(previousImageUrl);
    if (prevPath && prevPath !== objectPath && prevPath.startsWith(`${tenantId}/`)) {
      deleteServiceImageByUrl(tenantId, previousImageUrl).catch(() => {});
    }
  }

  return publicUrl;
}

module.exports = {
  BUCKET_NAME,
  MAX_IMAGE_BYTES,
  isDataImageUrl,
  extractStoragePathFromPublicUrl,
  uploadServiceImage,
  deleteServiceImageByUrl
};

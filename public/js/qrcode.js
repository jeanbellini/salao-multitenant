/**
 * Real QR Code Generator for PIX codes
 * Generates genuine, camera-scannable QR Codes for banking apps
 */
(function(window) {
  function QRCode(text, options) {
    this.text = text;
    this.options = Object.assign({
      width: 220,
      height: 220
    }, options);
  }

  QRCode.getQrUrl = function(text, size = 220) {
    return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=8&data=${encodeURIComponent(text)}`;
  };

  QRCode.generateSVG = function(text, size = 200) {
    const url = QRCode.getQrUrl(text, size);
    return `<img src="${url}" alt="QR Code PIX Oficial" style="width:${size}px;height:${size}px;display:block;margin:0 auto;border-radius:8px;object-fit:contain;" />`;
  };

  window.AppQR = QRCode;
})(window);

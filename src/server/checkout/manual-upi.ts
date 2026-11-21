import "server-only";

const QR_IMAGE_URL = "/QR.jpg";

export function getManualUpiConfig() {
  return { enabled: true, qrImageUrl: QR_IMAGE_URL };
}

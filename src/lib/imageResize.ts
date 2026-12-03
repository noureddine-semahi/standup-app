// Downscales a photo/screenshot in the browser before upload: phone photos are
// often 5-10MB, which would blow past the server's request limit and cost
// more to read for no gain in legibility.

const MAX_EDGE = 1600;

export type ResizedImage = { base64: string; mimeType: "image/jpeg" };

export async function resizeImageForScan(file: File): Promise<ResizedImage> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    // White backdrop so transparent PNG screenshots don't turn black as JPEG.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { base64: dataUrl.slice(dataUrl.indexOf(",") + 1), mimeType: "image/jpeg" };
  } finally {
    bitmap.close();
  }
}

// Imágenes: se reducen en el navegador antes de enviarlas (máx. 1280 px, JPEG),
// para que quepan en el límite gratuito (cada imagen cuenta ~1,000–2,000 tokens).

export async function shrinkImage(file, maxSide = 1280) {
  if (!/^image\/(jpeg|png|webp|gif|bmp)$/i.test(file.type)) {
    throw new Error(`"${file.name}" no es una imagen JPG o PNG. Si es del iPhone (HEIC), tómele captura de pantalla y suba la captura.`);
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(`No se pudo abrir "${file.name}".`)); i.src = url; });
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d"); ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    let q = 0.86, data = c.toDataURL("image/jpeg", q);
    while (data.length > 1_200_000 && q > 0.5) { q -= 0.12; data = c.toDataURL("image/jpeg", q); }
    return { name: file.name, dataUrl: data, width: w, height: h };
  } finally { URL.revokeObjectURL(url); }
}

// Escolher e reduzir uma imagem no navegador antes de enviar (página do agendamento online).
// Corta no formato pedido (capa larga ou quadrado), reduz o tamanho e converte para WebP (ou JPEG
// nos navegadores sem WebP), para a página abrir rápido no celular. Devolve um "data:image/...;base64,...".
const fit = (w, h, max) => { const r = Math.min(1, max / Math.max(w, h)); return [Math.round(w * r), Math.round(h * r)]; };

async function load(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif|gif|avif)$/i.test(file.type || '') && !/\.(jpe?g|png|webp|heic|heif|gif|avif)$/i.test(file.name || '')) {
    throw new Error('Escolha uma imagem (JPG, PNG ou WebP).');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async'; img.src = url;
    await img.decode();
    return img;
  } catch { throw new Error('Não foi possível abrir esta imagem. Tente uma foto JPG ou PNG.'); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

// shape: 'banner' (3:1, até 1500 px) ou 'square' (1:1, até 480 px)
export async function shrinkImage(file, shape) {
  const img = await load(file);
  const ratio = shape === 'banner' ? 3 : 1;
  const sw = img.naturalWidth; const sh = img.naturalHeight;
  // corte central no formato pedido
  let cw = sw; let ch = Math.round(sw / ratio);
  if (ch > sh) { ch = sh; cw = Math.round(sh * ratio); }
  const cx = Math.round((sw - cw) / 2); const cy = Math.round((sh - ch) / 2);
  const [tw, th] = fit(cw, ch, shape === 'banner' ? 1500 : 480);
  const canvas = document.createElement('canvas'); canvas.width = tw; canvas.height = th;
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, cx, cy, cw, ch, 0, 0, tw, th);
  const limit = shape === 'banner' ? 850 * 1024 : 330 * 1024;
  for (const q of [0.85, 0.75, 0.62, 0.5]) {
    let out = canvas.toDataURL('image/webp', q);
    if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', q);
    if (out.length * 0.75 <= limit) return out;
  }
  throw new Error('A imagem ficou grande demais mesmo reduzida. Tente outra foto.');
}

// abre o seletor de arquivo e devolve a imagem reduzida (ou null se a pessoa cancelar)
export function pickImage(shape) {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      try { resolve(await shrinkImage(f, shape)); } catch (e) { reject(e); }
    };
    input.click();
  });
}

import sharp, { type Metadata } from 'sharp';

export type StoredImageType = 'image/png' | 'image/jpeg' | 'image/webp';

export interface ImageInfo {
  mimeType: StoredImageType;
  ext: 'png' | 'jpg' | 'webp';
  width: number;
  height: number;
}

export class ImageError extends Error {}

const MAX_SIDE = 8000;

/** Valida o arquivo enviado (PNG, JPG ou WebP) e lê as dimensões já com a rotação EXIF aplicada. */
export async function inspectImage(buf: Buffer): Promise<ImageInfo> {
  let meta: Metadata;
  try {
    meta = await sharp(buf, { failOn: 'error' }).metadata();
  } catch {
    throw new ImageError('Não foi possível ler a imagem. Envie PNG, JPG ou WebP.');
  }
  const kinds: Record<string, Pick<ImageInfo, 'mimeType' | 'ext'>> = {
    png: { mimeType: 'image/png', ext: 'png' },
    jpeg: { mimeType: 'image/jpeg', ext: 'jpg' },
    webp: { mimeType: 'image/webp', ext: 'webp' },
  };
  const kind = meta.format ? kinds[meta.format] : undefined;
  if (!kind) throw new ImageError('Formato de imagem não suportado. Envie PNG, JPG ou WebP.');
  if ((meta.pages ?? 1) > 1) throw new ImageError('WebP animado não é suportado.');

  const swap = (meta.orientation ?? 1) >= 5;
  const width = swap ? meta.height : meta.width;
  const height = swap ? meta.width : meta.height;
  if (!width || !height) throw new ImageError('Imagem sem dimensões válidas.');
  if (width > MAX_SIDE || height > MAX_SIDE) {
    throw new ImageError(`A imagem é grande demais (${width}x${height}). O máximo é ${MAX_SIDE}x${MAX_SIDE}.`);
  }
  return { ...kind, width, height };
}

export interface ImageUse {
  width: number;
  height: number;
  fit: 'cover' | 'contain' | 'fill';
  focus: { x: number; y: number };
  /** Aproximação em torno do foco (só com cover). Ausente = 1. */
  zoom?: number;
}

export interface OptimizedImage {
  data: Buffer;
  ext: 'jpg' | 'png';
  /**
   * A imagem já saiu recortada exatamente no que aparece no banner (foto principal, um uso só):
   * o enquadramento (foco e aproximação) já está aplicado nos pixels e não deve ser aplicado de novo.
   */
  cropped: boolean;
}

/**
 * Prepara a imagem para o banner: reduz ao tamanho em que ela aparece (sem ampliar),
 * recorta só o que aparece quando é a foto principal (cover, um uso só, já com foco e aproximação)
 * e recomprime. `quality` vai de 1 a 100.
 */
export async function optimizeImage(source: Buffer, uses: ImageUse[], quality: number): Promise<OptimizedImage> {
  return encodeImage(await prepareImage(source, uses), quality);
}

/** Imagem já reduzida/recortada ao que aparece, pronta para ser comprimida em qualquer qualidade. */
export interface PreparedImage {
  prepared: Buffer;
  wasJpeg: boolean;
  usesAlpha: boolean;
  cropped: boolean;
}

/**
 * Primeira metade de `optimizeImage`: decodifica, aplica a rotação, recorta e reduz. É a parte cara e não depende da
 * qualidade, então quem tenta várias qualidades (escada do peso máximo) faz uma vez só e chama `encodeImage` em cada passo.
 */
export async function prepareImage(source: Buffer, uses: ImageUse[]): Promise<PreparedImage> {
  const oriented = sharp(source, { failOn: 'none' }).rotate();
  const { data: base, info } = await oriented.toBuffer({ resolveWithObject: true });
  const iw = info.width;
  const ih = info.height;

  let pipeline = sharp(base).toColorspace('srgb');
  let cropped = false;

  const only = uses.length === 1 ? uses[0]! : null;
  if (only && only.fit === 'cover') {
    // Escala com que a foto aparece no banner (px do banner por px da foto), já com a aproximação.
    const c = Math.max(only.width / iw, only.height / ih) * (only.zoom ?? 1);
    // Parte da foto que aparece, em pixels da foto.
    const regionW = Math.min(iw, only.width / c);
    const regionH = Math.min(ih, only.height / c);
    if (regionW < iw - 0.5 || regionH < ih - 0.5) {
      const w = Math.max(1, Math.min(iw, Math.round(regionW)));
      const h = Math.max(1, Math.min(ih, Math.round(regionH)));
      const left = Math.min(iw - w, Math.max(0, Math.round((iw - regionW) * only.focus.x)));
      const top = Math.min(ih - h, Math.max(0, Math.round((ih - regionH) * only.focus.y)));
      pipeline = pipeline.extract({ left, top, width: w, height: h });
      // Nunca amplia: se a foto aparece menor do que é, reduz a parte recortada ao tamanho de tela.
      if (c < 1) pipeline = pipeline.resize(Math.max(1, Math.round(w * c)), Math.max(1, Math.round(h * c)), { fit: 'fill', kernel: 'lanczos3' });
      cropped = true;
    }
  }
  if (!cropped) {
    // Escala necessária: a maior entre os usos (nunca amplia).
    let need = 0;
    for (const use of uses) {
      const sx = use.width / iw;
      const sy = use.height / ih;
      need = Math.max(need, use.fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy) * (use.fit === 'cover' ? (use.zoom ?? 1) : 1));
    }
    const scale = Math.min(1, need || 1);
    if (scale < 1) {
      pipeline = pipeline.resize(Math.max(1, Math.round(iw * scale)), Math.max(1, Math.round(ih * scale)), { fit: 'fill', kernel: 'lanczos3' });
    }
  }
  // PNG sem compressão: só passa de uma etapa para a outra, então o que importa é a velocidade.
  const prepared = await pipeline.png({ compressionLevel: 0 }).toBuffer();

  const wasJpeg = info.format === 'jpeg';
  let usesAlpha = false;
  if (!wasJpeg && info.channels === 4) {
    const stats = await sharp(prepared).stats();
    const alpha = stats.channels[3];
    usesAlpha = !!alpha && alpha.min < 255;
  }
  return { prepared, wasJpeg, usesAlpha, cropped };
}

/** Segunda metade: comprime a imagem preparada na qualidade pedida (1 a 100). */
export async function encodeImage(img: PreparedImage, quality: number): Promise<OptimizedImage> {
  const { prepared, wasJpeg, usesAlpha, cropped } = img;
  const asJpeg = () =>
    sharp(prepared).flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true }).toBuffer();
  const asPng = () =>
    sharp(prepared).png({ palette: true, quality, effort: 5, compressionLevel: 9 }).toBuffer();

  if (usesAlpha) return { data: await asPng(), ext: 'png', cropped };
  if (wasJpeg) return { data: await asJpeg(), ext: 'jpg', cropped };
  // PNG/WebP sem transparência: vale o menor entre os dois.
  const [jpeg, png] = await Promise.all([asJpeg(), asPng()]);
  return png.length <= jpeg.length ? { data: png, ext: 'png', cropped } : { data: jpeg, ext: 'jpg', cropped };
}

export interface PreparedHero {
  data: Buffer;
  info: ImageInfo;
  /** Dimensões da foto enviada, antes de reduzir. */
  original: { width: number; height: number };
}

/**
 * Prepara a imagem principal enviada: confere o tamanho mínimo, aplica a rotação EXIF e reduz o
 * lado maior a `maxSide` (o que passar disso nunca aparece num banner). Fotos menores ficam como são.
 */
export async function prepareHero(buf: Buffer, min: { width: number; height: number }, maxSide: number): Promise<PreparedHero> {
  const info = await inspectImage(buf);
  if (info.width < min.width || info.height < min.height) {
    throw new ImageError(`A imagem é pequena demais (${info.width}x${info.height}). O mínimo é ${min.width}x${min.height}.`);
  }
  const original = { width: info.width, height: info.height };
  if (Math.max(info.width, info.height) <= maxSide) {
    // Só regrava se houver rotação EXIF a aplicar; caso contrário guarda o arquivo como veio.
    const meta = await sharp(buf, { failOn: 'none' }).metadata();
    if ((meta.orientation ?? 1) === 1) return { data: buf, info, original };
  }
  let pipeline = sharp(buf, { failOn: 'none' }).rotate();
  if (Math.max(info.width, info.height) > maxSide) pipeline = pipeline.resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' });
  const out = info.ext === 'jpg' ? pipeline.jpeg({ quality: 90, mozjpeg: true }) : info.ext === 'webp' ? pipeline.webp({ quality: 90 }) : pipeline.png({ compressionLevel: 9 });
  const { data, info: outInfo } = await out.toBuffer({ resolveWithObject: true });
  return { data, info: { ...info, width: outInfo.width, height: outInfo.height }, original };
}

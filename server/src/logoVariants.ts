import sharp from 'sharp';

export type LogoVariant = 'color' | 'black' | 'white';
export type MonoVariant = Exclude<LogoVariant, 'color'>;

export const LOGO_VARIANTS: readonly LogoVariant[] = ['color', 'black', 'white'];
export const VARIANT_LABEL: Record<LogoVariant, string> = { color: 'colorido', black: 'preto', white: 'branco' };

/** Pixels com alpha abaixo disso contam como fundo transparente. */
const TRANSPARENT_BELOW = 16;
/** Parte mínima da imagem que precisa ser transparente para a silhueta fazer sentido. */
const MIN_TRANSPARENT_SHARE = 0.02;
/** Parte mínima que precisa ser opaca (senão não sobra logotipo). */
const MIN_OPAQUE_SHARE = 0.002;

export interface MonochromeResult {
  data: Buffer;
  width: number;
  height: number;
}

export class NotTransparentError extends Error {}

/**
 * Gera a versão preta ou branca de um logotipo, mantendo só a silhueta (canal alfa).
 * Só funciona com PNG/WebP de fundo transparente: numa imagem opaca o resultado seria um
 * retângulo chapado, então nesse caso lança `NotTransparentError`.
 */
export async function makeMonochrome(source: Buffer, variant: MonoVariant): Promise<MonochromeResult> {
  const { data, info } = await sharp(source, { failOn: 'none' }).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels = info.width * info.height;
  let transparent = 0;
  let opaque = 0;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i]!;
    if (a < TRANSPARENT_BELOW) transparent++;
    if (a > 128) opaque++;
  }
  if (transparent / pixels < MIN_TRANSPARENT_SHARE) {
    throw new NotTransparentError('O logotipo não tem fundo transparente: envie um PNG com fundo transparente para gerar as versões preta e branca.');
  }
  if (opaque / pixels < MIN_OPAQUE_SHARE) {
    throw new NotTransparentError('O logotipo está quase todo transparente: não há silhueta para gerar as versões preta e branca.');
  }
  const value = variant === 'black' ? 0 : 255;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
  }
  const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  return { data: png, width: info.width, height: info.height };
}

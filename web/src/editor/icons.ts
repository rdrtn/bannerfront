import type { PatternIcon } from '@bannerfront/shared';

/** Um ícone do catálogo (Lucide ou Font Awesome Free), pronto para virar o ícone de um pattern. */
export interface IconEntry extends PatternIcon {
  key: string;
  /** Nome + termos de busca, sem acento e em minúsculas. */
  search: string;
}

export type IconLib = PatternIcon['lib'];

export const LIB_LABEL: Record<IconLib, string> = { lucide: 'Lucide', fontawesome: 'Font Awesome' };

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

let cache: Promise<IconEntry[]> | null = null;

/** Baixa os índices gerados no build (public/icons) uma vez só. */
export function loadIcons(): Promise<IconEntry[]> {
  cache ??= Promise.all([fetch('/icons/lucide.json'), fetch('/icons/fa.json')])
    .then(async ([a, b]) => {
      if (!a.ok || !b.ok) throw new Error('Não foi possível carregar os ícones.');
      const lucide = (await a.json()) as Array<[string, string, string]>;
      const fa = (await b.json()) as Array<[string, string, string, number, number, string]>;
      const out: IconEntry[] = [];
      for (const [name, tags, body] of lucide) {
        out.push({ key: `lucide:${name}`, lib: 'lucide', name, style: 'stroke', viewBox: [24, 24], body, search: fold(`${name.replace(/-/g, ' ')} ${tags}`) });
      }
      for (const [name, terms, style, w, h, d] of fa) {
        out.push({
          key: `fa:${style}:${name}`,
          lib: 'fontawesome',
          name: `${name} (${style === 'solid' ? 'sólido' : style === 'regular' ? 'regular' : 'marca'})`,
          style: 'fill',
          viewBox: [w, h],
          body: `<path d="${d}"/>`,
          search: fold(`${name.replace(/-/g, ' ')} ${terms} ${style}`),
        });
      }
      return out;
    })
    .catch((err) => {
      cache = null;
      throw err;
    });
  return cache;
}

/**
 * Todas as palavras da busca precisam começar alguma palavra do nome ou dos termos do ícone
 * ("star" acha "star" e "starfish", mas não "distribute-start"). Nomes exatos vêm primeiro.
 */
export function searchIcons(all: IconEntry[], query: string, lib: IconLib | 'all'): IconEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const pool = all.filter((i) => lib === 'all' || i.lib === lib);
  if (words.length === 0) return pool;
  const hit = pool.filter((i) => {
    const tokens = i.search.split(/[^a-z0-9]+/);
    return words.every((w) => tokens.some((t) => t.startsWith(w)));
  });
  const rank = (i: IconEntry) => {
    const name = fold(i.name).replace(/ \(.*\)$/, '').replace(/-/g, ' ');
    return name === words.join(' ') ? 0 : name.split(' ').includes(words[0]!) ? 1 : 2;
  };
  return hit.map((i) => [rank(i), i] as const).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
}

/** O que vai para dentro do documento: só os dados do ícone. */
export const toPatternIcon = ({ lib, name, style, viewBox, body }: IconEntry): PatternIcon => ({ lib, name, style, viewBox, body });

/** SVG pequeno para mostrar o ícone no seletor e nos painéis (o corpo vem do nosso índice, só formas). */
export function iconSvg(icon: PatternIcon, size: number, color = 'currentColor'): string {
  const paint = icon.style === 'stroke' ? `fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"` : `fill="${color}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${icon.viewBox[0]} ${icon.viewBox[1]}" ${paint}>${icon.body}</svg>`;
}

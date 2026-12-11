import type { ClipItem, StyleClip } from '@bannerfront/shared';
import type { ProjectDocument } from '@bannerfront/shared';

/**
 * Área de transferência do editor, compartilhada entre formatos: o editor é montado de novo a cada
 * formato do pacote (e em cada aba do navegador), então a cópia mora aqui, fora do componente, e é
 * espelhada no localStorage. Assim dá para copiar no Billboard e colar no Mobile.
 */
export interface LayerClip {
  items: ClipItem[];
  /** De onde veio: o projeto (para copiar as imagens) e o tamanho do banner (para adaptar ao formato). */
  source: { projectId: string; name: string; width: number; height: number };
  /** Registro das imagens usadas pelas camadas copiadas. */
  assets: ProjectDocument['assets'];
}

export interface StoredStyleClip {
  clip: StyleClip;
  from: string;
}

/** Posição, tamanho e rotação de uma camada ("Copiar posição, tamanho e rotação"). */
export interface GeometryClip {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  from: string;
}

const KEY_LAYERS = 'bf.clip.layers.v1';
const KEY_STYLE = 'bf.clip.style.v1';
const KEY_GEOM = 'bf.clip.geometry.v1';

let layers: LayerClip | null = null;
let style: StoredStyleClip | null = null;
let geometry: GeometryClip | null = null;
const listeners = new Set<() => void>();

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* sem espaço ou bloqueado: a cópia continua valendo nesta aba */
  }
}

layers = read<LayerClip>(KEY_LAYERS);
style = read<StoredStyleClip>(KEY_STYLE);
geometry = read<GeometryClip>(KEY_GEOM);

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY_LAYERS) layers = read<LayerClip>(KEY_LAYERS);
    else if (e.key === KEY_STYLE) style = read<StoredStyleClip>(KEY_STYLE);
    else if (e.key === KEY_GEOM) geometry = read<GeometryClip>(KEY_GEOM);
    else return;
    listeners.forEach((fn) => fn());
  });
}

export const clipStore = {
  getLayers: () => layers,
  getStyle: () => style,
  getGeometry: () => geometry,
  setLayers(value: LayerClip) {
    layers = value;
    write(KEY_LAYERS, value);
    listeners.forEach((fn) => fn());
  },
  setStyle(value: StoredStyleClip) {
    style = value;
    write(KEY_STYLE, value);
    listeners.forEach((fn) => fn());
  },
  setGeometry(value: GeometryClip) {
    geometry = value;
    write(KEY_GEOM, value);
    listeners.forEach((fn) => fn());
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

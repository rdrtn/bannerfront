import { buildBannerHtml, lastScreenTime, type OutlineFont, type ProjectDocument } from '@bannerfront/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { loadOutlineFont } from '../editor/fonts';

type Fonts = Record<string, OutlineFont | undefined>;

/** Fontes (já lidas) de vários documentos de uma vez. */
export function useFontsFor(docs: ProjectDocument[]): Fonts {
  const key = useMemo(
    () =>
      [...new Set(docs.flatMap((d) => d.layers.flatMap((l) => ((l.type === 'text' || l.type === 'button') && l.fontId ? [l.fontId] : []))))]
        .sort()
        .join(','),
    [docs],
  );
  const [fonts, setFonts] = useState<Fonts>({});
  useEffect(() => {
    let cancelled = false;
    for (const id of key ? key.split(',') : []) {
      void loadOutlineFont(id).then((font) => {
        if (!cancelled && font) setFonts((cur) => (cur[id] ? cur : { ...cur, [id]: font }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [key]);
  return fonts;
}

interface FrameProps {
  doc: ProjectDocument;
  fonts: Fonts;
  assetSrc(id: string): string | null;
  /** Largura em pixels em que o banner aparece (a altura acompanha). */
  displayWidth: number;
  /** Tocando a animação; senão mostra o quadro parado da última tela. */
  playing: boolean;
  /** Espera antes de recarregar o banner quando algo muda (digitação, arrastar). */
  debounceMs?: number;
  title?: string;
}

/** Pré-visualização do banner: imagem parada da última tela, ou a animação rodando. */
export function BannerFrame({ doc, fonts, assetSrc, displayWidth, playing, debounceMs = 150, title = 'Pré-visualização' }: FrameProps) {
  const built = useMemo(() => buildBannerHtml({ doc, title, fonts, mode: 'preview', assetSrc }), [doc, title, fonts, assetSrc]);
  const [html, setHtml] = useState(built.html);
  useEffect(() => {
    const t = setTimeout(() => setHtml(built.html), debounceMs);
    return () => clearTimeout(t);
  }, [built.html, debounceMs]);

  const frame = useRef<HTMLIFrameElement>(null);
  const rest = useMemo(() => lastScreenTime(doc), [doc]);
  const state = useRef({ playing, rest });
  state.current = { playing, rest };

  const apply = () => {
    let animations: Animation[] = [];
    try {
      animations = frame.current?.contentDocument?.getAnimations() ?? [];
    } catch {
      return;
    }
    for (const a of animations) {
      if (state.current.playing) {
        a.currentTime = 0;
        a.play();
      } else {
        a.pause();
        a.currentTime = state.current.rest;
      }
    }
  };
  const onLoad = () => {
    if (!frame.current?.contentDocument?.getElementById('ad')) return; // load do about:blank inicial
    apply();
    window.setTimeout(apply, 80); // a classe que dispara as animações entra no load da janela do banner
  };
  useEffect(apply, [playing, rest]);

  const scale = displayWidth / doc.canvas.width;
  return (
    <div className="preview" style={{ width: displayWidth, height: Math.round(doc.canvas.height * scale) }}>
      <iframe
        ref={frame}
        title={title}
        srcDoc={html}
        width={doc.canvas.width}
        height={doc.canvas.height}
        sandbox="allow-scripts allow-same-origin"
        onLoad={onLoad}
        style={{ transform: `scale(${scale})`, transformOrigin: '0 0' }}
      />
    </div>
  );
}

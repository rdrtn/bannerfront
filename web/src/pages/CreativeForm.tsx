import {
  applyCampaignFields,
  CTA_MAX,
  DEFAULT_FRAMING,
  focusToShift,
  framingOf,
  heroOverflow,
  shiftToFocus,
  HEADLINE_MAX,
  HERO_MIN,
  heroQuality,
  heroScale,
  isLogoAdjusted,
  type LogoAdjust,
  NO_LOGO_ADJUST,
  normalizeSlides,
  panHeroFocus,
  textFitters,
  BORDER_MAX_WIDTH,
  DEFAULT_BORDER,
  type CampaignFields,
  type FormatBorder,
  type Framing,
  type Layer,
  type ProjectDocument,
  type SlotImage,
} from '@bannerfront/shared';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { api, errorMessage } from '../api';
import { assetUrl } from '../editor/Stage';
import { BannerFrame, useFontsFor } from './BannerFrame';
import { availableVariants, logoUrl, VARIANT_LABEL, type ClientItem, type LogoVariant } from './Clients';

// ---------------------------------------------------------------------------
// Modelos de resposta da API
// ---------------------------------------------------------------------------

export interface PackChoice {
  id: string;
  name: string;
  formats: { projectId: string; formatId: string; label: string; slots: string[] }[];
}

export interface AvulsoChoice {
  id: string;
  name: string;
  formatId: string;
  formatLabel: string;
  width: number;
  height: number;
  slots: string[];
}

export interface TemplateChoices {
  packs: PackChoice[];
  avulsos: AvulsoChoice[];
}

/** Onde buscar o documento de cada formato (o template). */
interface FormatSource {
  formatId: string;
  label: string;
  projectId: string;
}

interface Loaded {
  source: FormatSource;
  doc: ProjectDocument;
}

const SLOT_USED = (slots: string[], slot: string) => slots.includes(slot);

type HeroFile = { file: File; url: string; width: number; height: number };
type HeroPick = HeroFile | null;
/** Logotipo escolhido só para um formato: o cadastro do cliente (colorido, preto ou branco). */
type FormatLogo = { logoId: string; variant: LogoVariant };

const charCount = (s: string) => Array.from(s).length;
const limitChars = (s: string, max: number) => Array.from(s).slice(0, max).join('');

/** Busca o documento de cada formato. */
function useFormatDocs(sources: FormatSource[]): Loaded[] | null {
  const key = sources.map((s) => s.projectId).join(',');
  const [docs, setDocs] = useState<Loaded[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    setDocs(null);
    if (sources.length === 0) return;
    Promise.all(sources.map((s) => api<{ document: ProjectDocument }>('GET', `/api/projects/${s.projectId}`).then((r) => ({ source: s, doc: normalizeSlides(r.document) }))))
      .then((r) => !cancelled && setDocs(r))
      .catch(() => !cancelled && setDocs([]));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return docs;
}

function readImage(file: File): Promise<{ url: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ url, width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não foi possível ler a imagem. Envie PNG, JPG ou WebP.'));
    };
    img.src = url;
  });
}

// ---------------------------------------------------------------------------
// Formulário + pré-visualização
// ---------------------------------------------------------------------------

interface Props {
  /** Os templates completos para escolher e o filtro de mídia. */
  choices?: TemplateChoices;
  media?: 'divulgacao' | 'avulsa' | null;
  initialChoice?: string;
  onSubmit(form: FormData): Promise<void>;
  submitLabel: (formats: number) => string;
}

export function CreativeForm({ choices, media, initialChoice, onSubmit, submitLabel }: Props) {
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [choice, setChoice] = useState<string>(initialChoice ?? '');
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [logoId, setLogoId] = useState('');
  const [logoVariant, setLogoVariant] = useState<LogoVariant>('color');
  const [subject, setSubject] = useState('');
  const [headline, setHeadline] = useState('');
  const [ctaText, setCtaText] = useState('');
  const [hero, setHero] = useState<HeroPick>(null);
  const [heroError, setHeroError] = useState<string | null>(null);
  /** Logotipo e imagem de chamada próprios de um formato (quem não aparece aqui usa os da campanha). */
  const [fmtLogo, setFmtLogo] = useState<Record<string, FormatLogo>>({});
  const [fmtHero, setFmtHero] = useState<Record<string, HeroFile>>({});
  const [fmtHeroError, setFmtHeroError] = useState<Record<string, string>>({});
  /** Borda interna escolhida em um formato (quem não aparece aqui segue o template). */
  const [fmtBorder, setFmtBorder] = useState<Record<string, FormatBorder>>({});
  const [framing, setFraming] = useState<Record<string, Framing>>({});
  const [move, setMove] = useState<Record<string, { dx: number; dy: number }>>({});
  const [headMove, setHeadMove] = useState<Record<string, { dx: number; dy: number }>>({});
  const [logoAdj, setLogoAdj] = useState<Record<string, LogoAdjust>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<string>('');
  const [playing, setPlaying] = useState(false);
  const heroInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ clients: ClientItem[] }>('GET', '/api/clients').then((r) => setClients(r.clients)).catch((err) => setError(errorMessage(err)));
  }, []);
  useEffect(
    () => () => {
      if (hero) URL.revokeObjectURL(hero.url);
    },
    [hero],
  );
  const fmtHeroRef = useRef(fmtHero);
  fmtHeroRef.current = fmtHero;
  useEffect(() => () => Object.values(fmtHeroRef.current).forEach((h) => URL.revokeObjectURL(h.url)), []);

  // ----- template escolhido (modo novo) -----
  const options = useMemo(() => {
    const list: { value: string; label: string }[] = [];
    if (media !== 'avulsa') for (const p of choices?.packs ?? []) list.push({ value: `pack:${p.id}`, label: `${p.name} (Billboard, Retângulo Médio e Mobile)` });
    if (media !== 'divulgacao') for (const a of choices?.avulsos ?? []) list.push({ value: `avulso:${a.id}`, label: `${a.name} (${a.width}x${a.height})` });
    return list;
  }, [choices, media]);
  useEffect(() => {
    if (!choice && options.length === 1) setChoice(options[0]!.value);
  }, [choice, options]);

  const chosenPack = choice.startsWith('pack:') ? choices?.packs.find((p) => p.id === choice.slice(5)) : undefined;
  const chosenAvulso = choice.startsWith('avulso:') ? choices?.avulsos.find((a) => a.id === choice.slice(7)) : undefined;
  const isAvulsa = !!chosenAvulso;

  const sources: FormatSource[] = useMemo(() => {
    if (chosenPack) return chosenPack.formats.map((f) => ({ formatId: f.formatId, label: f.label, projectId: f.projectId }));
    if (chosenAvulso) return [{ formatId: chosenAvulso.formatId, label: chosenAvulso.formatLabel, projectId: chosenAvulso.id }];
    return [];
  }, [chosenPack, chosenAvulso]);
  const baseDocs = useFormatDocs(sources);
  const fonts = useFontsFor(useMemo(() => (baseDocs ?? []).map((d) => d.doc), [baseDocs]));

  const usedSlots = useMemo(() => {
    return chosenPack ? [...new Set(chosenPack.formats.flatMap((f) => f.slots))] : (chosenAvulso?.slots ?? []);
  }, [chosenPack, chosenAvulso]);

  useEffect(() => {
    if (!tab || !sources.some((s) => s.formatId === tab)) setTab(sources[0]?.formatId ?? '');
  }, [sources, tab]);

  const client = clients.find((c) => c.id === clientId);
  const logo = client?.logos.find((l) => l.id === logoId);
  useEffect(() => {
    // Ao trocar de cliente, o logotipo passa a ser o primeiro dele.
    if (client && !client.logos.some((l) => l.id === logoId)) setLogoId(client.logos[0]?.id ?? '');
  }, [client, logoId]);
  // A versão escolhida precisa existir no logotipo; senão volta ao colorido.
  useEffect(() => {
    if (logo && !availableVariants(logo).includes(logoVariant)) setLogoVariant('color');
  }, [logo, logoVariant]);
  /** Dados da imagem do logotipo na versão escolhida. */
  const logoFile = logo ? (logoVariant === 'color' ? logo : (logo.variants[logoVariant as 'black' | 'white'] ?? logo)) : null;

  // ----- imagem principal -----
  /** Lê a imagem e confere o tamanho mínimo; recusa com a mensagem para o usuário. */
  async function readHeroFile(file: File): Promise<HeroFile> {
    const info = await readImage(file);
    if (info.width < HERO_MIN.width || info.height < HERO_MIN.height) {
      URL.revokeObjectURL(info.url);
      throw new Error(`A imagem tem ${info.width}x${info.height}. O mínimo é ${HERO_MIN.width}x${HERO_MIN.height}.`);
    }
    return { file, ...info };
  }
  async function pickHero(file: File | undefined) {
    setHeroError(null);
    if (!file) return setHero(null);
    try {
      setHero(await readHeroFile(file));
      // foto nova: o enquadramento volta ao padrão do template (nos formatos que usam a foto da campanha)
      setFraming((cur) => Object.fromEntries(Object.entries(cur).filter(([f]) => fmtHero[f])));
    } catch (err) {
      setHero(null);
      if (heroInput.current) heroInput.current.value = '';
      setHeroError(errorMessage(err));
    }
  }
  async function pickFormatHero(formatId: string, file: File | undefined) {
    setFmtHeroError((cur) => ({ ...cur, [formatId]: '' }));
    if (!file) return;
    try {
      const picked = await readHeroFile(file);
      setFmtHero((cur) => {
        if (cur[formatId]) URL.revokeObjectURL(cur[formatId]!.url);
        return { ...cur, [formatId]: picked };
      });
      setFraming((cur) => { const { [formatId]: _drop, ...rest } = cur; return rest; });
    } catch (err) {
      setFmtHeroError((cur) => ({ ...cur, [formatId]: errorMessage(err) }));
    }
  }
  function clearFormatHero(formatId: string) {
    setFmtHero((cur) => {
      if (cur[formatId]) URL.revokeObjectURL(cur[formatId]!.url);
      const { [formatId]: _drop, ...rest } = cur;
      return rest;
    });
    setFraming((cur) => { const { [formatId]: _drop, ...rest } = cur; return rest; });
  }

  // ----- documentos do preview (os mesmos campos e ajustes que o servidor aplica) -----
  const previews = useMemo(() => {
    if (!baseDocs) return null;
    return baseDocs.map(({ source, doc }) => {
      const tpl = doc;
      const fid = source.formatId;
      // Logotipo e imagem deste formato: o próprio dele, se escolhido, ou o da campanha.
      const ownLogo = fmtLogo[fid];
      const fLogo = ownLogo ? client?.logos.find((l) => l.id === ownLogo.logoId) : logo;
      const fVariant = ownLogo ? ownLogo.variant : logoVariant;
      const fLogoFile = fLogo ? (fVariant === 'color' ? fLogo : (fLogo.variants[fVariant as 'black' | 'white'] ?? fLogo)) : null;
      const logoSlot: (SlotImage & { logoId: string }) | null = fLogo && fLogoFile
        ? { logoId: fLogo.id, assetId: `logo-local-${fid}`, asset: { kind: 'image', fileName: fLogoFile.fileName, mimeType: 'image/png', width: fLogoFile.width, height: fLogoFile.height, bytes: fLogoFile.bytes } }
        : null;
      const fHero = fmtHero[fid] ?? hero;
      const heroSlot: SlotImage | null = fHero
        ? { assetId: `hero-local-${fid}`, asset: { kind: 'image', fileName: fHero.file.name, mimeType: fHero.file.type === 'image/jpeg' ? 'image/jpeg' : fHero.file.type === 'image/webp' ? 'image/webp' : 'image/png', width: fHero.width, height: fHero.height, bytes: fHero.file.size } }
        : null;
      const templateLayer = tpl?.layers.find((l) => l.type === 'image' && l.templateSlot === 'hero-image');
      const chosen = framing[source.formatId];
      const heroFraming = chosen ?? (fHero && templateLayer && templateLayer.type === 'image' ? framingOf(templateLayer) : fHero ? DEFAULT_FRAMING : null);
      const fields: CampaignFields = {
        headline: headline.trim() || null,
        ctaText: ctaText.trim() || null,
        logo: logoSlot,
        hero: heroSlot,
        heroFraming,
        ctaMove: move[source.formatId] ?? { dx: 0, dy: 0 },
        headlineMove: headMove[source.formatId] ?? null,
        logoAdjust: logoAdj[source.formatId] ?? null,
        border: fmtBorder[source.formatId] ?? null,
      };
      const fit = textFitters(doc, doc, fonts, [], source.label);
      const applied = applyCampaignFields(doc, fields, fit);
      const localAssets: Record<string, string> = {};
      if (fHero) localAssets[`hero-local-${fid}`] = fHero.url;
      if (fLogo) localAssets[`logo-local-${fid}`] = logoUrl(fLogo.id, fVariant, fLogoFile?.bytes);
      const assetSrc = (id: string) => localAssets[id] ?? (id in doc.assets ? assetUrl(source.projectId, id) : null);
      return { source, doc: applied.doc, assetSrc, usesHero: applied.applied['hero-image'] > 0 || doc.layers.some((l) => l.visible && l.templateSlot === 'hero-image') };
    });
  }, [baseDocs, fonts, headline, ctaText, client, logo, logoVariant, hero, fmtLogo, fmtHero, fmtBorder, framing, move, headMove, logoAdj]);

  const current = previews?.find((p) => p.source.formatId === tab) ?? null;
  /** Imagem de chamada que este formato usa (a própria ou a da campanha). */
  const heroDims: HeroPick = (current && fmtHero[current.source.formatId]) || hero;
  const heroLayer = current?.doc.layers.find((l): l is Extract<Layer, { type: 'image' }> => l.type === 'image' && l.visible && l.templateSlot === 'hero-image') ?? null;
  const heroFraming = heroLayer ? framingOf(heroLayer) : null;
  const quality = heroLayer && heroDims && heroFraming ? heroQuality(heroDims, heroLayer, heroFraming.zoom) : null;

  // Sem sobra em nenhum sentido a foto não tem para onde andar: o usuário precisa saber que é a aproximação que libera o arraste.
  const overflow = heroLayer && heroDims && heroFraming ? heroOverflow(heroDims, heroLayer, heroFraming.zoom) : { x: 0, y: 0 };
  const canPan = (() => {
    if (!heroLayer || !heroDims || !heroFraming) return true;
    const sc = heroScale(heroDims, heroLayer, heroFraming.zoom);
    return heroDims.width * sc - heroLayer.width > 0.5 || heroDims.height * sc - heroLayer.height > 0.5;
  })();

  const ctaLayer = current?.doc.layers.find((l) => l.type === 'button' && l.templateSlot === 'cta-text') ?? null;
  const ctaMoveNow = (current && move[current.source.formatId]) || { dx: 0, dy: 0 };
  const setMoveFor = (formatId: string, m: { dx: number; dy: number }) => setMove((cur) => ({ ...cur, [formatId]: m }));

  const setFramingFor = (formatId: string, f: Framing) => setFraming((cur) => ({ ...cur, [formatId]: f }));
  const headMoveNow = (current && headMove[current.source.formatId]) || { dx: 0, dy: 0 };
  const logoAdjNow = (current && logoAdj[current.source.formatId]) || NO_LOGO_ADJUST;
  const heroFit = heroFraming?.fit ?? 'cover';
  const hasHeadline = !!current?.doc.layers.some((l) => l.visible && l.templateSlot === 'headline');
  const ownLogoNow = current ? fmtLogo[current.source.formatId] : undefined;
  const ownLogoItem = ownLogoNow ? client?.logos.find((l) => l.id === ownLogoNow.logoId) : undefined;
  const ownFile = ownLogoItem && ownLogoNow ? (ownLogoNow.variant === 'color' ? ownLogoItem : (ownLogoItem.variants[ownLogoNow.variant as 'black' | 'white'] ?? ownLogoItem)) : null;
  const ownHeroNow = current ? fmtHero[current.source.formatId] : undefined;
  const borderNow = current ? fmtBorder[current.source.formatId] : undefined;
  const fmtHeroInput = useRef<HTMLInputElement>(null);
  const hasLogoSlot = !!current?.doc.layers.some((l) => l.visible && l.templateSlot === 'logo');

  // Arrastar a imagem no preview: mexe no foco do formato aberto.
  const drag = useRef<{ x: number; y: number; framing: Framing } | null>(null);
  const PREVIEW_W = 520;
  const scale = current ? Math.min(1, PREVIEW_W / current.doc.canvas.width) : 1;
  const displayWidth = current ? Math.round(current.doc.canvas.width * scale) : PREVIEW_W;
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!heroFraming) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, framing: heroFraming };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !heroLayer || !heroDims || !current) return;
    const mx = (e.clientX - d.x) / scale;
    const my = (e.clientY - d.y) / scale;
    // Caber inteira: a imagem acompanha o ponteiro em px; Preencher: mexe no foco da foto.
    const next = d.framing.fit === 'contain'
      ? { ...d.framing, dx: Math.round((d.framing.dx ?? 0) + mx), dy: Math.round((d.framing.dy ?? 0) + my) }
      : panHeroFocus(heroDims, heroLayer, d.framing, mx, my);
    setFramingFor(current.source.formatId, next);
  };
  const onUp = () => {
    drag.current = null;
  };

  // Arrastar o botão no preview: o ajuste é calculado a partir da posição já limitada ao banner (não "acumula" além da borda).
  const ctaDrag = useRef<{ x: number; y: number; layerX: number; layerY: number; dx: number; dy: number } | null>(null);
  const onCtaDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!ctaLayer) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    ctaDrag.current = { x: e.clientX, y: e.clientY, layerX: ctaLayer.x, layerY: ctaLayer.y, dx: ctaMoveNow.dx, dy: ctaMoveNow.dy };
  };
  const clampInto = (v: number, size: number, max: number) => (size <= max ? Math.min(Math.max(0, v), max - size) : v);
  const onCtaMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = ctaDrag.current;
    if (!d || !ctaLayer || !current) return;
    const { width: cw, height: ch } = current.doc.canvas;
    const x = clampInto(d.layerX + (e.clientX - d.x) / scale, ctaLayer.width, cw);
    const y = clampInto(d.layerY + (e.clientY - d.y) / scale, ctaLayer.height, ch);
    setMoveFor(current.source.formatId, { dx: Math.round(d.dx + x - d.layerX), dy: Math.round(d.dy + y - d.layerY) });
  };
  const onCtaUp = () => {
    ctaDrag.current = null;
  };
  const onCtaKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 1;
    const d = e.key === 'ArrowLeft' ? [-step, 0] : e.key === 'ArrowRight' ? [step, 0] : e.key === 'ArrowUp' ? [0, -step] : e.key === 'ArrowDown' ? [0, step] : null;
    if (!d || !current) return;
    e.preventDefault();
    setMoveFor(current.source.formatId, { dx: ctaMoveNow.dx + d[0]!, dy: ctaMoveNow.dy + d[1]! });
  };

  // ----- envio -----
  const missing: string[] = [];
  if (!choice) missing.push('o template');
  if (!name.trim()) missing.push('o nome da campanha');
  if (!clientId) missing.push('o cliente');
  if (isAvulsa && !subject.trim()) missing.push('o assunto');
  if (clientId && !logoId) missing.push('o logotipo do cliente');
  if (SLOT_USED(usedSlots, 'headline') && !headline.trim()) missing.push('o texto de chamada');
  if (SLOT_USED(usedSlots, 'cta-text') && !ctaText.trim()) missing.push('o texto do botão');
  if (SLOT_USED(usedSlots, 'hero-image') && !hero) missing.push('a imagem de chamada');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (missing.length > 0) return;
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      const ids = new Set(sources.map((x) => x.formatId));
      const payload: Record<string, unknown> = {
        name,
        clientId,
        ...(chosenPack ? { packId: chosenPack.id } : { templateId: chosenAvulso!.id }),
        ...(isAvulsa ? { subject } : {}),
        headline: headline.trim(),
        ctaText: ctaText.trim(),
        logoId,
        logoVariant,
        framing,
        ctaMove: move,
        headlineMove: Object.fromEntries(Object.entries(headMove).filter(([, m]) => m.dx || m.dy)),
        logoAdjust: Object.fromEntries(Object.entries(logoAdj).filter(([, a]) => isLogoAdjusted(a))),
        formatLogo: SLOT_USED(usedSlots, 'logo') ? Object.fromEntries(Object.entries(fmtLogo).filter(([f]) => ids.has(f))) : {},
        border: Object.fromEntries(Object.entries(fmtBorder).filter(([f]) => ids.has(f))),
      };
      form.set('payload', JSON.stringify(payload));
      if (hero) form.set('hero', hero.file);
      if (SLOT_USED(usedSlots, 'hero-image')) for (const [f, h] of Object.entries(fmtHero)) if (ids.has(f)) form.set(`hero:${f}`, h.file);
      await onSubmit(form);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const formatCount = sources.length;

  return (
    <form className="studio" onSubmit={submit}>
      <div className="card studio-form">
        <label>
          Template
          <select value={choice} onChange={(e) => { setChoice(e.target.value); setFraming({}); setFmtLogo({}); setFmtBorder({}); Object.values(fmtHero).forEach((h) => URL.revokeObjectURL(h.url)); setFmtHero({}); }} required>
            <option value="">Escolha um template…</option>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {options.length === 0 && choices && (
            <span className="muted small">Ainda não há template completo. Um Designer cria no menu Templates; rascunhos (formatos faltando) não aparecem aqui.</span>
          )}
        </label>
        {!choice ? (
          <p className="muted small">Escolha o template para ver os campos que ele usa.</p>
        ) : (
          <>
            <label>Nome da campanha<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} placeholder="Ex.: Prêmio Melhores do Ano" /></label>
            <label>
              Cliente
              <select value={clientId} onChange={(e) => { setClientId(e.target.value); setFmtLogo({}); }} required>
                <option value="">Escolha…</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            {isAvulsa && <label>Assunto<input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} placeholder="Ex.: Black Friday" /></label>}
            {SLOT_USED(usedSlots, 'logo') && (
              <label>
                Logotipo do cliente
                {!client ? (
                  <span className="muted small">Escolha o cliente primeiro.</span>
                ) : client.logos.length === 0 ? (
                  <span className="muted small">Este cliente não tem logotipo cadastrado. Cadastre no menu Clientes: o logotipo é obrigatório.</span>
                ) : (
                  <span className="logo-choice">
                    <select value={logoId} onChange={(e) => setLogoId(e.target.value)}>
                      {client.logos.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                    </select>
                    {logoId && <img src={logoUrl(logoId, logoVariant, logoFile?.bytes)} alt="" className={`logo-pick${logoVariant === 'white' ? ' on-dark' : ''}`} />}
                  </span>
                )}
              </label>
            )}
            {SLOT_USED(usedSlots, 'logo') && logo && (
              <label>
                Versão do logotipo
                <select value={logoVariant} onChange={(e) => setLogoVariant(e.target.value as LogoVariant)}>
                  {(['color', 'black', 'white'] as const).map((v) => {
                    const has = availableVariants(logo).includes(v);
                    return <option key={v} value={v} disabled={!has}>{VARIANT_LABEL[v]}{has ? '' : ' (indisponível: gere ou envie em Clientes)'}</option>;
                  })}
                </select>
                <span className="muted small">Colorido, preto ou branco: use o branco sobre fundos escuros e o preto sobre fundos claros.</span>
              </label>
            )}
            {SLOT_USED(usedSlots, 'headline') && (
              <label>
                Texto de Chamada
                <textarea value={headline} onChange={(e) => setHeadline(limitChars(e.target.value, HEADLINE_MAX))} rows={3} placeholder="Texto principal da animação" />
                <span className={`counter${charCount(headline) >= HEADLINE_MAX ? ' full' : ''}`}>{charCount(headline)}/{HEADLINE_MAX}</span>
              </label>
            )}
            {SLOT_USED(usedSlots, 'cta-text') && (
              <label>
                Texto do botão
                <input value={ctaText} onChange={(e) => setCtaText(limitChars(e.target.value, CTA_MAX))} placeholder="Ex.: Confira" />
                <span className={`counter${charCount(ctaText) >= CTA_MAX ? ' full' : ''}`}>{charCount(ctaText)}/{CTA_MAX}</span>
              </label>
            )}
            {SLOT_USED(usedSlots, 'hero-image') && (
              <label>
                Imagem de Chamada
                <input type="file" accept="image/png,image/jpeg,image/webp" ref={heroInput} onChange={(e) => void pickHero(e.target.files?.[0])} />
                <span className="muted small">
                  {hero
                    ? `${hero.file.name} · ${hero.width}x${hero.height}`
                    : `Mínimo ${HERO_MIN.width}x${HERO_MIN.height}, qualquer proporção. Fotos muito grandes são reduzidas automaticamente.`}
                </span>
                {heroError && <span className="error small">{heroError}</span>}
              </label>
            )}
            {error && <p className="error">{error}</p>}
            {missing.length > 0 && <p className="muted small" style={{ margin: 0 }}>Falta preencher: {missing.join(', ')}.</p>}
            <div><button className="primary" disabled={busy || missing.length > 0}>{busy ? 'Enviando…' : submitLabel(formatCount)}</button></div>
          </>
        )}
      </div>

      <div className="card studio-preview">
        {/* Título, abas e banner ficam fixos (flutuando) enquanto os ajustes rolam por baixo. */}
        <div className="studio-sticky">
        <h3 style={{ marginTop: 0 }}>Pré-visualização</h3>
        {!sources.length ? (
          <p className="muted small">Escolha o template para ver o banner.</p>
        ) : !previews ? (
          <p className="muted small">Carregando template…</p>
        ) : (
          <>
            {previews.length > 1 && (
              <div className="tabs" role="tablist">
                {previews.map((p) => (
                  <button key={p.source.formatId} type="button" role="tab" className={tab === p.source.formatId ? 'on' : ''} onClick={() => { setTab(p.source.formatId); setPlaying(false); }}>
                    {p.source.label}{fmtLogo[p.source.formatId] || fmtHero[p.source.formatId] || fmtBorder[p.source.formatId] ? ' •' : ''}
                  </button>
                ))}
              </div>
            )}
            {current && (
              <>
                <div className="studio-stage" style={{ width: displayWidth }}>
                  <BannerFrame doc={current.doc} fonts={fonts} assetSrc={current.assetSrc} displayWidth={displayWidth} playing={playing} debounceMs={90} />
                  {heroLayer && heroFraming && heroDims && !playing && (heroFit === 'cover' || heroFit === 'contain') && (
                    <div
                      className="hero-drag"
                      title="Arraste para reposicionar a imagem de chamada"
                      style={{ left: heroLayer.x * scale, top: heroLayer.y * scale, width: heroLayer.width * scale, height: heroLayer.height * scale }}
                      onPointerDown={onDown}
                      onPointerMove={onMove}
                      onPointerUp={onUp}
                      onPointerCancel={onUp}
                    />
                  )}
                  {ctaLayer && !playing && (
                    <div
                      className="cta-drag"
                      title="Arraste para ajustar a posição do botão (ou use as setas do teclado)"
                      tabIndex={0}
                      role="slider"
                      aria-label="Posição do botão"
                      style={{ left: ctaLayer.x * scale, top: ctaLayer.y * scale, width: ctaLayer.width * scale, height: ctaLayer.height * scale }}
                      onPointerDown={onCtaDown}
                      onPointerMove={onCtaMove}
                      onPointerUp={onCtaUp}
                      onPointerCancel={onCtaUp}
                      onKeyDown={onCtaKey}
                    />
                  )}
                </div>
                <div className="row" style={{ marginTop: '.5rem' }}>
                  <button type="button" onClick={() => setPlaying((p) => !p)}>{playing ? 'Parar animação' : 'Ver animação'}</button>
                  <span className="muted small">{playing ? 'Tocando a animação.' : 'Imagem da última tela.'}</span>
                </div>
              </>
            )}
          </>
        )}
        </div>
        {sources.length > 0 && previews && current && (
          <>
                <h4 className="refine-head">Refinamento</h4>
                <h5 className="refine-section">Básico</h5>
                <div className="framing refine-card">
                  <h5 className="refine-title">Borda interna ({current.source.label})</h5>
                  <p className="muted small" style={{ margin: '.1rem 0 .4rem' }}>Uma borda sobre todo o banner, para delimitar o espaço do anúncio. Cada formato tem a sua.</p>
                  <label className="f-inline">
                    Borda
                    <select
                      value={borderNow?.mode ?? 'template'}
                      onChange={(e) => {
                        const mode = e.target.value;
                        const fid = current.source.formatId;
                        setFmtBorder((cur) => {
                          if (mode === 'template') { const { [fid]: _drop, ...rest } = cur; return rest; }
                          if (mode === 'custom') return { ...cur, [fid]: { mode: 'custom', width: DEFAULT_BORDER.width, color: DEFAULT_BORDER.color } };
                          return { ...cur, [fid]: { mode } as FormatBorder };
                        });
                      }}
                    >
                      <option value="template">Igual ao template</option>
                      <option value="none">Sem borda</option>
                      <option value="default">Padrão ({DEFAULT_BORDER.width}px, {DEFAULT_BORDER.color})</option>
                      <option value="custom">Personalizada</option>
                    </select>
                  </label>
                  {borderNow?.mode === 'custom' && (
                    <div className="row" style={{ marginBottom: 0 }}>
                      <label className="f-inline">
                        Largura (px)
                        <input
                          type="number"
                          min={1}
                          max={BORDER_MAX_WIDTH}
                          step={1}
                          value={borderNow.width}
                          onChange={(e) => {
                            const w = Math.round(Number(e.target.value));
                            if (w >= 1) setFmtBorder((cur) => ({ ...cur, [current.source.formatId]: { ...borderNow, width: Math.min(BORDER_MAX_WIDTH, w) } }));
                          }}
                        />
                      </label>
                      <label className="f-inline">
                        Cor
                        <input type="color" style={{ width: 44, height: 30, padding: 2 }} value={borderNow.color} onChange={(e) => setFmtBorder((cur) => ({ ...cur, [current.source.formatId]: { ...borderNow, color: e.target.value } }))} />
                      </label>
                    </div>
                  )}
                </div>
                {heroLayer && heroFraming && heroDims ? (
                  <div className="framing refine-card">
                    <h5 className="refine-title">Enquadramento da imagem de chamada ({current.source.label})</h5>
                    <p className="muted small" style={{ margin: '.1rem 0 .4rem' }}>Arraste a imagem no banner (ou use os controles abaixo) para reposicionar, aumente com a aproximação ou escolha como ela ocupa a área. Cada formato tem o seu.</p>
                    <label className="f-inline">
                      Ajuste
                      <select value={heroFit} onChange={(e) => setFramingFor(current.source.formatId, { ...heroFraming, fit: e.target.value as 'cover' | 'contain' | 'fill' })}>
                        <option value="cover">Preencher (recorta)</option>
                        <option value="contain">Caber inteira</option>
                        <option value="fill">Esticar</option>
                      </select>
                    </label>
                    {heroFit === 'cover' && (
                      <>
                        <label className="f-inline">
                          Aproximação
                          <input type="range" min={1} max={5} step={0.05} value={heroFraming.zoom} onChange={(e) => setFramingFor(current.source.formatId, { ...heroFraming, zoom: Number(e.target.value) })} />
                          <span className="small">{heroFraming.zoom.toFixed(2).replace('.', ',')}×</span>
                        </label>
                        <PxField
                          label="Horizontal"
                          title="Posição da foto em px a partir do centro (positivo = foto para a direita)"
                          value={focusToShift(overflow.x, heroFraming.x)}
                          min={-Math.round(overflow.x / 2)}
                          max={Math.round(overflow.x / 2)}
                          disabled={overflow.x <= 0.5}
                          onChange={(v) => setFramingFor(current.source.formatId, { ...heroFraming, x: shiftToFocus(overflow.x, v) })}
                        />
                        <PxField
                          label="Vertical"
                          title="Posição da foto em px a partir do centro (positivo = foto para baixo)"
                          value={focusToShift(overflow.y, heroFraming.y)}
                          min={-Math.round(overflow.y / 2)}
                          max={Math.round(overflow.y / 2)}
                          disabled={overflow.y <= 0.5}
                          onChange={(v) => setFramingFor(current.source.formatId, { ...heroFraming, y: shiftToFocus(overflow.y, v) })}
                        />
                        {!canPan && <p className="muted small" style={{ margin: '.1rem 0' }}>A foto já ocupa toda a área da imagem neste formato e não tem para onde andar. Aumente a aproximação para poder reposicionar.</p>}
                      </>
                    )}
                    {heroFit === 'contain' && (
                      <>
                        <PxField
                          label="Horizontal"
                          title="Posição da imagem inteira em px a partir do centro (positivo = para a direita)"
                          value={heroFraming.dx ?? 0}
                          min={-Math.round(heroLayer.width)}
                          max={Math.round(heroLayer.width)}
                          free
                          onChange={(v) => setFramingFor(current.source.formatId, { ...heroFraming, dx: v })}
                        />
                        <PxField
                          label="Vertical"
                          title="Posição da imagem inteira em px a partir do centro (positivo = para baixo)"
                          value={heroFraming.dy ?? 0}
                          min={-Math.round(heroLayer.height)}
                          max={Math.round(heroLayer.height)}
                          free
                          onChange={(v) => setFramingFor(current.source.formatId, { ...heroFraming, dy: v })}
                        />
                        <p className="muted small" style={{ margin: '.1rem 0' }}>Em px a partir do centro da área da imagem. O que passar da área é cortado. Também dá para arrastar a imagem no banner.</p>
                      </>
                    )}
                    <div className="row" style={{ marginBottom: 0 }}>
                      <button type="button" onClick={() => setFramingFor(current.source.formatId, { ...heroFraming, x: 0.5, y: 0.5, dx: 0, dy: 0 })}>Centralizar</button>
                      <button type="button" onClick={() => setFraming((cur) => { const { [current.source.formatId]: _drop, ...rest } = cur; return rest; })} disabled={!framing[current.source.formatId]}>Voltar ao enquadramento do template</button>
                    </div>
                    {heroFit === 'cover' && quality?.warn && (
                      <p className="warn small" style={{ margin: '.4rem 0 0' }}>
                        ⚠ A imagem está ampliada {quality.scale.toFixed(1).replace('.', ',')}× sobre o tamanho original e pode perder nitidez. Use uma imagem maior ou diminua a aproximação.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="muted small">{heroLayer ? 'Envie a imagem de chamada para ajustar o enquadramento.' : 'Este formato não usa a imagem de chamada.'}</p>
                )}
                {hasHeadline && (
                  <div className="framing refine-card">
                    <h5 className="refine-title">Posição do texto de chamada ({current.source.label})</h5>
                    <MoveSliders canvas={current.doc.canvas} value={headMoveNow} onChange={(m) => setHeadMove((cur) => ({ ...cur, [current.source.formatId]: m }))} />
                    <button type="button" onClick={() => setHeadMove((cur) => ({ ...cur, [current.source.formatId]: { dx: 0, dy: 0 } }))} disabled={!headMoveNow.dx && !headMoveNow.dy}>Voltar à posição do template</button>
                  </div>
                )}
                {ctaLayer && (
                  <div className="framing refine-card">
                    <h5 className="refine-title">Posição do botão CTA ({current.source.label})</h5>
                    <p className="muted small" style={{ margin: '.1rem 0 .4rem' }}>
                      O botão já segue o alinhamento do template quando o texto muda. Para acertar a posição neste formato, arraste o botão no banner (ou use as setas do teclado) ou use os ajustes abaixo.
                    </p>
                    <label className="f-inline">
                      Horizontal
                      <input
                        type="range"
                        min={Math.min(-Math.round(current.doc.canvas.width / 2), ctaMoveNow.dx)}
                        max={Math.max(Math.round(current.doc.canvas.width / 2), ctaMoveNow.dx)}
                        step={1}
                        value={ctaMoveNow.dx}
                        onChange={(e) => setMoveFor(current.source.formatId, { ...ctaMoveNow, dx: Number(e.target.value) })}
                      />
                      <span className="small">{ctaMoveNow.dx > 0 ? '+' : ''}{ctaMoveNow.dx} px</span>
                    </label>
                    <label className="f-inline">
                      Vertical
                      <input
                        type="range"
                        min={Math.min(-Math.round(current.doc.canvas.height / 2), ctaMoveNow.dy)}
                        max={Math.max(Math.round(current.doc.canvas.height / 2), ctaMoveNow.dy)}
                        step={1}
                        value={ctaMoveNow.dy}
                        onChange={(e) => setMoveFor(current.source.formatId, { ...ctaMoveNow, dy: Number(e.target.value) })}
                      />
                      <span className="small">{ctaMoveNow.dy > 0 ? '+' : ''}{ctaMoveNow.dy} px</span>
                    </label>
                    <button type="button" onClick={() => setMoveFor(current.source.formatId, { dx: 0, dy: 0 })} disabled={!ctaMoveNow.dx && !ctaMoveNow.dy}>Voltar à posição do template</button>
                  </div>
                )}
                {(hasLogoSlot || heroLayer) && <h5 className="refine-section">Avançado</h5>}
                {hasLogoSlot && (
                  <RefineAccordion title={`Logotipo (${current.source.label})`} badge={!!fmtLogo[current.source.formatId] || isLogoAdjusted(logoAdjNow)}>
                    <p className="muted small" style={{ margin: '.1rem 0 .4rem' }}>Alguns logotipos ficam menores aplicados do que o espaço do template: aumente aqui e acerte a posição. Cada formato tem o seu ajuste.</p>
                    {client && client.logos.length > 0 && (
                      <>
                        <label className="f-inline">
                          <input
                            type="checkbox"
                            checked={!!ownLogoNow}
                            onChange={(e) =>
                              setFmtLogo((cur) => {
                                if (!e.target.checked) { const { [current.source.formatId]: _drop, ...rest } = cur; return rest; }
                                return { ...cur, [current.source.formatId]: { logoId: logo?.id ?? client.logos[0]!.id, variant: logoVariant } };
                              })
                            }
                          />
                          Usar outro logotipo só neste formato
                        </label>
                        {ownLogoNow && ownLogoItem && (
                          <div className="logo-choice" style={{ marginBottom: '.4rem' }}>
                            <select value={ownLogoNow.logoId} onChange={(e) => {
                              const next = client.logos.find((l) => l.id === e.target.value);
                              if (next) setFmtLogo((cur) => ({ ...cur, [current.source.formatId]: { logoId: next.id, variant: availableVariants(next).includes(ownLogoNow.variant) ? ownLogoNow.variant : 'color' } }));
                            }}>
                              {client.logos.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                            </select>
                            <select value={ownLogoNow.variant} onChange={(e) => setFmtLogo((cur) => ({ ...cur, [current.source.formatId]: { ...ownLogoNow, variant: e.target.value as LogoVariant } }))}>
                              {(['color', 'black', 'white'] as const).map((v) => {
                                const has = availableVariants(ownLogoItem).includes(v);
                                return <option key={v} value={v} disabled={!has}>{VARIANT_LABEL[v]}{has ? '' : ' (indisponível)'}</option>;
                              })}
                            </select>
                            <img src={logoUrl(ownLogoItem.id, ownLogoNow.variant, ownFile?.bytes)} alt="" className={`logo-pick${ownLogoNow.variant === 'white' ? ' on-dark' : ''}`} />
                          </div>
                        )}
                      </>
                    )}
                    <label className="f-inline">
                      Tamanho
                      <input
                        type="range"
                        min={20}
                        max={Math.max(300, Math.round(logoAdjNow.scale * 100))}
                        step={1}
                        value={Math.round(logoAdjNow.scale * 100)}
                        onChange={(e) => setLogoAdj((cur) => ({ ...cur, [current.source.formatId]: { ...logoAdjNow, scale: Number(e.target.value) / 100 } }))}
                      />
                      <span className="small">{Math.round(logoAdjNow.scale * 100)}%</span>
                    </label>
                    <MoveSliders
                      canvas={current.doc.canvas}
                      value={logoAdjNow}
                      onChange={(m) => setLogoAdj((cur) => ({ ...cur, [current.source.formatId]: { ...logoAdjNow, ...m } }))}
                    />
                    <button type="button" onClick={() => setLogoAdj((cur) => ({ ...cur, [current.source.formatId]: NO_LOGO_ADJUST }))} disabled={!isLogoAdjusted(logoAdjNow)}>Voltar ao logotipo do template</button>
                  </RefineAccordion>
                )}
                {heroLayer && (
                  <RefineAccordion title={`Imagem de chamada customizada (${current.source.label})`} badge={!!fmtHero[current.source.formatId]}>
                    <p className="muted small" style={{ margin: '.1rem 0 .4rem' }}>
                      Se a foto da campanha não serve neste formato, envie outra só para ele. Os demais formatos continuam com a da campanha.
                    </p>
                    {ownHeroNow ? (
                      <p className="small" style={{ margin: '0 0 .4rem' }}>Imagem própria: {ownHeroNow.file.name} · {ownHeroNow.width}x{ownHeroNow.height}</p>
                    ) : (
                      <p className="muted small" style={{ margin: '0 0 .4rem' }}>Usando a imagem da campanha{hero ? `: ${hero.file.name}` : '.'}</p>
                    )}
                    <div className="row" style={{ marginBottom: 0 }}>
                      <button type="button" onClick={() => fmtHeroInput.current?.click()}>{ownHeroNow ? 'Trocar a imagem deste formato' : 'Usar outra imagem neste formato'}</button>
                      <button type="button" onClick={() => clearFormatHero(current.source.formatId)} disabled={!ownHeroNow}>Voltar à imagem da campanha</button>
                    </div>
                    <input
                      ref={fmtHeroInput}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        void pickFormatHero(current.source.formatId, file);
                      }}
                    />
                    {fmtHeroError[current.source.formatId] && <span className="error small">{fmtHeroError[current.source.formatId]}</span>}
                  </RefineAccordion>
                )}
          </>
        )}
      </div>
    </form>
  );
}

/** Ajuste em px: controle deslizante e campo numérico. `free` deixa digitar além do alcance do controle (a imagem pode sair da área e ser cortada). */
function PxField({ label, title, value, min, max, disabled, free, onChange }: { label: string; title: string; value: number; min: number; max: number; disabled?: boolean; free?: boolean; onChange(v: number): void }) {
  const limit = (v: number) => Math.round(free ? Math.min(5000, Math.max(-5000, v)) : Math.min(max, Math.max(min, v)));
  return (
    <label className="f-inline" title={title}>
      {label}
      <input type="range" min={Math.min(min, value)} max={Math.max(max, value)} step={1} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="px-input">
        <input type="number" step={1} value={value} disabled={disabled} onChange={(e) => e.target.value !== '' && Number.isFinite(Number(e.target.value)) && onChange(limit(Number(e.target.value)))} />
        px
      </span>
    </label>
  );
}

/** Card do Refinamento que abre e fecha no clique (a seção Avançado fica recolhida para não poluir a página). */
function RefineAccordion({ title, badge, children }: { title: string; badge?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="accordion refine-accordion">
      <button type="button" className="accordion-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span className="accordion-chevron" aria-hidden>▸</span>
        <span>{title}</span>
        {badge && <span className="refine-dot" title="Ajustado neste formato" aria-label="Ajustado neste formato" />}
      </button>
      {open && <div id={id} className="accordion-body framing refine-flat">{children}</div>}
    </div>
  );
}

/** Dois controles de posição (horizontal e vertical) em pixels do banner, a partir de onde o template deixou o elemento. */
function MoveSliders({ canvas, value, onChange }: { canvas: { width: number; height: number }; value: { dx: number; dy: number }; onChange(m: { dx: number; dy: number }): void }) {
  const sign = (n: number) => `${n > 0 ? '+' : ''}${n} px`;
  const range = (size: number, v: number) => ({ min: Math.min(-Math.round(size / 2), v), max: Math.max(Math.round(size / 2), v) });
  return (
    <>
      <label className="f-inline">
        Horizontal
        <input type="range" {...range(canvas.width, value.dx)} step={1} value={value.dx} onChange={(e) => onChange({ dx: Number(e.target.value), dy: value.dy })} />
        <span className="small">{sign(value.dx)}</span>
      </label>
      <label className="f-inline">
        Vertical
        <input type="range" {...range(canvas.height, value.dy)} step={1} value={value.dy} onChange={(e) => onChange({ dx: value.dx, dy: Number(e.target.value) })} />
        <span className="small">{sign(value.dy)}</span>
      </label>
    </>
  );
}

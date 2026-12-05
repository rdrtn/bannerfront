import {
  applyCampaignFields,
  CTA_MAX,
  DEFAULT_FRAMING,
  framingOf,
  HEADLINE_MAX,
  HERO_MIN,
  heroQuality,
  heroScale,
  normalizeSlides,
  panHeroFocus,
  textFitters,
  type CampaignFields,
  type Framing,
  type Layer,
  type ProjectDocument,
  type SlotImage,
} from '@bannerfront/shared';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { api, errorMessage } from '../api';
import { assetUrl } from '../editor/Stage';
import { BannerFrame, useFontsFor } from './BannerFrame';
import { logoUrl, type ClientItem } from './Clients';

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

/** Onde buscar o documento de cada formato (o template, ou o banner já criado quando se edita). */
interface FormatSource {
  formatId: string;
  label: string;
  projectId: string;
}

export interface EditTarget {
  campaignId: string;
  media: 'divulgacao' | 'avulsa';
  name: string;
  subject: string | null;
  clientId: string;
  headline: string;
  ctaText: string;
  logoId: string;
  framing: Record<string, Framing>;
  /** Ajuste do botão já aplicado aos banners (o formulário só aplica a diferença). */
  ctaMove: Record<string, { dx: number; dy: number }>;
  hero: { assetId: string; fileName: string; width: number; height: number };
  /** Os banners já criados (um por formato). */
  creatives: FormatSource[];
  /** Template de origem, quando ainda existe: dá o enquadramento padrão ao trocar a foto. */
  templateSources: FormatSource[];
}

interface Loaded {
  source: FormatSource;
  doc: ProjectDocument;
}

const SLOT_USED = (slots: string[], slot: string) => slots.includes(slot);

type HeroPick = { file: File; url: string; width: number; height: number } | null;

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
  mode: 'new' | 'edit';
  /** Só no modo novo: os templates completos para escolher e o filtro de mídia. */
  choices?: TemplateChoices;
  media?: 'divulgacao' | 'avulsa' | null;
  initialChoice?: string;
  edit?: EditTarget;
  onSubmit(form: FormData): Promise<void>;
  submitLabel: (formats: number) => string;
}

export function CreativeForm({ mode, choices, media, initialChoice, edit, onSubmit, submitLabel }: Props) {
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [choice, setChoice] = useState<string>(initialChoice ?? '');
  const [name, setName] = useState(edit?.name ?? '');
  const [clientId, setClientId] = useState(edit?.clientId ?? '');
  const [logoId, setLogoId] = useState(edit?.logoId ?? '');
  const [subject, setSubject] = useState(edit?.subject ?? '');
  const [headline, setHeadline] = useState(edit?.headline ?? '');
  const [ctaText, setCtaText] = useState(edit?.ctaText ?? '');
  const [hero, setHero] = useState<HeroPick>(null);
  const [heroError, setHeroError] = useState<string | null>(null);
  const [framing, setFraming] = useState<Record<string, Framing>>(edit?.framing ?? {});
  const [move, setMove] = useState<Record<string, { dx: number; dy: number }>>(edit?.ctaMove ?? {});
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

  // ----- template escolhido (modo novo) -----
  const options = useMemo(() => {
    const list: { value: string; label: string }[] = [];
    if (media !== 'avulsa') for (const p of choices?.packs ?? []) list.push({ value: `pack:${p.id}`, label: `${p.name} (Billboard, Retângulo Médio e Mobile)` });
    if (media !== 'divulgacao') for (const a of choices?.avulsos ?? []) list.push({ value: `avulso:${a.id}`, label: `${a.name} (${a.width}x${a.height})` });
    return list;
  }, [choices, media]);
  useEffect(() => {
    if (mode === 'new' && !choice && options.length === 1) setChoice(options[0]!.value);
  }, [mode, choice, options]);

  const chosenPack = mode === 'new' && choice.startsWith('pack:') ? choices?.packs.find((p) => p.id === choice.slice(5)) : undefined;
  const chosenAvulso = mode === 'new' && choice.startsWith('avulso:') ? choices?.avulsos.find((a) => a.id === choice.slice(7)) : undefined;
  const isAvulsa = mode === 'edit' ? edit!.media === 'avulsa' : !!chosenAvulso;

  const sources: FormatSource[] = useMemo(() => {
    if (mode === 'edit') return edit!.creatives;
    if (chosenPack) return chosenPack.formats.map((f) => ({ formatId: f.formatId, label: f.label, projectId: f.projectId }));
    if (chosenAvulso) return [{ formatId: chosenAvulso.formatId, label: chosenAvulso.formatLabel, projectId: chosenAvulso.id }];
    return [];
  }, [mode, edit, chosenPack, chosenAvulso]);
  const baseDocs = useFormatDocs(sources);
  const templateDocs = useFormatDocs(mode === 'edit' ? edit!.templateSources : []);
  const fonts = useFontsFor(useMemo(() => [...(baseDocs ?? []).map((d) => d.doc), ...(templateDocs ?? []).map((d) => d.doc)], [baseDocs, templateDocs]));

  const usedSlots = useMemo(() => {
    if (mode === 'edit') return ['headline', 'cta-text', 'logo', 'hero-image'];
    return chosenPack ? [...new Set(chosenPack.formats.flatMap((f) => f.slots))] : (chosenAvulso?.slots ?? []);
  }, [mode, chosenPack, chosenAvulso]);

  useEffect(() => {
    if (!tab || !sources.some((s) => s.formatId === tab)) setTab(sources[0]?.formatId ?? '');
  }, [sources, tab]);

  const client = clients.find((c) => c.id === clientId);
  const logo = client?.logos.find((l) => l.id === logoId);
  useEffect(() => {
    // Ao trocar de cliente, o logotipo passa a ser o primeiro dele.
    if (mode === 'new' && client && !client.logos.some((l) => l.id === logoId)) setLogoId(client.logos[0]?.id ?? '');
  }, [mode, client, logoId]);

  // ----- imagem principal -----
  async function pickHero(file: File | undefined) {
    setHeroError(null);
    if (!file) return setHero(null);
    try {
      const info = await readImage(file);
      if (info.width < HERO_MIN.width || info.height < HERO_MIN.height) {
        URL.revokeObjectURL(info.url);
        setHero(null);
        if (heroInput.current) heroInput.current.value = '';
        return setHeroError(`A imagem tem ${info.width}x${info.height}. O mínimo é ${HERO_MIN.width}x${HERO_MIN.height}.`);
      }
      setHero({ file, ...info });
      setFraming({}); // foto nova: o enquadramento volta ao padrão do template
    } catch (err) {
      setHero(null);
      setHeroError(errorMessage(err));
    }
  }
  const heroDims = hero ?? (mode === 'edit' ? edit!.hero : null);

  // ----- documentos do preview (os mesmos campos e ajustes que o servidor aplica) -----
  const previews = useMemo(() => {
    if (!baseDocs) return null;
    return baseDocs.map(({ source, doc }) => {
      const tpl = templateDocs?.find((t) => t.source.formatId === source.formatId)?.doc ?? null;
      const logoSlot: (SlotImage & { logoId: string }) | null = logo
        ? { logoId: logo.id, assetId: 'logo-local', asset: { kind: 'image', fileName: logo.fileName, mimeType: 'image/png', width: logo.width, height: logo.height, bytes: logo.bytes } }
        : null;
      const heroSlot: SlotImage | null = hero
        ? { assetId: 'hero-local', asset: { kind: 'image', fileName: hero.file.name, mimeType: hero.file.type === 'image/jpeg' ? 'image/jpeg' : hero.file.type === 'image/webp' ? 'image/webp' : 'image/png', width: hero.width, height: hero.height, bytes: hero.file.size } }
        : null;
      const templateLayer = tpl?.layers.find((l) => l.type === 'image' && l.templateSlot === 'hero-image');
      const chosen = framing[source.formatId];
      const heroFraming = chosen ?? (hero && templateLayer && templateLayer.type === 'image' ? framingOf(templateLayer) : hero ? DEFAULT_FRAMING : null);
      const fields: CampaignFields = {
        headline: headline.trim() || null,
        ctaText: ctaText.trim() || null,
        logo: mode === 'edit' && logo?.id === edit!.logoId ? null : logoSlot,
        hero: heroSlot,
        heroFraming,
        // No preview de uma edição o banner já tem o ajuste anterior: aplica-se só a diferença.
        ctaMove: (() => {
          const now = move[source.formatId] ?? { dx: 0, dy: 0 };
          const before = (mode === 'edit' ? edit!.ctaMove[source.formatId] : null) ?? { dx: 0, dy: 0 };
          return { dx: now.dx - before.dx, dy: now.dy - before.dy };
        })(),
      };
      const fit = textFitters(doc, doc, fonts, [], source.label);
      const applied = applyCampaignFields(doc, fields, fit);
      const localAssets: Record<string, string> = {};
      if (hero) localAssets['hero-local'] = hero.url;
      if (logo) localAssets['logo-local'] = logoUrl(logo.id);
      const assetSrc = (id: string) => localAssets[id] ?? (id in doc.assets ? assetUrl(source.projectId, id) : null);
      return { source, doc: applied.doc, assetSrc, usesHero: applied.applied['hero-image'] > 0 || doc.layers.some((l) => l.visible && l.templateSlot === 'hero-image') };
    });
  }, [baseDocs, templateDocs, fonts, headline, ctaText, logo, hero, framing, move, mode, edit]);

  const current = previews?.find((p) => p.source.formatId === tab) ?? null;
  const heroLayer = current?.doc.layers.find((l): l is Extract<Layer, { type: 'image' }> => l.type === 'image' && l.visible && l.templateSlot === 'hero-image') ?? null;
  const heroFraming = heroLayer ? framingOf(heroLayer) : null;
  const quality = heroLayer && heroDims && heroFraming ? heroQuality(heroDims, heroLayer, heroFraming.zoom) : null;

  // Sem sobra em nenhum sentido a foto não tem para onde andar: o usuário precisa saber que é a aproximação que libera o arraste.
  const canPan = (() => {
    if (!heroLayer || !heroDims || !heroFraming) return true;
    const sc = heroScale(heroDims, heroLayer, heroFraming.zoom);
    return heroDims.width * sc - heroLayer.width > 0.5 || heroDims.height * sc - heroLayer.height > 0.5;
  })();

  const ctaLayer = current?.doc.layers.find((l) => l.type === 'button' && l.templateSlot === 'cta-text') ?? null;
  const ctaMoveNow = (current && move[current.source.formatId]) || { dx: 0, dy: 0 };
  const setMoveFor = (formatId: string, m: { dx: number; dy: number }) => setMove((cur) => ({ ...cur, [formatId]: m }));

  const setFramingFor = (formatId: string, f: Framing) => setFraming((cur) => ({ ...cur, [formatId]: f }));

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
    const next = panHeroFocus(heroDims, heroLayer, d.framing, (e.clientX - d.x) / scale, (e.clientY - d.y) / scale);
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
  if (mode === 'new' && !choice) missing.push('o template');
  if (!name.trim()) missing.push('o nome da campanha');
  if (!clientId) missing.push('o cliente');
  if (isAvulsa && !subject.trim()) missing.push('o assunto');
  if (clientId && !logoId) missing.push('o logotipo do cliente');
  if (SLOT_USED(usedSlots, 'headline') && !headline.trim()) missing.push('a chamada');
  if (SLOT_USED(usedSlots, 'cta-text') && !ctaText.trim()) missing.push('o texto do botão');
  if (mode === 'new' && !hero) missing.push('a imagem principal');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (missing.length > 0) return;
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      const payload: Record<string, unknown> =
        mode === 'new'
          ? {
              name,
              clientId,
              ...(chosenPack ? { packId: chosenPack.id } : { templateId: chosenAvulso!.id }),
              ...(isAvulsa ? { subject } : {}),
              headline: headline.trim(),
              ctaText: ctaText.trim(),
              logoId,
              framing,
              ctaMove: move,
            }
          : {
              name,
              ...(isAvulsa ? { subject } : {}),
              headline: headline.trim(),
              ctaText: ctaText.trim(),
              logoId,
              framing,
              ctaMove: move,
            };
      form.set('payload', JSON.stringify(payload));
      if (hero) form.set('hero', hero.file);
      await onSubmit(form);
      if (mode === 'edit') {
        setHero(null);
        if (heroInput.current) heroInput.current.value = '';
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const formatCount = sources.length || (mode === 'edit' ? edit!.creatives.length : 0);

  return (
    <form className="studio" onSubmit={submit}>
      <div className="card studio-form">
        {mode === 'new' && (
          <label>
            Template
            <select value={choice} onChange={(e) => { setChoice(e.target.value); setFraming({}); }} required>
              <option value="">Escolha um template…</option>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {options.length === 0 && choices && (
              <span className="muted small">Ainda não há template completo. Um Designer cria no menu Templates; rascunhos (formatos faltando) não aparecem aqui.</span>
            )}
          </label>
        )}
        {mode === 'new' && !choice ? (
          <p className="muted small">Escolha o template para ver os campos que ele usa.</p>
        ) : (
          <>
            <label>Nome da campanha<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} placeholder="Ex.: Prêmio Melhores do Ano" /></label>
            <label>
              Cliente
              {mode === 'edit' ? (
                <input value={client?.name ?? ''} disabled />
              ) : (
                <select value={clientId} onChange={(e) => setClientId(e.target.value)} required>
                  <option value="">Escolha…</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              )}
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
                    {logoId && <img src={logoUrl(logoId)} alt="" className="logo-pick" />}
                  </span>
                )}
              </label>
            )}
            {SLOT_USED(usedSlots, 'headline') && (
              <label>
                Chamada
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
                Imagem principal
                <input type="file" accept="image/png,image/jpeg,image/webp" ref={heroInput} onChange={(e) => void pickHero(e.target.files?.[0])} />
                <span className="muted small">
                  {hero
                    ? `${hero.file.name} · ${hero.width}x${hero.height}`
                    : mode === 'edit'
                      ? `Atual: ${edit!.hero.fileName} (${edit!.hero.width}x${edit!.hero.height}). Envie outra para trocar: o enquadramento volta ao padrão do template.`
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
                    {p.source.label}
                  </button>
                ))}
              </div>
            )}
            {current && (
              <>
                <div className="studio-stage" style={{ width: displayWidth }}>
                  <BannerFrame doc={current.doc} fonts={fonts} assetSrc={current.assetSrc} displayWidth={displayWidth} playing={playing} debounceMs={90} />
                  {heroLayer && heroFraming && heroDims && !playing && (
                    <div
                      className="hero-drag"
                      title="Arraste para reposicionar a imagem principal"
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
                {ctaLayer && (
                  <div className="framing">
                    <strong className="small">Posição do botão ({current.source.label})</strong>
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
                {heroLayer && heroFraming && heroDims ? (
                  <div className="framing">
                    <strong className="small">Enquadramento da imagem principal ({current.source.label})</strong>
                    <p className="muted small" style={{ margin: '.1rem 0 .4rem' }}>Arraste a imagem no banner para reposicionar e use a aproximação para aumentar. Cada formato tem o seu.</p>
                    <label className="f-inline">
                      Aproximação
                      <input type="range" min={1} max={5} step={0.05} value={heroFraming.zoom} onChange={(e) => setFramingFor(current.source.formatId, { ...heroFraming, zoom: Number(e.target.value) })} />
                      <span className="small">{heroFraming.zoom.toFixed(2).replace('.', ',')}×</span>
                    </label>
                    {!canPan && <p className="muted small" style={{ margin: '.1rem 0' }}>A foto já ocupa toda a área da imagem neste formato e não tem para onde andar. Aumente a aproximação para poder arrastar.</p>}
                    <button type="button" onClick={() => setFramingFor(current.source.formatId, { ...heroFraming, x: 0.5, y: 0.5 })}>Centralizar</button>
                    {quality?.warn && (
                      <p className="warn small" style={{ margin: '.4rem 0 0' }}>
                        ⚠ A imagem está ampliada {quality.scale.toFixed(1).replace('.', ',')}× sobre o tamanho original e pode perder nitidez. Use uma imagem maior ou diminua a aproximação.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="muted small">{heroLayer ? 'Envie a imagem principal para ajustar o enquadramento.' : 'Este formato não usa a imagem principal.'}</p>
                )}
              </>
            )}
          </>
        )}
      </div>
    </form>
  );
}

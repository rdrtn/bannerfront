import {
  adaptClipToFormat,
  clearAnimations,
  copyLayers,
  duplicateToSlides,
  hasAnimation,
  layerAssetIds,
  CTA_SAMPLE,
  defaultHeadlineFontSize,
  defaultSlotBox,
  findFormat,
  fitButton,
  HEADLINE_SAMPLE,
  layoutText,
  PLACEHOLDER_FILES,
  templateStatus,
  resolveAnchor,
  applyStyle,
  extractStyle,
  findInstancesOfMany,
  isLayerActiveAt,
  moveLayersRelative,
  normalizeSlides,
  pasteLayers,
  projectPassDurationMs,
  shiftLayers,
  slideAt,
  type ClipItem,
  type Layer,
  type StyleClip,
  type ProjectDocument,
  type ShapeModelData,
} from '@bannerfront/shared';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useBlocker, useParams } from 'react-router-dom';
import { CrumbBar, useCrumbs } from '../Breadcrumb';
import { ApiError, api, errorMessage } from '../api';
import { reportClientIssue } from '../debug';
import { useAuth } from '../auth';
import { useDialog, useToast } from '../Feedback';
import { clipStore } from './clipStore';
import { HtmlPanel } from './HtmlPanel';
import { IconPicker } from './IconPicker';
import { ToolIcon, type ToolIconName } from './ToolIcon';
import { loadOutlineFont, useOutlineFonts } from './fonts';
import {
  addSlide,
  duplicateLayer,
  newLayer,
  removeSlide,
  uid,
  updateLayer,
  updateSlide,
} from './ops';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { LeaveDialog } from './LeaveDialog';
import { LogoPicker, type Backdrop } from './LogoPicker';
import { ExportPanel, LayersPanel, MultiPanel, PlaybackBar, ProjectPanel, Timeline, type ExportReportView, type Meta } from './Panels';
import { Properties, type FontOption } from './Properties';
import type { ShapeModelItem } from './ShapeModels';
import { livePackStatus, PackTabs, TemplateStatusPanel, type PackView } from './TemplatePanel';
import { Resizer, useStoredSize } from './Resizer';
import { Stage, type Box } from './Stage';
import { combineLayers, fitBoxToContours, toPathLayer, type ShapeOp } from './vectorOps';
import type { ClientItem, ClientLogo, LogoVariant } from '../pages/Clients';
import { registerDebugContext } from '../debug';
import { useHistory } from './useHistory';

interface ProjectInfo {
  id: string;
  name: string;
  client: string | null;
  subject: string | null;
  media: 'divulgacao' | 'avulsa';
  kind: 'basic' | 'advanced';
  formatId?: string;
  isTemplate?: boolean;
  campaignId?: string | null;
  packId?: string | null;
  /** Template avulso marcado como "sem imagem de chamada" (nos pacotes vale o do pacote). */
  noHero?: boolean;
  version: number;
  createdAt?: string;
  updatedAt?: string;
  /** Nome de quem criou / de quem alterou por último (vazio se o usuário não existe mais). */
  createdBy?: string | null;
  updatedBy?: string | null;
}

interface Loaded {
  project: ProjectInfo;
  document: ProjectDocument;
  fonts: FontOption[];
  /** Pacote a que o template pertence (só templates de divulgação). */
  pack: PackView | null;
}

export function Editor() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    Promise.all([
      api<{ project: ProjectInfo; document: ProjectDocument }>('GET', `/api/projects/${id}`),
      api<{ fonts: FontOption[] }>('GET', '/api/fonts'),
    ])
      .then(async ([p, f]) => {
        const pack = p.project.packId ? (await api<{ pack: PackView }>('GET', `/api/template-packs/${p.project.packId}`)).pack : null;
        if (!cancelled) setData({ project: p.project, document: normalizeSlides(p.document), fonts: f.fonts, pack });
      })
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (error) {
    return (
      <div className="center">
        <div className="card">
          <p className="error">{error}</p>
          <Link to="/animacoes">← Voltar às animações</Link>
        </div>
      </div>
    );
  }
  if (!data) return <div className="center muted">Carregando projeto…</div>;
  if (data.project.kind !== 'basic') {
    return (
      <div className="center">
        <div className="card">
          <p>O editor do Modo Avançado ainda não existe.</p>
          <Link to="/animacoes">← Voltar às animações</Link>
        </div>
      </div>
    );
  }
  return <EditorInner key={data.project.id} {...data} />;
}

function EditorInner({ project, document: initial, fonts: fontList, pack }: Loaded) {
  const { can, preferences, user } = useAuth();
  const dialog = useDialog();
  const toast = useToast();
  const readOnly = !can('projects:write');
  const h = useHistory<ProjectDocument>(initial);
  const doc = h.doc;

  const [meta, setMeta] = useState<Meta>({ name: project.name, client: project.client ?? '', subject: project.subject ?? '' });
  const [saved, setSaved] = useState({ version: project.version, doc: initial, meta });
  /** Criação e última modificação (a última muda a cada salvamento). */
  const [history, setHistory] = useState({
    createdAt: project.createdAt ?? null,
    createdBy: project.createdBy ?? null,
    updatedAt: project.updatedAt ?? null,
    updatedBy: project.updatedBy ?? null,
  });
  const dirty = doc !== saved.doc || meta.name !== saved.meta.name || meta.client !== saved.meta.client || meta.subject !== saved.meta.subject;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  /** Vetor em edição de nós. */
  const [nodeEditId, setNodeEditId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; empty?: boolean } | null>(null);
  const [pickingLogo, setPickingLogo] = useState(false);
  const [pickingProgram, setPickingProgram] = useState(false);
  const [pickingIcon, setPickingIcon] = useState(false);

  // ----- modelos de forma (compartilhados pela equipe) -----
  const [shapeModels, setShapeModels] = useState<ShapeModelItem[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    api<{ models: ShapeModelItem[] }>('GET', '/api/shape-models')
      .then((r) => !cancelled && setShapeModels(r.models))
      .catch(() => !cancelled && setShapeModels([]));
    return () => {
      cancelled = true;
    };
  }, []);
  const saveShapeModel = async (name: string, data: ShapeModelData): Promise<boolean> => {
    try {
      const r = await api<{ model: ShapeModelItem }>('POST', '/api/shape-models', { name, data });
      setShapeModels((list) => [...(list ?? []), r.model].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')));
      toast(`Modelo “${r.model.name}” salvo.`, 'ok');
      return true;
    } catch (err) {
      toast(errorMessage(err), 'error');
      return false;
    }
  };
  const deleteShapeModel = async (model: ShapeModelItem) => {
    const ok = await dialog.confirm({
      title: 'Excluir modelo',
      message: `Excluir o modelo “${model.name}” para toda a equipe? As formas que já o usam não mudam.`,
      confirmLabel: 'Excluir modelo',
      danger: true,
    });
    if (!ok) return;
    try {
      await api('DELETE', `/api/shape-models/${model.id}`);
      setShapeModels((list) => (list ?? []).filter((m) => m.id !== model.id));
      toast('Modelo excluído.', 'ok');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };
  // A cópia mora fora do editor (clipStore): vale ao trocar de formato do pacote e entre abas do navegador.
  const layerClip = useSyncExternalStore(clipStore.subscribe, clipStore.getLayers);
  const clip: ClipItem[] = layerClip?.items ?? [];
  /** Estilo copiado ("Copiar estilo" / "Copiar estilo e animação"). */
  const storedStyle = useSyncExternalStore(clipStore.subscribe, clipStore.getStyle);
  const styleClip: StyleClip | null = storedStyle?.clip ?? null;
  /** Posição, tamanho e rotação copiados. */
  const geometryClip = useSyncExternalStore(clipStore.subscribe, clipStore.getGeometry);
  /** O que foi copiado veio de outro formato (outro projeto)? */
  const clipIsForeign = !!layerClip && layerClip.source.projectId !== project.id;
  const clipDiffersInSize = !!layerClip && (layerClip.source.width !== doc.canvas.width || layerClip.source.height !== doc.canvas.height);
  /** Camada com o nome em edição na linha do tempo. */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const pasteCount = useRef(0);
  const [currentSlideId, setCurrentSlideId] = useState<string | null>(initial.slides[0]?.id ?? null);
  // Debug: o que ajuda a reproduzir um erro do editor (lido só quando um erro é reportado).
  const debugState = useRef<Record<string, unknown>>({});
  debugState.current = {
    projectId: project.id,
    projectName: project.name,
    formatId: doc.formatId,
    canvas: `${doc.canvas.width}x${doc.canvas.height}`,
    currentSlideId,
    slides: doc.slides.length,
    layers: doc.layers.length,
    selectedIds,
    selectedLayers: doc.layers.filter((l) => selectedIds.includes(l.id)).slice(0, 3),
  };
  useEffect(() => registerDebugContext('editor', () => debugState.current), []);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoomMode, setZoomMode] = useState<'fit' | number>('fit');
  const [tab, setTab] = useState<'project' | 'layer' | 'export' | 'html'>('project');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string; conflict?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState<ExportReportView | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // ----- larguras dos painéis laterais (guardadas no navegador) -----
  const [leftW, setLeftW, resetLeftW] = useStoredSize('left');
  const [rightW, setRightW, resetRightW] = useStoredSize('right');
  const left = leftW ?? 250;
  const right = rightW ?? 320;

  const outlineFonts = useOutlineFonts(doc);
  const isTemplate = !!project.isTemplate;
  // Situação do template ao vivo (o que está na tela, mesmo sem salvar): campos obrigatórios e se o texto de exemplo cabe.
  const liveStatus = useMemo(() => (isTemplate ? templateStatus(doc, outlineFonts) : null), [isTemplate, doc, outlineFonts]);
  /** "Este template não usa imagem de chamada": vale para o pacote inteiro (divulgação) ou para o template avulso. Salvo na hora, fora do histórico do editor. */
  const [noHero, setNoHeroState] = useState<boolean>(pack ? (pack.noHero ?? false) : (project.noHero ?? false));
  const [noHeroBusy, setNoHeroBusy] = useState(false);
  const packLabel = pack && liveStatus ? livePackStatus(pack, project.id, liveStatus, noHero).label : null;
  async function setNoHero(value: boolean): Promise<void> {
    setNoHeroBusy(true);
    try {
      await api('PUT', pack ? `/api/template-packs/${pack.id}/options` : `/api/templates/${project.id}/options`, { noHero: value });
      setNoHeroState(value);
      toast(value ? 'Marcado: este template não usa imagem de chamada.' : 'Desmarcado: o template volta a exigir a imagem de chamada.', 'ok');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setNoHeroBusy(false);
    }
  }
  const passMs = projectPassDurationMs(doc);
  const selectedLayers = doc.layers.filter((l) => selectedIds.includes(l.id));
  const selected = selectedLayers.length === 1 ? selectedLayers[0]! : null;
  const fileInput = useRef<HTMLInputElement>(null);
  /** Seletor de arquivo do "Trocar imagem…" do botão direito; guarda a camada alvo. */
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);

  // ----- encaixe do palco na área disponível -----
  const area = useRef<HTMLDivElement>(null);
  const [areaSize, setAreaSize] = useState({ width: 800, height: 400 });
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAreaSize({ width: el.clientWidth - 40, height: el.clientHeight - 40 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Arredonda para baixo (3 casas): o palco nunca passa por sobra de ponto flutuante da área disponível.
  const fitZoom = Math.floor(Math.max(0.1, Math.min(3, areaSize.width / doc.canvas.width, areaSize.height / doc.canvas.height)) * 1000) / 1000;
  const zoom = zoomMode === 'fit' ? fitZoom : zoomMode;

  // Se o encaixe começar a oscilar (o palco "tremer"), registra no Debug com as medidas para diagnosticar.
  const fitFlips = useRef<number[]>([]);
  useEffect(() => {
    if (zoomMode !== 'fit') return;
    const now = Date.now();
    fitFlips.current = [...fitFlips.current.filter((t) => now - t < 1500), now];
    if (fitFlips.current.length < 8) return;
    const el = area.current;
    reportClientIssue(
      'warn',
      `Palco do editor oscilando: o zoom de encaixe mudou ${fitFlips.current.length} vezes em 1,5 s (agora ${Math.round(fitZoom * 100)}%). ` +
        `Área ${el?.clientWidth}x${el?.clientHeight}, rolagem ${el?.scrollWidth}x${el?.scrollHeight}, janela ${window.innerWidth}x${window.innerHeight} (DPR ${window.devicePixelRatio}), ` +
        `painéis ${left}px / ${right}px, tela ${doc.canvas.width}x${doc.canvas.height}.`,
    );
  }, [fitZoom, zoomMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // ----- edição -----
  const edit = useCallback((fn: (d: ProjectDocument) => ProjectDocument, coalesce?: string) => h.set(fn, coalesce), [h.set]);

  /** Um instante em que a camada está parada na tela (depois da entrada, antes da saída). */
  const restingTime = (layer: Layer): number => {
    const from = layer.timing.startMs + (layer.enter ? layer.enter.delayMs + layer.enter.durationMs : 0);
    const to = layer.timing.endMs - (layer.exit ? layer.exit.durationMs : 0);
    if (to <= from) return Math.round((layer.timing.startMs + layer.timing.endMs) / 2);
    return time >= from && time <= to ? time : Math.round((from + to) / 2);
  };

  /** Seleciona uma camada (ou, com `additive`, inclui/tira da seleção). `null` limpa. */
  const select = (id: string | null, additive = false, jump = true) => {
    setEditingId(null);
    if (!id) {
      setSelectedIds([]);
      return;
    }
    const layer = doc.layers.find((l) => l.id === id);
    if (additive) {
      setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    } else {
      setSelectedIds([id]);
      if (layer) {
        if (layer.slideId) setCurrentSlideId(layer.slideId);
        if (jump && !isLayerActiveAt(layer, time)) {
          setPlaying(false);
          setTime(restingTime(layer));
        }
      }
    }
    setTab('layer');
  };

  /** Fonte padrão por tipo: chamada e botão pedem peso forte; texto comum, o mais próximo do normal (400). */
  const firstFont = (heavy = false): FontOption | undefined => {
    const upright = fontList.filter((f) => !f.italic);
    const pool = upright.length > 0 ? upright : fontList;
    if (heavy) return [...pool].filter((f) => f.weight >= 600).sort((a, b) => a.weight - b.weight)[0] ?? pool[0];
    return [...pool].sort((a, b) => Math.abs(a.weight - 400) - Math.abs(b.weight - 400))[0];
  };

  const needFont = (): boolean => {
    if (fontList.length > 0) return true;
    setMessage({ kind: 'error', text: 'Cadastre ao menos uma fonte (menu Fontes) antes de criar textos e botões.' });
    return false;
  };

  const placeLayer = (layer: Layer) => {
    edit((d) => ({ ...d, layers: [...d.layers, layer] }));
    setPlaying(false);
    setEditingId(null);
    setSelectedIds([layer.id]);
    setTime(restingTime(layer));
    setTab('layer');
  };

  const addLayer = (kind: 'text' | 'headline' | 'button' | 'shape') => {
    if (kind !== 'shape' && !needFont()) return;
    const type = kind === 'headline' ? 'text' : kind;
    let layer = newLayer(doc, { type, slideId: currentSlideId, fontId: firstFont(kind === 'headline' || kind === 'button')?.id });
    if (kind === 'button' && layer.type === 'button') layer = { ...layer, fontWeight: firstFont(true)?.weight ?? 700 };
    if (kind === 'text' && layer.type === 'text') layer = { ...layer, fontWeight: firstFont()?.weight ?? 400 };
    if (kind === 'headline' && layer.type === 'text') {
      const { width: cw, height: ch } = doc.canvas;
      const w = Math.min(cw - 20, Math.max(160, Math.round(cw * 0.5)));
      const size = defaultHeadlineFontSize(ch);
      const hasHeadline = doc.layers.some((l) => l.templateSlot === 'headline');
      layer = {
        ...layer,
        name: hasHeadline ? `Texto de Chamada ${doc.layers.filter((l) => l.name.startsWith('Texto de Chamada')).length + 1}` : 'Texto de Chamada',
        text: 'Sua chamada aqui',
        fontSize: size,
        fontWeight: firstFont(true)?.weight ?? 700,
        width: w,
        height: Math.min(ch - 10, Math.round(size * 1.2 * 2)),
        x: Math.round((cw - w) / 2),
        templateSlot: hasHeadline ? null : 'headline',
      };
    }
    placeLayer(layer);
  };

  // ----- campos do template (cada botão já insere a camada marcada como campo) -----

  /** Largura e posição de um botão que acompanha o texto, com a fonte já carregada. */
  const fitButtonLayer = (layer: Extract<Layer, { type: 'button' }>, label: string, font = outlineFonts[layer.fontId]) =>
    font ? fitButton(layer, font, label, doc.canvas.width, resolveAnchor(layer, doc.layers)) : null;

  /** Junta uma alteração ao botão e, se a largura acompanha o texto, refaz largura e posição. */
  const withButtonFit = (layer: Layer, patch: Record<string, unknown>): Record<string, unknown> => {
    if (layer.type !== 'button') return patch;
    const next = { ...layer, ...patch } as Extract<Layer, { type: 'button' }>;
    // Com a largura acompanhando o texto, a largura digitada é ignorada (ela é sempre a do texto).
    if (next.autoWidth && 'width' in patch && !('autoWidth' in patch)) {
      const { width: _ignored, ...rest } = patch;
      return withButtonFit(layer, { ...rest, label: next.label });
    }
    if (!next.autoWidth || !('label' in patch || 'fontSize' in patch || 'paddingX' in patch || 'fontId' in patch || 'autoWidth' in patch || 'anchor' in patch)) return patch;
    const fit = fitButtonLayer(next, next.label);
    return fit ? { ...patch, ...fit } : patch;
  };

  /** Envia ao projeto o placeholder embutido no sistema (uma vez só por template). */
  async function placeholderAsset(which: 'logo' | 'hero-image'): Promise<{ assetId: string; asset: ProjectDocument['assets'][string] }> {
    const file = PLACEHOLDER_FILES[which];
    const existing = Object.entries(doc.assets).find(([, a]) => a.fileName === file.fileName);
    if (existing) return { assetId: existing[0], asset: existing[1] };
    const blob = await fetch(file.url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error('Não foi possível carregar o placeholder.'))));
    const form = new FormData();
    form.append('file', new File([blob], file.fileName, { type: blob.type }));
    const r = await api<{ assetId: string; asset: ProjectDocument['assets'][string] }>('POST', `/api/projects/${project.id}/assets`, form);
    return r;
  }

  const addField = async (slot: 'headline' | 'cta-text' | 'logo' | 'hero-image') => {
    setMessage(null);
    if (slot === 'hero-image' && noHero) {
      const ok = await dialog.confirm({
        title: 'Template sem imagem de chamada',
        message: 'Este template está marcado como "não usa imagem de chamada". Para inserir o campo é preciso desmarcar essa opção. Desmarcar e inserir?',
        confirmLabel: 'Desmarcar e inserir',
      });
      if (!ok) return;
      await setNoHero(false);
    }
    const { width: cw, height: ch } = doc.canvas;
    try {
      if (slot === 'logo' || slot === 'hero-image') {
        const ph = await placeholderAsset(slot);
        const box = defaultSlotBox(slot, doc.canvas);
        const base = newLayer(doc, { type: 'image', slideId: currentSlideId, assetId: ph.assetId, asset: ph.asset });
        const layer = {
          ...base,
          ...box,
          name: slot === 'logo' ? 'Logotipo' : 'Imagem de Chamada',
          fit: slot === 'logo' ? 'contain' : 'cover',
          templateSlot: slot,
        } as Layer;
        edit((d) => ({ ...d, assets: { ...d.assets, [ph.assetId]: ph.asset } }));
        placeLayer(layer);
        return;
      }
      if (!needFont()) return;
      const heavy = firstFont(true);
      const fontId = heavy?.id ?? '';
      const font = fontId ? await loadOutlineFont(fontId) : null;
      if (slot === 'headline') {
        // Caixa do tamanho certo para o texto de exemplo de 80 caracteres: se couber, qualquer chamada do formulário cabe.
        const w = Math.min(cw - 20, Math.max(160, Math.round(cw * 0.5)));
        let size = defaultHeadlineFontSize(ch);
        let height = Math.min(ch - 10, Math.round(size * 1.2 * 2));
        if (font) {
          for (; size >= 6; size -= 1) {
            height = Math.ceil(layoutText(font, HEADLINE_SAMPLE, w, { fontSize: size, lineHeight: 1.2, letterSpacing: 0, align: 'left' }).height);
            if (height <= ch - 6) break;
          }
        }
        const base = newLayer(doc, { type: 'text', slideId: currentSlideId, fontId });
        placeLayer({
          ...base,
          name: 'Texto de Chamada',
          text: HEADLINE_SAMPLE,
          fontSize: size,
          fontWeight: heavy?.weight ?? 700,
          width: w,
          height: Math.max(1, Math.min(ch - 6, height)),
          x: Math.round((cw - w) / 2),
          y: Math.max(0, Math.round((ch - height) / 2)),
          templateSlot: 'headline',
        } as Layer);
        return;
      }
      // Botão CTA: largura acompanha o texto, presa à borda da chamada; o exemplo tem 20 caracteres.
      const size = Math.max(10, Math.round(ch * 0.07));
      const base = newLayer(doc, { type: 'button', slideId: currentSlideId, fontId });
      let layer = {
        ...base,
        name: 'Botão CTA',
        label: CTA_SAMPLE,
        fontSize: size,
        fontWeight: heavy?.weight ?? 700,
        height: Math.round(size * 2.4),
        y: Math.max(0, ch - Math.round(size * 2.4) - Math.round(ch * 0.08)),
        autoWidth: true,
        paddingX: 16,
        templateSlot: 'cta-text',
      } as Extract<Layer, { type: 'button' }>;
      // Posição inicial: no mesmo X da chamada do formato (se houver); sem chamada, centrado no banner.
      const headline = doc.layers.find((l) => l.type === 'text' && l.templateSlot === 'headline' && l.visible);
      const align = headline?.type === 'text' ? headline.align : 'left';
      const where: 'left' | 'center' | 'right' = !headline ? 'center' : align === 'center' ? 'center' : align === 'right' ? 'right' : 'left';
      const fit = font ? fitButton(layer, font, CTA_SAMPLE) : null;
      const bw = fit?.width ?? layer.width;
      let bx = Math.round(cw / 2 - bw / 2);
      if (headline && where === 'left') bx = Math.round(headline.x);
      else if (headline && where === 'right') bx = Math.round(headline.x + headline.width - bw);
      else if (headline) bx = Math.round(headline.x + headline.width / 2 - bw / 2);
      layer = { ...layer, ...(fit ?? {}), x: bx, anchor: where } as typeof layer;
      if (fit && (layer.x < 0 || layer.x + layer.width > cw)) {
        setMessage({ kind: 'error', text: `Com ${CTA_SAMPLE.length} caracteres o botão fica largo demais para este banner. Diminua a fonte ou o espaço lateral.` });
      }
      placeLayer(layer);
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) });
    }
  };

  /** Sobe a imagem que vai dentro da forma e a encaixa na camada (mantém o ajuste se já havia imagem). */
  async function uploadShapeImage(file: File, layerId: string) {
    setMessage(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await api<{ assetId: string; asset: ProjectDocument['assets'][string] }>('POST', `/api/projects/${project.id}/assets`, form);
      edit((d) => ({
        ...d,
        assets: { ...d.assets, [r.assetId]: r.asset },
        layers: d.layers.map((l) =>
          l.id === layerId && l.type === 'shape'
            ? { ...l, image: l.image ? { ...l.image, assetId: r.assetId } : { assetId: r.assetId, fit: 'fill', opacity: 1, zoom: 1, focus: { x: 0.5, y: 0.5 } } }
            : l,
        ),
      }));
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) });
    }
  }

  async function uploadImage(file: File, replaceId?: string) {
    setMessage(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await api<{ assetId: string; asset: ProjectDocument['assets'][string] }>('POST', `/api/projects/${project.id}/assets`, form);
      if (replaceId) {
        const target = doc.layers.find((l) => l.id === replaceId);
        // Mesma imagem em outras telas: mesma imagem de origem ou o mesmo campo do template.
        const others = target && target.type === 'image'
          ? doc.layers.filter(
              (l) =>
                l.type === 'image' &&
                l.id !== replaceId &&
                l.slideId !== target.slideId &&
                (l.assetId === target.assetId || (!!target.templateSlot && l.templateSlot === target.templateSlot)),
            )
          : [];
        const slidesCount = new Set(others.map((l) => l.slideId)).size;
        // Há a mesma imagem em outras telas: pergunta se a troca vale para todas. Cancelar = não troca nada.
        const scope =
          others.length === 0
            ? 'this'
            : await dialog.choose<'all' | 'this'>({
                title: 'Trocar a imagem',
                message: `Esta imagem também aparece em ${slidesCount} outra${slidesCount > 1 ? 's' : ''} tela${slidesCount > 1 ? 's' : ''}. Quer trocar nelas também?`,
                options: [
                  { label: 'Trocar em todas as telas', value: 'all', kind: 'primary' },
                  { label: 'Só nesta camada', value: 'this' },
                ],
              });
        if (scope === null) return;
        const everywhere = scope === 'all';
        const ids = new Set([replaceId, ...(everywhere ? others.map((l) => l.id) : [])]);
        edit((d) => ({
          ...d,
          assets: { ...d.assets, [r.assetId]: r.asset },
          layers: d.layers.map((l) => (ids.has(l.id) ? ({ ...l, assetId: r.assetId } as Layer) : l)),
        }));
      } else {
        const layer = newLayer(doc, { type: 'image', slideId: currentSlideId, assetId: r.assetId, asset: r.asset });
        edit((d) => ({ ...d, assets: { ...d.assets, [r.assetId]: r.asset } }));
        placeLayer(layer);
      }
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) });
    }
  }

  async function insertLogo(logo: ClientLogo, client: ClientItem, variant: LogoVariant = 'color') {
    setPickingLogo(false);
    setMessage(null);
    try {
      const r = await api<{ assetId: string; asset: ProjectDocument['assets'][string] }>('POST', `/api/projects/${project.id}/assets/from-logo`, { logoId: logo.id, variant });
      const base = newLayer(doc, { type: 'image', slideId: currentSlideId, assetId: r.assetId, asset: r.asset });
      const { width: cw, height: ch } = doc.canvas;
      const scale = Math.min(1, (ch * 0.4) / r.asset.height, (cw * 0.3) / r.asset.width);
      const hasLogo = doc.layers.some((l) => l.templateSlot === 'logo');
      const layer: Layer = {
        ...base,
        name: `Logotipo ${client.name}`,
        width: Math.max(1, Math.round(r.asset.width * scale)),
        height: Math.max(1, Math.round(r.asset.height * scale)),
        x: Math.round(cw * 0.03),
        y: Math.round(ch * 0.08),
        templateSlot: hasLogo ? null : 'logo',
      } as Layer;
      edit((d) => ({ ...d, assets: { ...d.assets, [r.assetId]: r.asset } }));
      placeLayer(layer);
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) });
    }
  }

  /** Insere o logotipo de um programa da TV, com (ou sem) uma forma de fundo na mesma camada. */
  async function insertProgram(logo: ClientLogo, program: ClientItem, variant: LogoVariant, backdrop: Backdrop) {
    setPickingProgram(false);
    setMessage(null);
    try {
      const r = await api<{ assetId: string; asset: ProjectDocument['assets'][string] }>('POST', `/api/projects/${project.id}/assets/from-logo`, { logoId: logo.id, variant });
      const base = newLayer(doc, { type: 'image', slideId: currentSlideId, assetId: r.assetId, asset: r.asset });
      const { width: cw, height: ch } = doc.canvas;
      // Mede a caixa inteira (logotipo + margem da forma) a 100% e reduz tudo junto até caber no banner.
      const boxAt = (lw: number, lh: number) => {
        if (!backdrop) return { width: lw, height: lh, padding: 0 };
        const round = backdrop.shape === 'ellipse' || backdrop.shape === 'circle';
        const padding = Math.round(round ? Math.max(lw, lh) * 0.21 : Math.min(lw, lh) * 0.1);
        const side = Math.max(lw, lh) + padding * 2;
        const squareLike = backdrop.shape === 'square' || backdrop.shape === 'circle';
        return { width: squareLike ? side : lw + padding * 2, height: squareLike ? side : lh + padding * 2, padding };
      };
      const full = boxAt(r.asset.width, r.asset.height);
      const scale = Math.min(1, (ch * 0.7) / full.height, (cw * 0.3) / full.width);
      const lw = Math.max(1, Math.round(r.asset.width * scale));
      const lh = Math.max(1, Math.round(r.asset.height * scale));
      const { width, height, padding } = boxAt(lw, lh);
      const layer: Layer = {
        ...base,
        name: /^programa\b/i.test(program.name) ? program.name : `Programa ${program.name}`,
        fit: 'contain',
        width,
        height,
        x: Math.round(cw * 0.03),
        y: Math.round(ch * 0.08),
        templateSlot: null,
        ...(backdrop ? { backdrop: { shape: backdrop.shape, color: backdrop.color, padding } } : {}),
      } as Layer;
      edit((d) => ({ ...d, assets: { ...d.assets, [r.assetId]: r.asset } }));
      placeLayer(layer);
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) });
    }
  }

  const addSlideAction = () => {
    const r = addSlide(doc);
    edit(() => r.doc);
    setCurrentSlideId(r.slideId);
    setTime(doc.slides.reduce((end, sl) => Math.max(end, sl.startMs + sl.durationMs), 0));
  };

  const deleteSlide = async (slideId: string) => {
    const slide = doc.slides.find((sl) => sl.id === slideId);
    const count = doc.layers.filter((l) => l.slideId === slideId).length;
    const ok = await dialog.confirm({
      title: 'Excluir tela',
      message: `Excluir a tela "${slide?.name}"${count ? ` e as ${count} camada(s) dela` : ''}?`,
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    edit((d) => removeSlide(d, slideId));
    setCurrentSlideId(doc.slides.find((sl) => sl.id !== slideId)?.id ?? null);
    setSelectedIds((cur) => cur.filter((id) => doc.layers.find((l) => l.id === id)?.slideId !== slideId));
  };

  const deleteSelected = async () => {
    if (selectedIds.length === 0) return;
    const gone = new Set(selectedIds);
    // Cópias da(s) camada(s) em outras telas: pergunta se também saem.
    const copies = findInstancesOfMany(doc, selectedIds);
    if (copies.length > 0) {
      const slideNames = [...new Set(copies.map((l) => l.slideId))].map((id) => doc.slides.find((sl) => sl.id === id)?.name ?? '?');
      const many = selectedIds.length > 1;
      const choice = await dialog.choose<'one' | 'all'>({
        title: many ? 'Excluir camadas' : 'Excluir camada',
        message: (
          <>
            <p>
              {many ? `As ${selectedIds.length} camadas selecionadas têm` : 'Esta camada tem'} {copies.length} cópia{copies.length > 1 ? 's' : ''} em outras
              telas: {slideNames.join(', ')}.
            </p>
            <p>Excluir só {many ? 'as selecionadas' : 'esta camada'} ou também {copies.length > 1 ? 'as cópias' : 'a cópia'} nas outras telas?</p>
          </>
        ),
        options: [
          { label: many ? 'Só as selecionadas' : 'Só esta camada', value: 'one', kind: 'danger' },
          { label: 'Em todas as telas', value: 'all', kind: 'danger' },
        ],
      });
      if (choice === null) return;
      if (choice === 'all') for (const c of copies) gone.add(c.id);
    }
    edit((d) => ({ ...d, layers: d.layers.filter((l) => !gone.has(l.id)) }));
    setSelectedIds([]);
    setEditingId(null);
  };

  type ShapeLayer = Extract<Layer, { type: 'shape' }>;
  const shapeOf = (id: string): ShapeLayer | null => {
    const l = doc.layers.find((x) => x.id === id);
    return l && l.type === 'shape' ? l : null;
  };

  /** Liga a edição de nós; retângulo, elipse e triângulo viram vetor livre na hora. */
  const enterNodeEdit = (id: string) => {
    const layer = shapeOf(id);
    if (!layer || layer.locked || readOnly) return;
    if (layer.shape !== 'path' || !layer.contours?.length) edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? toPathLayer(l as ShapeLayer) : l)) }));
    setEditingId(null);
    setSelectedIds([id]);
    setTab('layer');
    setNodeEditId(id);
  };

  /** Desliga a edição de nós e ajusta a caixa da camada ao desenho. */
  const exitNodeEdit = () => {
    const id = nodeEditId;
    setNodeEditId(null);
    if (id && shapeOf(id)) edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id && l.type === 'shape' ? fitBoxToContours(l) : l)) }));
  };

  const setContours = (id: string, contours: import('@bannerfront/shared').Contour[], gesture: string) =>
    edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id && l.type === 'shape' ? ({ ...l, contours } as Layer) : l)) }), gesture);

  // Sair da edição de nós quando a seleção muda para outra coisa.
  useEffect(() => {
    if (nodeEditId && !(selectedIds.length === 1 && selectedIds[0] === nodeEditId)) exitNodeEdit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds]);

  const selectedShapes = selectedLayers.filter((l): l is ShapeLayer => l.type === 'shape');
  const canUnite = selectedShapes.length >= 2 && selectedShapes.length === selectedLayers.length;
  const combineSelected = async (op: ShapeOp) => {
    if (!canUnite) return;
    setMessage(null);
    try {
      const united = await combineLayers(selectedShapes, op);
      if (!united) {
        setMessage({
          kind: 'error',
          text:
            op === 'unite'
              ? 'Não foi possível unir essas formas.'
              : op === 'intersect'
                ? 'As formas não se sobrepõem: não sobrou nada da intersecção. Ajuste a posição e tente de novo.'
                : 'Não sobrou nada: a forma de cima cobre tudo o que está abaixo dela. Ajuste e tente de novo.',
        });
        return;
      }
      const ids = new Set(selectedShapes.map((l) => l.id));
      edit((d) => {
        const top = d.layers.reduce((at, l, i) => (ids.has(l.id) ? i : at), -1);
        const kept = d.layers.filter((l) => !ids.has(l.id));
        const insertAt = top - (d.layers.slice(0, top + 1).filter((l) => ids.has(l.id)).length - 1);
        kept.splice(Math.max(0, insertAt), 0, united);
        return { ...d, layers: kept };
      });
      setSelectedIds([united.id]);
      toast(`${op === 'unite' ? 'Formas unidas' : op === 'intersect' ? 'Intersecção feita: ficou só a parte comum às formas' : 'Recorte feito: a forma de cima cortou as de baixo'}. Use Editar nós para ajustar o contorno.`);
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) });
    }
  };

  const duplicateSelected = () => {
    if (selectedIds.length === 0) return;
    let next = doc;
    const created: string[] = [];
    for (const id of selectedIds) {
      const r = duplicateLayer(next, id);
      next = r.doc;
      if (r.newId) created.push(r.newId);
    }
    edit(() => next);
    setSelectedIds(created);
  };

  /** Duplica cada camada selecionada na tela seguinte à dela, no mesmo lugar e com o mesmo tempo relativo. */
  const nextSlideOf = (slideId: string | null) => {
    if (!slideId) return null;
    const ordered = [...doc.slides].sort((a, b) => a.startMs - b.startMs);
    const i = ordered.findIndex((sl) => sl.id === slideId);
    return i >= 0 ? (ordered[i + 1] ?? null) : null;
  };
  const canDuplicateToNext = selectedIds.some((id) => nextSlideOf(doc.layers.find((l) => l.id === id)?.slideId ?? null));
  const duplicateToSlidesOf = (mode: 'next' | 'all') => {
    const r = duplicateToSlides(doc, selectedIds, mode, () => uid('l'));
    if (r.newIds.length === 0) return;
    edit(() => r.doc);
    const first = r.doc.layers.find((l) => l.id === r.newIds[0]);
    if (first?.slideId) setCurrentSlideId(first.slideId);
    setSelectedIds(r.newIds);
    toast(`${r.newIds.length} camada(s) duplicada(s) ${mode === 'next' ? 'na tela seguinte' : 'nas outras telas'}, sem animações.`);
  };
  const duplicateToNextSlide = () => duplicateToSlidesOf('next');
  const hasManySlides = doc.slides.length > 1;
  const canClearAnimations = selectedIds.some((id) => {
    const l = doc.layers.find((x) => x.id === id);
    return !!l && hasAnimation(l);
  });
  const clearSelectedAnimations = () => {
    const count = selectedIds.filter((id) => {
      const l = doc.layers.find((x) => x.id === id);
      return !!l && hasAnimation(l);
    }).length;
    if (count === 0) return;
    edit((d) => clearAnimations(d, selectedIds));
    toast(`Animações removidas de ${count} camada(s).`);
  };

  const copySelected = () => {
    if (selectedIds.length === 0) return;
    const items = copyLayers(doc, selectedIds);
    const assets: ProjectDocument['assets'] = {};
    for (const it of items) {
      for (const id of layerAssetIds(it.layer)) if (doc.assets[id]) assets[id] = doc.assets[id]!;
    }
    clipStore.setLayers({
      items,
      source: { projectId: project.id, name: findFormat(project.formatId)?.label ?? project.name, width: doc.canvas.width, height: doc.canvas.height },
      assets,
    });
    pasteCount.current = 0;
    toast(
      project.packId
        ? `${selectedIds.length} camada(s) copiada(s). Cole aqui ou em outro formato do pacote (Ctrl+V).`
        : `${selectedIds.length} camada(s) copiada(s). Escolha a tela e use Colar (Ctrl+V).`,
    );
  };

  /**
   * Cola na tela escolhida mantendo o tempo; com `atTime`, a partir do ponto vermelho da linha do tempo.
   * Se a cópia veio de outro formato, leva as imagens junto e adapta ao tamanho deste banner:
   * `scale` (padrão) proporcional; `keep` mantém os pixels e só encaixa dentro do banner.
   */
  const paste = async (atTime: boolean, mode: 'scale' | 'keep' = 'scale') => {
    const lc = clipStore.getLayers();
    if (!lc || lc.items.length === 0 || readOnly) return;
    const foreign = lc.source.projectId !== project.id;

    // Imagens que ainda não existem neste projeto: copia os arquivos no servidor.
    const newAssets: ProjectDocument['assets'] = {};
    if (foreign) {
      const need = [...new Set(lc.items.flatMap((c) => layerAssetIds(c.layer).filter((id) => !(id in doc.assets))))];
      if (need.length > 0) {
        try {
          await api('POST', `/api/projects/${project.id}/assets/import`, { fromProjectId: lc.source.projectId, assetIds: need });
        } catch (err) {
          toast(errorMessage(err), 'error');
          return;
        }
        for (const id of need) if (lc.assets[id]) newAssets[id] = lc.assets[id]!;
      }
    }

    const cur = latest.current.doc; // depois do envio das imagens, o documento pode ter mudado
    let items = adaptClipToFormat(lc.items, { width: lc.source.width, height: lc.source.height }, cur.canvas, mode);
    let droppedSlots = 0;
    if (foreign) {
      // Campo do template (chamada, botão, logo…) só pode existir uma vez no formato.
      const taken = new Set(cur.layers.map((l) => l.templateSlot).filter(Boolean));
      items = items.map((it) => {
        if (!it.layer.templateSlot || !taken.has(it.layer.templateSlot)) return it;
        droppedSlots += 1;
        return { ...it, layer: { ...it.layer, templateSlot: null } as Layer };
      });
    }
    pasteCount.current += 1;
    const slideId = atTime ? (slideAt(cur, time)?.id ?? currentSlideId) : currentSlideId;
    const r = pasteLayers(cur, items, {
      slideId,
      atTimeMs: atTime ? Math.round(time) : undefined,
      offsetPx: 10 * pasteCount.current,
      fromOtherProject: foreign,
      makeId: () => uid('l'),
    });
    edit(() => (Object.keys(newAssets).length > 0 ? { ...r.doc, assets: { ...r.doc.assets, ...newAssets } } : r.doc));
    setSelectedIds(r.newIds);
    setTab('layer');
    if (foreign) {
      const sized = lc.source.width !== cur.canvas.width || lc.source.height !== cur.canvas.height;
      toast(
        `${r.newIds.length} camada(s) coladas de ${lc.source.name}` +
          (sized ? (mode === 'scale' ? ', ajustadas ao tamanho deste formato.' : ', no mesmo tamanho em pixels.') : '.') +
          (droppedSlots > 0 ? ` ${droppedSlots} já tinha(m) o campo do template neste formato e ficaram como camada comum.` : ''),
        droppedSlots > 0 ? 'info' : 'ok',
      );
    }
  };

  const moveSelected = (where: 'up' | 'down' | 'top' | 'bottom') => edit((d) => shiftLayers(d, selectedIds, where));
  const reorder = (ids: string[], targetId: string, where: 'above' | 'below') => edit((d) => moveLayersRelative(d, ids, targetId, where));
  const toggleLayers = (ids: string[], field: 'visible' | 'locked') => {
    const targets = doc.layers.filter((l) => ids.includes(l.id));
    const value = !targets.every((l) => l[field]);
    edit((d) => ({ ...d, layers: d.layers.map((l) => (ids.includes(l.id) ? ({ ...l, [field]: value } as Layer) : l)) }));
  };

  const applyBoxes = (boxes: Record<string, Box>, gesture: string) =>
    edit(
      (d) => ({
        ...d,
        layers: d.layers.map((l) => {
          const box = boxes[l.id];
          if (!box) return l;
          const moved = { ...l, ...box } as Layer;
          // Botão com largura acompanhando o texto: arrastar as alças não muda a largura, só a posição.
          if (moved.type === 'button' && moved.autoWidth && box.width !== l.width) {
            const fit = fitButtonLayer(moved, moved.label);
            return fit ? ({ ...moved, ...fit } as Layer) : moved;
          }
          return moved;
        }),
      }),
      gesture,
    );

  const setText = (id: string, text: string) =>
    edit((d) => {
      const layer = d.layers.find((l) => l.id === id);
      return layer ? updateLayer(d, id, layer.type === 'button' ? withButtonFit(layer, { label: text }) : { text }) : d;
    }, `text:${id}`);

  const renameLayer = (id: string, name: string) => {
    setRenamingId(null);
    edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? ({ ...l, name: name.slice(0, 120) } as Layer) : l)) }), `name:${id}`);
  };

  /** Copia o estilo da camada escolhida (com ou sem a animação de entrada e saída). */
  const copyStyle = (withAnimation: boolean) => {
    const source = doc.layers.find((l) => l.id === selectedIds[0]);
    if (!source || selectedIds.length !== 1) return;
    clipStore.setStyle({ clip: extractStyle(source, withAnimation), from: findFormat(project.formatId)?.label ?? project.name });
    toast(withAnimation ? 'Estilo e animação copiados. Selecione outra camada e use Colar estilo.' : 'Estilo copiado. Selecione outra camada e use Colar estilo.');
  };

  /** Aplica o estilo copiado às camadas selecionadas (as travadas ficam como estão). */
  const pasteStyle = () => {
    if (!styleClip || selectedIds.length === 0) return;
    const targets = doc.layers.filter((l) => selectedIds.includes(l.id) && !l.locked);
    if (targets.length === 0) {
      toast('As camadas selecionadas estão travadas.', 'info');
      return;
    }
    const ids = new Set(targets.map((l) => l.id));
    edit((d) => ({ ...d, layers: d.layers.map((l) => (ids.has(l.id) ? applyStyle(l, styleClip) : l)) }));
    toast(`${styleClip.animation ? 'Estilo e animação colados' : 'Estilo colado'} em ${targets.length} camada${targets.length > 1 ? 's' : ''}.`);
  };

  /** Copia posição, tamanho e rotação da camada escolhida. */
  const copyGeometry = () => {
    const source = doc.layers.find((l) => l.id === selectedIds[0]);
    if (!source || selectedIds.length !== 1) return;
    clipStore.setGeometry({
      x: source.x,
      y: source.y,
      width: source.width,
      height: source.height,
      rotation: source.rotation,
      from: findFormat(project.formatId)?.label ?? project.name,
    });
    toast('Posição, tamanho e rotação copiados. Selecione outra camada e use Colar.');
  };

  /** Cola só o que foi pedido (posição, tamanho, rotação ou tudo) nas camadas selecionadas; as travadas ficam como estão. */
  const pasteGeometry = (parts: ('position' | 'size' | 'rotation')[]) => {
    if (!geometryClip || selectedIds.length === 0) return;
    const targets = doc.layers.filter((l) => selectedIds.includes(l.id) && !l.locked);
    if (targets.length === 0) {
      toast('As camadas selecionadas estão travadas.', 'info');
      return;
    }
    const ids = new Set(targets.map((l) => l.id));
    const g = geometryClip;
    edit((d) => ({
      ...d,
      layers: d.layers.map((l) => {
        if (!ids.has(l.id)) return l;
        const patch: Record<string, number> = {};
        if (parts.includes('position')) Object.assign(patch, { x: g.x, y: g.y });
        // Botão com largura automática mantém a largura que o texto pede.
        if (parts.includes('size')) Object.assign(patch, l.type === 'button' && l.autoWidth ? { height: g.height } : { width: g.width, height: g.height });
        if (parts.includes('rotation')) patch.rotation = g.rotation;
        return { ...l, ...patch } as Layer;
      }),
    }));
    const what = parts.length === 3 ? 'Posição, tamanho e rotação colados' : parts.includes('position') ? 'Posição colada' : parts.includes('size') ? 'Tamanho colado' : 'Rotação colada';
    toast(`${what} em ${targets.length} camada${targets.length > 1 ? 's' : ''}.`);
  };

  const openMenu = (id: string, x: number, y: number) => {
    if (readOnly) return;
    if (!selectedIds.includes(id)) {
      setSelectedIds([id]);
      setTab('layer');
    }
    setMenu({ x, y });
  };

  /** Botão direito fora de qualquer camada (tela sem elementos, área em branco): só o que vale sem seleção, ou seja, colar. */
  const openEmptyMenu = (slideId: string | null, x: number, y: number) => {
    if (readOnly) return;
    if (slideId) setCurrentSlideId(slideId);
    setSelectedIds([]);
    setMenu({ x, y, empty: true });
  };

  const emptyMenuItems = (): MenuItem[] => [
    { heading: 'Colar' },
    { label: clipIsForeign ? `Colar de ${layerClip!.source.name}${clipDiffersInSize ? ' (ajustar ao formato)' : ''}` : 'Colar', hint: 'Ctrl+V', disabled: clip.length === 0, onClick: () => void paste(false) },
    { label: 'Colar no ponto vermelho', hint: 'Ctrl+Shift+V', disabled: clip.length === 0, onClick: () => void paste(true) },
    ...(clipIsForeign && clipDiffersInSize
      ? [{ label: 'Colar mantendo o tamanho em pixels', disabled: clip.length === 0, onClick: () => void paste(false, 'keep') }]
      : []),
  ];

  const menuItems = (): MenuItem[] => {
    const ids = selectedIds;
    const targets = doc.layers.filter((l) => ids.includes(l.id));
    const single = targets.length === 1 ? targets[0]! : null;
    return [
      // Camada: ordem, nome, visibilidade e edição específica do tipo.
      { heading: 'Camada' },
      { label: 'Trazer para a frente', onClick: () => moveSelected('top') },
      { label: 'Avançar uma camada', onClick: () => moveSelected('up') },
      { label: 'Recuar uma camada', onClick: () => moveSelected('down') },
      { label: 'Enviar para trás', onClick: () => moveSelected('bottom') },
      ...(single ? [{ label: 'Renomear', onClick: () => setRenamingId(single.id) }] : []),
      ...(single?.type === 'shape' ? [{ label: 'Editar nós', onClick: () => enterNodeEdit(single.id) }] : []),
      ...(canUnite
        ? [
            { label: 'Unir formas', onClick: () => void combineSelected('unite') },
            { label: 'Subtrair (cortar com a de cima)', onClick: () => void combineSelected('subtract') },
            { label: 'Intersecção (só a parte comum)', onClick: () => void combineSelected('intersect') },
          ]
        : []),
      ...(single?.type === 'image'
        ? [{ label: 'Trocar imagem…', onClick: () => { replaceTarget.current = single.id; replaceInput.current?.click(); } }]
        : []),
      { label: targets.every((l) => l.visible) ? 'Ocultar' : 'Mostrar', onClick: () => toggleLayers(ids, 'visible') },
      { label: targets.every((l) => l.locked) ? 'Destravar' : 'Travar', onClick: () => toggleLayers(ids, 'locked') },

      { separator: true },
      { heading: 'Copiar' },
      { label: 'Copiar', hint: 'Ctrl+C', onClick: copySelected },
      { label: 'Duplicar', hint: 'Ctrl+D', onClick: duplicateSelected },
      { label: 'Duplicar para a próxima tela', disabled: !canDuplicateToNext, onClick: duplicateToNextSlide },
      ...(hasManySlides ? [{ label: 'Duplicar para todas as telas', disabled: !selectedIds.some((id) => !!doc.layers.find((l) => l.id === id)?.slideId), onClick: () => duplicateToSlidesOf('all') }] : []),
      { label: 'Copiar estilo', hint: 'Ctrl+Alt+C', disabled: targets.length !== 1, onClick: () => copyStyle(false) },
      { label: 'Copiar estilo e animação', disabled: targets.length !== 1, onClick: () => copyStyle(true) },
      { label: 'Copiar posição, tamanho e rotação', disabled: targets.length !== 1, onClick: copyGeometry },

      { separator: true },
      { heading: 'Colar' },
      { label: clipIsForeign ? `Colar de ${layerClip!.source.name}${clipDiffersInSize ? ' (ajustar ao formato)' : ''}` : 'Colar', hint: 'Ctrl+V', disabled: clip.length === 0, onClick: () => void paste(false) },
      ...(clipIsForeign && clipDiffersInSize
        ? [{ label: 'Colar mantendo o tamanho em pixels', disabled: clip.length === 0, onClick: () => void paste(false, 'keep') }]
        : []),
      {
        label: styleClip?.animation ? 'Colar estilo e animação' : 'Colar estilo',
        hint: 'Ctrl+Alt+V',
        disabled: !styleClip,
        onClick: pasteStyle,
      },
      { label: 'Colar posição, tamanho e rotação', disabled: !geometryClip, onClick: () => pasteGeometry(['position', 'size', 'rotation']) },
      { label: 'Colar só a posição', disabled: !geometryClip, onClick: () => pasteGeometry(['position']) },
      { label: 'Colar só o tamanho', disabled: !geometryClip, onClick: () => pasteGeometry(['size']) },
      { label: 'Colar só a rotação', disabled: !geometryClip, onClick: () => pasteGeometry(['rotation']) },

      { separator: true },
      { heading: 'Excluir' },
      { label: 'Limpar animações', disabled: !canClearAnimations, onClick: clearSelectedAnimations },
      { label: 'Excluir', hint: 'Del', danger: true, onClick: deleteSelected },
    ];
  };

  // Caminho de navegação pelo tipo do projeto: template, criativo de campanha ou projeto comum.
  const [campaignName, setCampaignName] = useState<string | null>(null);
  useEffect(() => {
    if (!project.campaignId) return;
    api<{ campaign: { name: string } }>('GET', `/api/campaigns/${project.campaignId}`)
      .then((r) => setCampaignName(r.campaign.name))
      .catch(() => setCampaignName(null));
  }, [project.campaignId]);
  const formatLabel = findFormat(project.formatId)?.label ?? 'Criativo';
  useCrumbs(
    project.isTemplate
      ? pack
        ? [{ label: 'Templates', to: '/templates' }, { label: pack.name }, { label: formatLabel }]
        : [{ label: 'Templates', to: '/templates' }, { label: meta.name }]
      : project.campaignId
        ? [{ label: 'Criativos Rápidos', to: '/criativos-rapidos' }, { label: campaignName ?? 'Campanha', to: `/criativos-rapidos/${project.campaignId}` }, { label: formatLabel }]
        : [{ label: 'Animações', to: '/animacoes' }, { label: meta.name }],
  );

  // ----- salvar -----
  const savingRef = useRef(false);
  const conflictRef = useRef(false);
  /** Estado que o salvamento automático já tentou e falhou: não repete até algo mudar. */
  const autoFailRef = useRef<{ doc: ProjectDocument; meta: Meta } | null>(null);
  const [lastSave, setLastSave] = useState<{ at: Date; auto: boolean } | null>(null);

  const save = useCallback(async (opts?: { auto?: boolean }): Promise<boolean> => {
    const auto = !!opts?.auto;
    if (readOnly || savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    if (!auto) setMessage(null);
    const fail = (text: string, conflict = false) => {
      if (auto) autoFailRef.current = { doc, meta };
      setMessage({ kind: 'error', conflict, text: auto && !conflict ? `Falha no salvamento automático: ${text}` : text });
    };
    try {
      const r = await api<{ project: { version: number; updatedAt?: string; updatedBy?: string | null } }>('PUT', `/api/projects/${project.id}`, {
        // Nome de formato de pacote vem do pacote; cliente e assunto não existem em template.
        ...(pack ? {} : { name: meta.name }),
        ...(isTemplate ? {} : { client: meta.client }),
        ...(project.media === 'avulsa' && !isTemplate ? { subject: meta.subject } : {}),
        version: saved.version,
        document: doc,
      });
      setSaved({ version: r.project.version, doc, meta });
      if (r.project.updatedAt) setHistory((h0) => ({ ...h0, updatedAt: r.project.updatedAt ?? h0.updatedAt, updatedBy: r.project.updatedBy ?? h0.updatedBy }));
      autoFailRef.current = null;
      setLastSave({ at: new Date(), auto });
      if (!auto) toast('Projeto salvo.');
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        conflictRef.current = true;
        fail('Este projeto foi alterado por outra pessoa. Recarregue a página para ver a versão atual (suas alterações não salvas serão perdidas).', true);
      } else if (err instanceof ApiError && err.status === 422) {
        const detail = (err.body as { issues?: { message: string }[]; details?: string } | null);
        fail([err.message, ...(detail?.issues?.map((i) => i.message) ?? []), detail?.details].filter(Boolean).join(' '));
      } else {
        fail(errorMessage(err));
      }
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [readOnly, project.id, project.media, isTemplate, pack, meta, saved.version, doc, toast]);

  // Salvamento automático: a cada N minutos (preferência do usuário; 0 desliga), só se houver o que salvar.
  const autosaveMinutes = readOnly ? 0 : preferences.autosaveMinutes;
  const latest = useRef({ dirty, doc, meta, save });
  latest.current = { dirty, doc, meta, save };
  useEffect(() => {
    if (!autosaveMinutes) return;
    const timer = window.setInterval(() => {
      const cur = latest.current;
      const failed = autoFailRef.current;
      if (!cur.dirty || conflictRef.current || (failed && failed.doc === cur.doc && failed.meta === cur.meta)) return;
      void cur.save({ auto: true });
    }, autosaveMinutes * 60_000);
    return () => window.clearInterval(timer);
  }, [autosaveMinutes]);

  // Sair do projeto com alterações não salvas: links, breadcrumb, Voltar do navegador.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !readOnly && currentLocation.pathname !== nextLocation.pathname);
  const [leaving, setLeaving] = useState(false);
  const saveAndLeave = async () => {
    setLeaving(true);
    const ok = await save();
    setLeaving(false);
    if (ok) blocker.proceed?.();
    else blocker.reset?.();
  };

  const checkExport = async () => {
    setReportBusy(true);
    setReportError(null);
    try {
      if (dirty && !(await save())) {
        setReportError('Não foi possível salvar antes de conferir.');
        return;
      }
      const r = await api<{ report: ExportReportView }>('GET', `/api/projects/${project.id}/export/report`);
      setReport(r.report);
    } catch (err) {
      setReportError(errorMessage(err));
    } finally {
      setReportBusy(false);
    }
  };

  /** Reproduzir/pausar; se a animação já chegou ao fim, recomeça do zero. */
  const togglePlay = () => {
    if (!playing && passMs > 0 && time >= passMs - 50) setTime(0);
    setPlaying((p) => !p);
  };

  // ----- teclado -----
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const target = e.target as HTMLElement;
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) && !(target as HTMLInputElement).readOnly;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 's') {
      e.preventDefault();
      void save();
      return;
    }
    if (target.closest('.modal, .color-pop')) return; // janelas abertas (confirmações, ícones, logotipos) cuidam das próprias teclas
    if ((e.key === ' ' || e.code === 'Space') && !mod && !e.altKey && !e.shiftKey) {
      // Barra de espaço reproduz/pausa. Fica de fora: campos de texto e listas, edição de texto no palco e janelas abertas.
      const input = target as HTMLInputElement;
      const textEntry =
        target.isContentEditable ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        (target.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes(input.type));
      if (textEntry || pickingLogo || pickingProgram || pickingIcon || editingId || target.closest('.modal, .color-pop')) return;
      e.preventDefault();
      if (e.repeat) return;
      // Botão, caixa de marcação ou barra de tempo com foco: tira o foco para o espaço não acionar o controle também.
      if (['BUTTON', 'SUMMARY', 'INPUT'].includes(target.tagName)) target.blur();
      togglePlay();
      return;
    }
    if (typing || pickingLogo || pickingProgram || pickingIcon) return;
    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) h.redo();
      else h.undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      h.redo();
    } else if (readOnly) {
      return;
    } else if (mod && key === 'a') {
      e.preventDefault();
      setSelectedIds(doc.layers.filter((l) => l.visible).map((l) => l.id));
      setTab('layer');
    } else if (mod && e.altKey && e.code === 'KeyC' && selectedIds.length === 1) {
      e.preventDefault();
      copyStyle(false);
    } else if (mod && e.altKey && e.code === 'KeyV' && styleClip) {
      e.preventDefault();
      pasteStyle();
    } else if (mod && key === 'c' && selectedIds.length > 0) {
      e.preventDefault();
      copySelected();
    } else if (mod && key === 'v') {
      e.preventDefault();
      void paste(e.shiftKey);
    } else if (mod && key === 'd' && selectedIds.length > 0) {
      e.preventDefault();
      duplicateSelected();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0) {
      e.preventDefault();
      deleteSelected();
    } else if (e.key === 'Enter' && selected && (selected.type === 'text' || selected.type === 'button') && !selected.locked) {
      e.preventDefault();
      setEditingId(selected.id);
    } else if (e.key === 'Escape') {
      setSelectedIds([]);
    } else if (e.key.startsWith('Arrow') && selectedLayers.some((l) => !l.locked)) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const ids = selectedLayers.filter((l) => !l.locked).map((l) => l.id);
      edit(
        (d) => ({ ...d, layers: d.layers.map((l) => (ids.includes(l.id) ? ({ ...l, x: l.x + dx, y: l.y + dy } as Layer) : l)) }),
        `nudge:${ids.join(',')}`,
      );
    }
  };
  useEffect(() => {
    const fn = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const fn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', fn);
    return () => window.removeEventListener('beforeunload', fn);
  }, [dirty]);

  const onWarnings = useCallback((w: string[]) => setWarnings((cur) => (cur.join('\n') === w.join('\n') ? cur : w)), []);

  return (
    <div className="editor page-fade">
      <CrumbBar />
      <header className="ed-top">
        <strong className="ed-title">{meta.name}</strong>
        <span
          className={`muted small status${dirty ? ' dirty' : ''}`}
          title={autosaveMinutes ? `Salvamento automático a cada ${autosaveMinutes} min (mude em Sistema > Preferências).` : 'Salvamento automático desligado (ligue em Sistema > Preferências).'}
        >
          {readOnly
            ? 'Somente leitura'
            : dirty
              ? 'Alterações não salvas'
              : lastSave?.auto
                ? `Salvo automaticamente às ${lastSave.at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                : 'Salvo'}
        </span>
        <div className="spacer" />
        {!readOnly && (
          <>
            <button disabled={!h.canUndo} onClick={h.undo} title="Desfazer (Ctrl+Z)">↶ Desfazer</button>
            <button disabled={!h.canRedo} onClick={h.redo} title="Refazer (Ctrl+Y)">↷ Refazer</button>
          </>
        )}
        <select value={zoomMode === 'fit' ? 'fit' : String(zoomMode)} onChange={(e) => setZoomMode(e.target.value === 'fit' ? 'fit' : Number(e.target.value))} title="Zoom">
          <option value="fit">Ajustar ({Math.round(fitZoom * 100)}%)</option>
          <option value="0.5">50%</option>
          <option value="1">100%</option>
          <option value="2">200%</option>
        </select>
        {!readOnly && <button className="primary" disabled={saving || !dirty} onClick={() => void save()} title="Salvar (Ctrl+S)">{saving ? 'Salvando…' : 'Salvar'}</button>}
      </header>
      {pack && liveStatus && <PackTabs pack={pack} currentProjectId={project.id} live={liveStatus} packLabel={packLabel ?? ''} />}

      {message && (
        <div className={`ed-msg ${message.kind}`}>
          {message.text}
          {message.conflict && <button onClick={() => window.location.reload()}>Recarregar</button>}
          <button className="mini" onClick={() => setMessage(null)}>×</button>
        </div>
      )}

      <div className="ed-body" style={{ gridTemplateColumns: `${left}px 5px minmax(0, 1fr) 5px ${right}px` }}>
        <aside className="ed-left">
          {!readOnly && (
            <div className="add-bar">
              <h3>Elementos</h3>
              {isTemplate ? (
                <>
                  <AddGroup title="Imagens">
                    <AddButton accent icon="logo" onClick={() => void addField('logo')} title="Placeholder do logotipo: o logotipo do cliente entra aqui">Logotipo</AddButton>
                    <AddButton accent icon="hero" onClick={() => void addField('hero-image')} title="Placeholder da imagem de chamada: a foto enviada na hora de criar o banner entra aqui">Chamada</AddButton>
                    <AddButton icon="image" onClick={() => fileInput.current?.click()} title="Envia uma imagem (PNG, JPG ou WebP)">Imagem</AddButton>
                    <AddButton icon="program" onClick={() => setPickingProgram(true)} title="Insere o logotipo de um programa da TV, com forma de fundo opcional">Programa</AddButton>
                  </AddGroup>
                  <AddGroup title="Texto">
                    <AddButton accent icon="headline" onClick={() => void addField('headline')} title="Texto de chamada, já marcado como campo (exemplo de 80 caracteres)">Chamada</AddButton>
                    <AddButton accent icon="cta" onClick={() => void addField('cta-text')} title="Botão com o texto do CTA, já marcado como campo (exemplo de 20 caracteres)">Botão CTA</AddButton>
                    <AddButton icon="text" onClick={() => addLayer('text')}>Texto</AddButton>
                  </AddGroup>
                </>
              ) : (
                <>
                  <AddGroup title="Imagens">
                    <AddButton accent icon="logo" onClick={() => setPickingLogo(true)} title="Insere o logotipo de um cliente cadastrado">Logotipo</AddButton>
                    <AddButton icon="image" onClick={() => fileInput.current?.click()} title="Envia uma imagem (PNG, JPG ou WebP)">Imagem</AddButton>
                    <AddButton icon="program" onClick={() => setPickingProgram(true)} title="Insere o logotipo de um programa da TV, com forma de fundo opcional">Programa</AddButton>
                  </AddGroup>
                  <AddGroup title="Texto">
                    <AddButton accent icon="headline" onClick={() => addLayer('headline')} title="Texto principal da animação (campo “Chamada” dos templates)">Chamada</AddButton>
                    <AddButton icon="cta" onClick={() => addLayer('button')} title="Botão visual com texto">Botão</AddButton>
                    <AddButton icon="text" onClick={() => addLayer('text')}>Texto</AddButton>
                  </AddGroup>
                </>
              )}
              <AddGroup title="Vetor">
                <AddButton icon="shape" onClick={() => addLayer('shape')} title="Retângulo, elipse, triângulo ou desenho livre (editável nó a nó)">Shape</AddButton>
                <AddButton icon="icon" onClick={() => setPickingIcon(true)} title="Escolhe um ícone da biblioteca e coloca no canvas">Ícone</AddButton>
              </AddGroup>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void uploadImage(file);
                }}
              />
            </div>
          )}
          <LayersPanel
            doc={doc}
            selectedIds={selectedIds}
            currentSlideId={currentSlideId}
            readOnly={readOnly}
            onSelect={(id, additive) => select(id, additive)}
            onContextMenu={openMenu}
            onEmptyContextMenu={openEmptyMenu}
            onToggle={(id, field) => toggleLayers([id], field)}
            onMove={moveSelected}
            onReorder={reorder}
            onDuplicate={duplicateSelected}
            onDelete={deleteSelected}
          />
        </aside>
        <Resizer axis="col" grow={1} min={170} max={() => Math.min(560, window.innerWidth * 0.4)} start={() => left} onChange={setLeftW} onReset={resetLeftW} />

        <section className="ed-center">
          <PlaybackBar
            doc={doc}
            time={time}
            playing={playing}
            onTime={(ms) => {
              setPlaying(false);
              setTime(ms);
            }}
            onPlay={togglePlay}
          />
          <div className={`stage-area${zoomMode === 'fit' ? ' fit' : ''}`} ref={area}>
            <Stage
              projectId={project.id}
              title={meta.name}
              doc={doc}
              fonts={outlineFonts}
              time={time}
              playing={playing}
              passMs={passMs}
              zoom={zoom}
              selectedIds={selectedIds}
              editingId={editingId}
              nodeEditId={nodeEditId}
              onNodeEdit={(id) => (id ? enterNodeEdit(id) : exitNodeEdit())}
              onContours={setContours}
              readOnly={readOnly}
              onSelect={(id, additive) => select(id, additive, false)}
              onBoxes={applyBoxes}
              onContextMenu={openMenu}
              onEdit={setEditingId}
              onText={setText}
              onTime={setTime}
              onEnded={() => setPlaying(false)}
              onWarnings={onWarnings}
            />
          </div>
          {warnings.length > 0 && (
            <ul className="ed-warn">
              {warnings.map((w, i) => <li key={i}>⚠ {w}</li>)}
            </ul>
          )}
          <Timeline
            doc={doc}
            time={time}
            playing={playing}
            selectedIds={selectedIds}
            currentSlideId={currentSlideId}
            readOnly={readOnly}
            canPaste={clip.length > 0}
            pasteFrom={clipIsForeign ? layerClip!.source.name : null}
            renamingId={renamingId}
            onStartRename={setRenamingId}
            onRename={renameLayer}
            onTiming={(id, timing) => edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? ({ ...l, timing } as Layer) : l)) }), `timing:${id}`)}
            onStopRename={() => setRenamingId(null)}
            onTime={(ms) => {
              setPlaying(false);
              setTime(ms);
            }}
            onSelect={(id, additive) => select(id, additive)}
            onContextMenu={openMenu}
            onEmptyContextMenu={openEmptyMenu}
            onReorder={reorder}
            onCopy={copySelected}
            onPaste={(atTime) => void paste(atTime)}
            onDuplicate={duplicateSelected}
            onSlide={(id) => {
              setCurrentSlideId(id);
              const sl = doc.slides.find((x) => x.id === id);
              if (sl) {
                setPlaying(false);
                setTime(Math.min(passMs, sl.startMs + Math.min(sl.durationMs / 2, 1500)));
              }
            }}
            onAddSlide={addSlideAction}
            onRemoveSlide={deleteSlide}
            onUpdateSlide={(id, patch) => edit((d) => updateSlide(d, id, patch), `slide:${id}:${Object.keys(patch).join()}`)}
          />
        </section>

        <Resizer axis="col" grow={-1} min={240} max={() => Math.min(640, window.innerWidth * 0.45)} start={() => right} onChange={setRightW} onReset={resetRightW} />
        <aside className="ed-right">
          <div className="tabs">
            <button className={tab === 'project' ? 'on' : ''} onClick={() => setTab('project')}>Projeto</button>
            <button className={tab === 'layer' ? 'on' : ''} onClick={() => setTab('layer')}>
              Camada{selectedIds.length > 1 ? ` (${selectedIds.length})` : ''}
            </button>
            {!isTemplate && <button className={tab === 'export' ? 'on' : ''} onClick={() => setTab('export')}>Exportar</button>}
            {!isTemplate && <button className={tab === 'html' ? 'on' : ''} onClick={() => setTab('html')}>HTML</button>}
          </div>
          {tab === 'html' && !isTemplate ? (
            <HtmlPanel projectId={project.id} doc={doc} readOnly={readOnly} onDoc={edit} />
          ) : tab === 'export' && !isTemplate ? (
            <ExportPanel projectId={project.id} dirty={dirty} report={report} busy={reportBusy} error={reportError} onCheck={() => void checkExport()} />
          ) : tab === 'project' ? (
            <ProjectPanel
              doc={doc}
              meta={meta}
              media={project.media}
              isTemplate={isTemplate}
              packFormat={!!pack}
              history={history}
              readOnly={readOnly}
              onMeta={(patch) => setMeta((m) => ({ ...m, ...patch }))}
              onDoc={edit}
              extra={liveStatus ? <TemplateStatusPanel status={liveStatus} isPack={!!pack} packLabel={packLabel} noHero={noHero} canEdit={!readOnly} busy={noHeroBusy} onNoHero={(v) => void setNoHero(v)} /> : null}
            />
          ) : selected ? (
            <Properties
              key={selected.id}
              layer={selected}
              doc={doc}
              fonts={fontList}
              outlineFont={'fontId' in selected ? outlineFonts[selected.fontId] : undefined}
              readOnly={readOnly}
              canTemplate={can('templates:write')}
              onChange={(patch, coalesce) => edit((d) => updateLayer(d, selected.id, withButtonFit(selected, patch)), coalesce)}
              onUploadImage={(file) => void uploadImage(file, selected.id)}
              onUploadShapeImage={(file) => void uploadShapeImage(file, selected.id)}
              onEditNodes={() => enterNodeEdit(selected.id)}
              shapeModels={shapeModels}
              canDeleteModel={(m) => m.mine || user?.role === 'admin'}
              onSaveModel={saveShapeModel}
              onDeleteModel={(m) => void deleteShapeModel(m)}
            />
          ) : selectedLayers.length > 1 ? (
            <MultiPanel
              layers={selectedLayers}
              readOnly={readOnly}
              onCopy={copySelected}
              onDuplicate={duplicateSelected}
              onDelete={deleteSelected}
              onSelectOne={(id) => select(id)}
              onUnite={canUnite ? () => void combineSelected('unite') : undefined}
              onSubtract={canUnite ? () => void combineSelected('subtract') : undefined}
              onIntersect={canUnite ? () => void combineSelected('intersect') : undefined}
            />
          ) : (
            <div className="props"><p className="muted small">Selecione uma camada no palco, na lista ou na linha do tempo para editar. Clique duas vezes num texto para escrever direto na caixa.</p></div>
          )}
        </aside>
      </div>

      {blocker.state === 'blocked' && (
        <LeaveDialog
          saving={leaving}
          autosavedAt={autosaveMinutes ? (lastSave?.auto ? lastSave.at : null) : null}
          onSave={() => void saveAndLeave()}
          onDiscard={() => blocker.proceed()}
          onCancel={() => blocker.reset()}
        />
      )}
      <input
        ref={replaceInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          const id = replaceTarget.current;
          replaceTarget.current = null;
          if (file && id) void uploadImage(file, id);
        }}
      />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.empty ? emptyMenuItems() : menuItems()} onClose={() => setMenu(null)} />}
      {pickingIcon && (
        <IconPicker
          onClose={() => setPickingIcon(false)}
          onPick={(icon) => {
            setPickingIcon(false);
            placeLayer(newLayer(doc, { type: 'icon', slideId: currentSlideId, icon }));
          }}
        />
      )}
      {pickingLogo && <LogoPicker projectClient={meta.client} onPick={(logo, client, variant) => void insertLogo(logo, client, variant)} onClose={() => setPickingLogo(false)} />}
      {pickingProgram && <LogoPicker kind="program" projectClient="" onPick={(logo, program, variant, backdrop) => void insertProgram(logo, program, variant, backdrop)} onClose={() => setPickingProgram(false)} />}
    </div>
  );
}

/** Grupo de botões do card "Elementos", com sublabel. */
function AddGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="add-group">
      <div className="add-group-label">{title}</div>
      <div className="add-grid">{children}</div>
    </div>
  );
}

function AddButton(props: { icon: ToolIconName; accent?: boolean; title?: string; onClick(): void; children: React.ReactNode }) {
  return (
    <button type="button" className={props.accent ? 'accent' : undefined} title={props.title} onClick={props.onClick}>
      <ToolIcon name={props.icon} />
      <span>{props.children}</span>
    </button>
  );
}

import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Permission } from '@bannerfront/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { useCrumbs } from '../Breadcrumb';
import { useDialog } from '../Feedback';

export type LogoVariant = 'color' | 'black' | 'white';
export type MonoVariant = Exclude<LogoVariant, 'color'>;

export const VARIANT_LABEL: Record<LogoVariant, string> = { color: 'Colorido', black: 'Preto', white: 'Branco' };

export interface LogoVariantInfo {
  fileName: string;
  width: number;
  height: number;
  bytes: number;
  /** true: gerada pelo sistema a partir do logotipo colorido. */
  auto: boolean;
}

export interface ClientLogo {
  id: string;
  clientId: string;
  label: string;
  fileName: string;
  width: number;
  height: number;
  bytes: number;
  /** Versões monocromáticas existentes. */
  variants: Partial<Record<MonoVariant, LogoVariantInfo>>;
}

export interface ClientItem {
  id: string;
  name: string;
  logos: ClientLogo[];
}

/** Endereço da imagem do logotipo; `bust` (ex.: o tamanho em bytes) força recarregar quando o arquivo é trocado. */
export const logoUrl = (id: string, variant: LogoVariant = 'color', bust?: number) =>
  `/api/logos/${id}/file${variant === 'color' ? '' : `?variant=${variant}`}${bust !== undefined ? `${variant === 'color' ? '?' : '&'}v=${bust}` : ''}`;

/** Versões que o logotipo tem (o colorido sempre tem), na ordem colorido, preto, branco. */
export function availableVariants(logo: ClientLogo): LogoVariant[] {
  return ['color', ...(['black', 'white'] as const).filter((v) => logo.variants[v])] as LogoVariant[];
}

interface ClientPage {
  items: ClientItem[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

const PAGE_SIZE = 20;

/** Clientes e programas têm a mesma tela (nome + logotipos); o que muda é a rota, as permissões e os textos. */
interface OwnerSpec {
  base: string;
  listKey: 'clients' | 'programs';
  noun: string;
  plural: string;
  write: Permission;
  delete: Permission;
  empty: string;
}
const CLIENT_SPEC: OwnerSpec = {
  base: '/api/clients',
  listKey: 'clients',
  noun: 'cliente',
  plural: 'Clientes',
  write: 'clients:write',
  delete: 'clients:delete',
  empty: 'Nenhum cliente cadastrado. Cadastre o cliente e envie os logotipos dele; depois é só escolhê-lo nos Criativos Rápidos ou usar o botão “Logotipo” no editor.',
};
const PROGRAM_SPEC: OwnerSpec = {
  base: '/api/programs',
  listKey: 'programs',
  noun: 'programa',
  plural: 'Programas',
  write: 'programs:write',
  delete: 'programs:delete',
  empty: 'Nenhum programa cadastrado. Cadastre o programa e envie os logotipos dele; depois é só usar o botão “Programa” no editor.',
};
const SpecContext = createContext<OwnerSpec>(CLIENT_SPEC);

export const Clients = () => <OwnerPage spec={CLIENT_SPEC} />;
/** Programas da TV: dentro de Sistema (o título e o caminho vêm da moldura do Sistema). */
export const Programs = () => <OwnerPage spec={PROGRAM_SPEC} embedded />;

function OwnerPage({ spec, embedded = false }: { spec: OwnerSpec; embedded?: boolean }) {
  return (
    <SpecContext.Provider value={spec}>
      <OwnerList embedded={embedded} />
    </SpecContext.Provider>
  );
}

function OwnerList({ embedded }: { embedded: boolean }) {
  const spec = useContext(SpecContext);
  const { can } = useAuth();
  useCrumbs(embedded ? [{ label: 'Sistema', to: '/sistema' }, { label: spec.plural }] : [{ label: spec.plural }]);
  const [data, setData] = useState<ClientPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), order });
      if (q.trim()) params.set('q', q.trim());
      const raw = await api<Record<string, unknown>>('GET', `${spec.base}?${params}`);
      const r = { ...(raw as unknown as ClientPage), items: raw[spec.listKey] as ClientItem[] };
      // Se a última página esvaziou (item excluído), volta uma.
      if (r.items.length === 0 && page > 1) setPage(r.pages);
      else setData(r);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [q, page, order, spec]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    try {
      await api('POST', spec.base, { name });
      setName('');
      setQ('');
      setPage(1);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <div className="row">
        {embedded ? <h2>{spec.plural}</h2> : <h1>{spec.plural}</h1>}
        <div className="spacer" />
        <select value={order} onChange={(e) => { setOrder(e.target.value as 'asc' | 'desc'); setPage(1); }} aria-label="Ordenar pelo nome">
          <option value="asc">Nome (A → Z)</option>
          <option value="desc">Nome (Z → A)</option>
        </select>
        <input type="search" placeholder={`Buscar ${spec.noun} pelo nome`} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label={`Buscar ${spec.noun}`} />
      </div>
      {can(spec.write) && (
        <form className="card row inline-form" onSubmit={add}>
          <input placeholder={`Nome do novo ${spec.noun}`} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
          <button className="primary">Adicionar {spec.noun}</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      {data === null ? (
        <p className="muted">Carregando…</p>
      ) : data.total === 0 ? (
        <div className="card">
          <p className="muted">
            {q.trim() ? `Nenhum ${spec.noun} encontrado para essa busca.` : spec.empty}
          </p>
        </div>
      ) : (
        <>
          <div className="client-list">
            {data.items.map((c) => (
              <ClientRow key={c.id} client={c} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? null : c.id)} onChanged={load} onError={setError} />
            ))}
          </div>
          <div className="pager">
            <span className="muted small">{data.total} {spec.noun}(s)</span>
            <div className="spacer" />
            {data.pages > 1 && (
              <>
                <button className="mini" disabled={page <= 1} onClick={() => setPage(1)} aria-label="Primeira página">«</button>
                <button className="mini" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
                <span className="small">Página {data.page} de {data.pages}</span>
                <button className="mini" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Próxima</button>
                <button className="mini" disabled={page >= data.pages} onClick={() => setPage(data.pages)} aria-label="Última página">»</button>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}

function ClientRow({ client, open, onToggle, onChanged, onError }: { client: ClientItem; open: boolean; onToggle(): void; onChanged(): Promise<void>; onError(message: string | null): void }) {
  const { can } = useAuth();
  const spec = useContext(SpecContext);

  const dialog = useDialog();
  async function rename() {
    const next = await dialog.prompt({ title: `Renomear ${spec.noun}`, label: `Novo nome do ${spec.noun}`, initialValue: client.name, confirmLabel: 'Renomear' });
    if (!next || next === client.name) return;
    try {
      await api('PATCH', `${spec.base}/${client.id}`, { name: next });
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  async function remove() {
    if (!(await dialog.confirm({ title: `Excluir ${spec.noun}`, message: `Excluir o ${spec.noun} "${client.name}" e os ${client.logos.length} logotipo(s) dele? Os banners já criados não são afetados.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api('DELETE', `${spec.base}/${client.id}`);
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  return (
    <div className={`client-row${open ? ' open' : ''}`}>
      <div className="client-head">
        <div className="client-thumbs" aria-hidden>
          {client.logos.slice(0, 3).map((l) => <img key={l.id} src={logoUrl(l.id, 'color', l.bytes)} alt="" />)}
        </div>
        <strong className="client-name" title={client.name}>{client.name}</strong>
        <span className="muted small">{client.logos.length} logotipo(s)</span>
        <div className="spacer" />
        <button className="mini" onClick={onToggle} aria-expanded={open}>{open ? 'Fechar' : 'Logotipos'}</button>
        {can(spec.write) && <button className="mini" onClick={() => void rename()}>Renomear</button>}
        {can(spec.delete) && <button className="mini danger" onClick={() => void remove()}>Excluir</button>}
      </div>
      {open && <ClientLogos client={client} onChanged={onChanged} onError={onError} />}
    </div>
  );
}

function ClientLogos({ client, onChanged, onError }: { client: ClientItem; onChanged(): Promise<void>; onError(message: string | null): void }) {
  const { can } = useAuth();
  const spec = useContext(SpecContext);
  const fileRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function upload(e: FormEvent) {
    e.preventDefault();
    const files = Array.from(fileRef.current?.files ?? []);
    if (files.length === 0) return;
    setBusy(true);
    onError(null);
    setNotice(null);
    const notes: string[] = [];
    try {
      for (const file of files) {
        const form = new FormData();
        form.set('label', files.length === 1 ? label : '');
        form.set('file', file);
        const r = await api<{ autoVariants: boolean; autoMessage?: string }>('POST', `${spec.base}/${client.id}/logos`, form);
        if (!r.autoVariants && r.autoMessage) notes.push(`${file.name}: ${r.autoMessage}`);
      }
      setLabel('');
      if (fileRef.current) fileRef.current.value = '';
      setNotice(notes.length ? notes.join(' ') : 'Logotipo enviado. As versões preta e branca foram geradas automaticamente.');
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  const dialog = useDialog();
  async function removeLogo(logo: ClientLogo) {
    if (!(await dialog.confirm({ title: 'Remover logotipo', message: `Remover o logotipo "${logo.label}" (e as versões preta e branca dele)?`, confirmLabel: 'Remover', danger: true }))) return;
    try {
      await api('DELETE', `${spec.base}/${client.id}/logos/${logo.id}`);
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  return (
    <div className="client-body">
      {client.logos.length === 0 && <p className="muted small">Nenhum logotipo ainda. Envie o colorido; as versões preta e branca saem sozinhas de um PNG com fundo transparente.</p>}
      <div className="logo-sets">
        {client.logos.map((l) => (
          <LogoSet key={l.id} client={client} logo={l} canWrite={can(spec.write)} onRemove={() => void removeLogo(l)} onChanged={onChanged} onError={onError} />
        ))}
      </div>
      {can(spec.write) && (
        <form className="row" onSubmit={upload}>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple required />
          <input placeholder="Nome (ex.: Principal, Horizontal)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} />
          <button disabled={busy}>{busy ? 'Enviando…' : 'Enviar logotipo colorido'}</button>
          <span className="muted small">PNG com fundo transparente gera as versões preta e branca automaticamente.</span>
        </form>
      )}
      {notice && <p className="muted small">{notice}</p>}
    </div>
  );
}

function LogoSet({ client, logo, canWrite, onRemove, onChanged, onError }: { client: ClientItem; logo: ClientLogo; canWrite: boolean; onRemove(): void; onChanged(): Promise<void>; onError(message: string | null): void }) {
  return (
    <div className="logo-set">
      <div className="logo-set-head">
        <strong title={logo.label}>{logo.label}</strong>
        <span className="muted small">{logo.width}x{logo.height}</span>
        <div className="spacer" />
        {canWrite && <button className="mini danger" onClick={onRemove}>Remover</button>}
      </div>
      <div className="variant-row">
        <div className="variant">
          <div className="logo-thumb"><img src={logoUrl(logo.id, 'color', logo.bytes)} alt={`${logo.label} colorido`} /></div>
          <span className="small">Colorido</span>
        </div>
        {(['black', 'white'] as const).map((v) => (
          <VariantSlot key={v} client={client} logo={logo} variant={v} canWrite={canWrite} onChanged={onChanged} onError={onError} />
        ))}
      </div>
    </div>
  );
}

function VariantSlot({ client, logo, variant, canWrite, onChanged, onError }: { client: ClientItem; logo: ClientLogo; variant: MonoVariant; canWrite: boolean; onChanged(): Promise<void>; onError(message: string | null): void }) {
  const spec = useContext(SpecContext);
  const fileRef = useRef<HTMLInputElement>(null);
  const info = logo.variants[variant];
  const base = `${spec.base}/${client.id}/logos/${logo.id}/variants/${variant}`;

  async function run(fn: () => Promise<unknown>) {
    onError(null);
    try {
      await fn();
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  function send() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.set('file', file);
    void run(() => api('POST', base, form)).finally(() => {
      if (fileRef.current) fileRef.current.value = '';
    });
  }

  return (
    <div className="variant">
      <div className={`logo-thumb ${variant}`}>
        {info ? <img src={logoUrl(logo.id, variant, info.bytes)} alt={`${logo.label} ${VARIANT_LABEL[variant].toLowerCase()}`} /> : <span className="muted small">sem versão</span>}
      </div>
      <span className="small">{VARIANT_LABEL[variant]}</span>
      {info && <span className="muted tiny">{info.auto ? 'automático' : 'enviado'}</span>}
      {canWrite && (
        <div className="variant-actions">
          <button className="mini" onClick={() => void run(() => api('POST', `${base}/generate`))} title="Gera a partir do logotipo colorido (PNG com fundo transparente)">
            {info ? 'Regerar' : 'Gerar'}
          </button>
          <button className="mini" onClick={() => fileRef.current?.click()} title="Enviar uma imagem própria para esta versão">Enviar</button>
          {info && <button className="mini danger" onClick={() => void run(() => api('DELETE', base))}>×</button>}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={send} />
        </div>
      )}
    </div>
  );
}

import { CUSTOM_FORMAT_ID, CUSTOM_MAX_SIZE, CUSTOM_MIN_SIZE, DISPLAY_FORMATS } from '@bannerfront/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { SortTh, useSortedRows } from '../sort';
import { useCrumbs } from '../Breadcrumb';
import { useDialog } from '../Feedback';

interface PackItem {
  id: string;
  name: string;
  updatedAt: string;
  status: { complete: boolean; label: string };
  formats: { projectId: string; formatId: string; label: string; complete: boolean }[];
}

interface AvulsoItem {
  id: string;
  name: string;
  formatLabel: string;
  width: number;
  height: number;
  complete: boolean;
  label: string;
  issues: string[];
  updatedAt: string;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function Status({ complete, label }: { complete: boolean; label: string }) {
  return <span className={`badge${complete ? ' ok' : ''}`}>{label}</span>;
}

/** Onde o Designer monta os templates: pacotes de divulgação (3 formatos) e templates avulsos (um banner de qualquer tamanho). */
export function Templates() {
  useCrumbs([{ label: 'Templates' }]);
  const [params] = useSearchParams();
  const { can } = useAuth();
  const [data, setData] = useState<{ packs: PackItem[]; avulsos: AvulsoItem[] } | null>(null);
  const packSort = useSortedRows(data?.packs, {
    name: (p) => p.name,
    status: (p) => p.status.label,
    formats: (p) => p.formats.length,
    updatedAt: (p) => Date.parse(p.updatedAt),
  });
  const avulsoSort = useSortedRows(data?.avulsos, {
    name: (t) => t.name,
    status: (t) => t.label,
    format: (t) => t.width * t.height,
    updatedAt: (t) => Date.parse(t.updatedAt),
  });
  const [error, setError] = useState<string | null>(null);
  // ?novo=divulgacao|avulso abre o formulário já no tipo certo (vem dos cards da Home)
  const novo = params.get('novo');
  const [creating, setCreating] = useState<'divulgacao' | 'avulso' | null>(novo === 'avulso' ? 'avulso' : novo !== null ? 'divulgacao' : null);

  const load = useCallback(async () => {
    try {
      setData(await api<{ packs: PackItem[]; avulsos: AvulsoItem[] }>('GET', '/api/templates'));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const dialog = useDialog();
  const navigate = useNavigate();
  async function removePack(p: PackItem) {
    if (!(await dialog.confirm({ title: 'Excluir pacote', message: `Excluir o pacote "${p.name}" e os 3 formatos dele? Os banners já criados com ele não mudam.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api('DELETE', `/api/template-packs/${p.id}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  async function renamePack(p: PackItem) {
    const name = await dialog.prompt({ title: 'Renomear pacote', label: 'Novo nome do pacote', initialValue: p.name, confirmLabel: 'Renomear' });
    if (!name || name === p.name) return;
    try {
      await api('PUT', `/api/template-packs/${p.id}`, { name });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  /** Template aberto na janela "Duplicar template" (pacote ou avulso). */
  const [duplicating, setDuplicating] = useState<{ kind: 'pack' | 'avulso'; id: string; name: string } | null>(null);
  async function duplicate(name: string) {
    if (!duplicating) return;
    const url = duplicating.kind === 'pack' ? `/api/template-packs/${duplicating.id}/duplicate` : `/api/templates/${duplicating.id}/duplicate`;
    const created = await api<{ pack?: { formats: { projectId: string }[] }; template?: { id: string } }>('POST', url, { name });
    setDuplicating(null);
    // A cópia já abre no editor (num pacote, pelo primeiro formato).
    const projectId = created.pack?.formats[0]?.projectId ?? created.template?.id;
    if (projectId) navigate(`/animacoes/${projectId}`);
    else await load();
  }
  async function removeAvulso(t: AvulsoItem) {
    if (!(await dialog.confirm({ title: 'Excluir template', message: `Excluir o template "${t.name}"? Os banners já criados com ele não mudam.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api('DELETE', `/api/projects/${t.id}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const canWrite = can('templates:write');
  return (
    <>
      <div className="row">
        <h1>Templates</h1>
        <div className="spacer" />
        {canWrite && (
          <>
            <button className={creating === 'divulgacao' ? '' : 'primary'} onClick={() => setCreating(creating === 'divulgacao' ? null : 'divulgacao')}>
              {creating === 'divulgacao' ? 'Fechar' : 'Novo template de divulgação'}
            </button>
            <button className={creating === 'avulso' ? '' : 'primary'} onClick={() => setCreating(creating === 'avulso' ? null : 'avulso')}>
              {creating === 'avulso' ? 'Fechar' : 'Novo template avulso'}
            </button>
          </>
        )}
      </div>
      <p className="muted">
        O <strong>template de divulgação</strong> é um pacote com os 3 formatos (Billboard, Retângulo Médio e Mobile); o <strong>template avulso</strong> é um
        banner de qualquer tamanho. Cada um precisa de texto de chamada, botão e logotipo (e a imagem de chamada), marcados com os botões do editor. Pacotes e
        avulsos incompletos ficam aqui como rascunho e só aparecem no <strong>Criativos Rápidos</strong> quando ficam completos.
      </p>

      {creating === 'divulgacao' && <NewPack />}
      {creating === 'avulso' && <NewAvulso />}
      {error && <p className="error">{error}</p>}
      {duplicating && <DuplicateDialog key={duplicating.id} original={duplicating.name} onConfirm={duplicate} onClose={() => setDuplicating(null)} />}

      {!data ? (
        <p className="muted">Carregando…</p>
      ) : (
        <>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Mídia de divulgação (pacotes de 3 formatos)</h3>
            {data.packs.length === 0 ? (
              <p className="muted">Nenhum pacote ainda.</p>
            ) : (
              <table className="tpl-table">
                <thead>
                  <tr>
                    <SortTh label="Nome" sortKey="name" sort={packSort.sort} onSort={packSort.onSort} />
                    <SortTh label="Situação" sortKey="status" sort={packSort.sort} onSort={packSort.onSort} />
                    <SortTh label="Formatos" sortKey="formats" sort={packSort.sort} onSort={packSort.onSort} />
                    <SortTh label="Atualizado" sortKey="updatedAt" firstDir="desc" sort={packSort.sort} onSort={packSort.onSort} />
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {packSort.sorted.map((p) => (
                    <tr key={p.id}>
                      <td className="name-cell" title={p.name}>{p.name}</td>
                      <td><Status complete={p.status.complete} label={p.status.label} /></td>
                      <td>
                        {p.formats.map((f) => (
                          <Link key={f.projectId} to={`/animacoes/${f.projectId}`} className="fmt-link" title={f.complete ? 'Completo' : 'Incompleto'}>
                            <span className={`dot${f.complete ? ' ok' : ''}`} aria-hidden="true" />
                            {f.label}
                          </Link>
                        ))}
                      </td>
                      <td>{fmtDate(p.updatedAt)}</td>
                      <td className="right">
                        {p.formats[0] && <Link to={`/animacoes/${p.formats[0].projectId}`}><button>Abrir no editor</button></Link>}{' '}
                        {canWrite && <button onClick={() => setDuplicating({ kind: 'pack', id: p.id, name: p.name })}>Duplicar template</button>}{' '}
                        {canWrite && <button onClick={() => void renamePack(p)}>Renomear</button>}{' '}
                        {canWrite && <button className="danger" onClick={() => void removePack(p)}>Excluir</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Mídia avulsa (um banner, qualquer tamanho)</h3>
            {data.avulsos.length === 0 ? (
              <p className="muted">Nenhum template avulso ainda.</p>
            ) : (
              <table className="tpl-table">
                <thead>
                  <tr>
                    <SortTh label="Nome" sortKey="name" sort={avulsoSort.sort} onSort={avulsoSort.onSort} />
                    <SortTh label="Situação" sortKey="status" sort={avulsoSort.sort} onSort={avulsoSort.onSort} />
                    <SortTh label="Formato" sortKey="format" sort={avulsoSort.sort} onSort={avulsoSort.onSort} />
                    <SortTh label="Atualizado" sortKey="updatedAt" firstDir="desc" sort={avulsoSort.sort} onSort={avulsoSort.onSort} />
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {avulsoSort.sorted.map((t) => (
                    <tr key={t.id}>
                      <td className="name-cell" title={t.name}><Link to={`/animacoes/${t.id}`}>{t.name}</Link></td>
                      <td><Status complete={t.complete} label={t.label} /></td>
                      <td>{t.width}x{t.height}</td>
                      <td>{fmtDate(t.updatedAt)}</td>
                      <td className="right">
                        <Link to={`/animacoes/${t.id}`}><button>Abrir no editor</button></Link>{' '}
                        {canWrite && <button onClick={() => setDuplicating({ kind: 'avulso', id: t.id, name: t.name })}>Duplicar template</button>}{' '}
                        {canWrite && <button className="danger" onClick={() => void removeAvulso(t)}>Excluir</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </>
  );
}

function NewPack() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api<{ pack: { formats: { projectId: string }[] } }>('POST', '/api/template-packs', { name });
      navigate(`/animacoes/${r.pack.formats[0]!.projectId}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form className="card grid" onSubmit={submit}>
      <p className="muted small" style={{ margin: 0 }}>Cria o pacote com os 3 formatos (Billboard, Retângulo Médio e Mobile) e abre o editor no Billboard, com abas para os outros.</p>
      <label>Nome do template<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} placeholder="Ex.: Divulgação padrão" /></label>
      {error && <p className="error">{error}</p>}
      <div><button className="primary">Criar e abrir no editor</button></div>
    </form>
  );
}

function NewAvulso() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [formatId, setFormatId] = useState<string>(DISPLAY_FORMATS[0]!.id);
  const [width, setWidth] = useState(970);
  const [height, setHeight] = useState(250);
  const [error, setError] = useState<string | null>(null);
  const custom = formatId === CUSTOM_FORMAT_ID;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api<{ project: { id: string } }>('POST', '/api/projects', {
        name,
        media: 'avulsa',
        isTemplate: true,
        kind: 'basic',
        formatId,
        ...(custom ? { width, height } : {}),
      });
      navigate(`/animacoes/${r.project.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form className="card grid" onSubmit={submit}>
      <p className="muted small" style={{ margin: 0 }}>Template de um banner só, de qualquer tamanho. Ele precisa dos 4 campos: texto de chamada, botão, logotipo e imagem de chamada.</p>
      <label>Nome do template<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} placeholder="Ex.: Retângulo institucional" /></label>
      <label>
        Formato
        <select value={formatId} onChange={(e) => setFormatId(e.target.value)}>
          {DISPLAY_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label} ({f.width}x{f.height})</option>)}
          <option value={CUSTOM_FORMAT_ID}>Dimensões livres</option>
        </select>
      </label>
      {custom && (
        <div className="row">
          <label>Largura<input type="number" min={CUSTOM_MIN_SIZE} max={CUSTOM_MAX_SIZE} value={width} onChange={(e) => setWidth(Number(e.target.value))} /></label>
          <label>Altura<input type="number" min={CUSTOM_MIN_SIZE} max={CUSTOM_MAX_SIZE} value={height} onChange={(e) => setHeight(Number(e.target.value))} /></label>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <div><button className="primary">Criar e abrir no editor</button></div>
    </form>
  );
}

/** Janela do "Duplicar template": pede o nome da cópia (já sugerido) e só cria ao confirmar. */
function DuplicateDialog({ original, onConfirm, onClose }: { original: string; onConfirm(name: string): Promise<void>; onClose(): void }) {
  const [name, setName] = useState(`${original} (cópia)`.slice(0, 160));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [busy, onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onConfirm(name.trim());
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="modal-back" onPointerDown={() => !busy && onClose()}>
      <form className="modal narrow-modal" role="dialog" aria-label="Duplicar template" onPointerDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Duplicar template</h2>
        <p className="muted small" style={{ marginTop: 0 }}>Cria uma cópia de “{original}” (documento e imagens). Escolha o nome da cópia.</p>
        <label>
          Nome da cópia
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} autoFocus onFocus={(e) => e.currentTarget.select()} />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="row" style={{ marginTop: '.75rem', marginBottom: 0 }}>
          <div className="spacer" />
          <button type="button" onClick={onClose} disabled={busy}>Cancelar</button>
          <button className="primary" disabled={busy || !name.trim()}>{busy ? 'Duplicando…' : 'Duplicar'}</button>
        </div>
      </form>
    </div>
  );
}

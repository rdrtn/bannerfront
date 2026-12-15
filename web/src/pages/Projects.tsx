import { CUSTOM_FORMAT_ID, CUSTOM_MAX_SIZE, CUSTOM_MIN_SIZE, DISPLAY_FORMATS, DIVULGACAO_FORMAT_IDS, dimensionsLabel } from '@bannerfront/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import type { ClientItem } from './Clients';
import { useCrumbs } from '../Breadcrumb';
import { useDialog } from '../Feedback';
import { SortTh, useSortedRows } from '../sort';

interface ProjectSummary {
  id: string;
  name: string;
  client: string | null;
  subject: string | null;
  media: 'divulgacao' | 'avulsa';
  kind: 'basic' | 'advanced';
  formatId: string;
  width: number;
  height: number;
  version: number;
  updatedAt: string;
}

const KIND_LABEL = { basic: 'Modo Básico', advanced: 'Modo Avançado' } as const;
const MEDIA_LABEL = { divulgacao: 'Mídia de divulgação', avulsa: 'Mídia avulsa' } as const;
const fmtDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function Projects() {
  const { can } = useAuth();
  useCrumbs([{ label: 'Animações' }]);
  // ?novo=avulsa|divulgacao abre o formulário já com a mídia escolhida (vem dos cards da Home)
  const [params] = useSearchParams();
  const novo = params.get('novo');
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const projectSort = useSortedRows(projects, {
    name: (p) => p.name,
    client: (p) => p.client ?? 'Sem cliente',
    media: (p) => MEDIA_LABEL[p.media],
    format: (p) => p.width * p.height,
    updatedAt: (p) => Date.parse(p.updatedAt),
  });
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(novo !== null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ projects: ProjectSummary[] }>('GET', `/api/projects${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      setProjects(r.projects);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [q]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  const dialog = useDialog();
  async function remove(p: ProjectSummary) {
    if (!(await dialog.confirm({ title: 'Excluir animação', message: `Excluir a animação "${p.name}"? Esta ação não pode ser desfeita.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api('DELETE', `/api/projects/${p.id}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <div className="row">
        <h1>Animações</h1>
        <div className="spacer" />
        <input type="search" placeholder="Buscar por nome, cliente ou assunto" value={q} onChange={(e) => setQ(e.target.value)} />
        {can('projects:write') && <button className="primary" onClick={() => setCreating((v) => !v)}>{creating ? 'Fechar' : 'Nova animação'}</button>}
      </div>

      {creating && <NewProject initialMedia={novo === 'divulgacao' ? 'divulgacao' : 'avulsa'} />}
      {error && <p className="error">{error}</p>}

      <div className="card">
        {projects === null ? (
          <p className="muted">Carregando…</p>
        ) : projects.length === 0 ? (
          <p className="muted">Nenhuma animação ainda.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <SortTh label="Nome" sortKey="name" sort={projectSort.sort} onSort={projectSort.onSort} />
                <SortTh label="Cliente" sortKey="client" sort={projectSort.sort} onSort={projectSort.onSort} />
                <SortTh label="Mídia" sortKey="media" sort={projectSort.sort} onSort={projectSort.onSort} />
                <SortTh label="Formato" sortKey="format" sort={projectSort.sort} onSort={projectSort.onSort} />
                <SortTh label="Atualizado" sortKey="updatedAt" firstDir="desc" sort={projectSort.sort} onSort={projectSort.onSort} />
                <th />
              </tr>
            </thead>
            <tbody>
              {projectSort.sorted.map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.kind === 'basic' ? <Link to={`/animacoes/${p.id}`}>{p.name}</Link> : p.name}
                    {p.subject && <div className="muted small">{p.subject}</div>}
                  </td>
                  <td>{p.client ?? 'Sem cliente'}</td>
                  <td>{MEDIA_LABEL[p.media]}<div className="muted small">{KIND_LABEL[p.kind]}</div></td>
                  <td>{dimensionsLabel(p.width, p.height)}</td>
                  <td>{fmtDate(p.updatedAt)}</td>
                  <td className="right">{can('projects:delete') && <button className="danger" onClick={() => void remove(p)}>Excluir</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function NewProject({ initialMedia }: { initialMedia: 'divulgacao' | 'avulsa' }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [clients, setClients] = useState<ClientItem[] | null>(null);
  const [clientId, setClientId] = useState('');
  const [subject, setSubject] = useState('');
  const [media, setMedia] = useState<'divulgacao' | 'avulsa'>(initialMedia);
  const [formatId, setFormatId] = useState<string>(DISPLAY_FORMATS[0]!.id);
  const [width, setWidth] = useState(970);
  const [height, setHeight] = useState(250);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ clients: ClientItem[] }>('GET', '/api/clients').then((r) => setClients(r.clients)).catch((err) => setError(errorMessage(err)));
  }, []);
  const custom = formatId === CUSTOM_FORMAT_ID;
  const formats = media === 'divulgacao' ? DISPLAY_FORMATS.filter((f) => (DIVULGACAO_FORMAT_IDS as readonly string[]).includes(f.id)) : DISPLAY_FORMATS;

  function changeMedia(next: 'divulgacao' | 'avulsa') {
    setMedia(next);
    if (next === 'divulgacao' && !(DIVULGACAO_FORMAT_IDS as readonly string[]).includes(formatId)) setFormatId(DIVULGACAO_FORMAT_IDS[0]);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api<{ project: { id: string } }>('POST', '/api/projects', {
        name,
        ...(clientId ? { clientId } : {}),
        subject: media === 'avulsa' ? subject : undefined,
        media,
        kind: 'basic',
        formatId,
        ...(custom ? { width, height } : {}),
      });
      navigate(`/animacoes/${created.project.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form className="card grid" onSubmit={submit}>
      <label>Nome da animação<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} /></label>
      <label>
        Tipo de mídia
        <select value={media} onChange={(e) => changeMedia(e.target.value as 'divulgacao' | 'avulsa')}>
          <option value="avulsa">Mídia avulsa (qualquer formato)</option>
          <option value="divulgacao">Mídia de divulgação (Billboard, Retângulo Médio, Mobile)</option>
        </select>
      </label>
      <label>
        Cliente <span className="muted small">(opcional)</span>
        <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">Sem cliente</option>
          {(clients ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {clients && clients.length === 0 && <span className="muted small">Nenhum cliente cadastrado. Cadastre no menu <Link to="/clientes">Clientes</Link>.</span>}
      </label>
      {media === 'avulsa' && (
        <label>Assunto<input value={subject} onChange={(e) => setSubject(e.target.value)} required maxLength={120} /></label>
      )}
      <label>
        Formato
        <select value={formatId} onChange={(e) => setFormatId(e.target.value)}>
          {formats.map((f) => (
            <option key={f.id} value={f.id}>{f.label} ({f.width}x{f.height})</option>
          ))}
          {media === 'avulsa' && <option value={CUSTOM_FORMAT_ID}>Dimensões livres</option>}
        </select>
      </label>
      {custom && (
        <div className="row">
          <label>Largura<input type="number" min={CUSTOM_MIN_SIZE} max={CUSTOM_MAX_SIZE} value={width} onChange={(e) => setWidth(Number(e.target.value))} /></label>
          <label>Altura<input type="number" min={CUSTOM_MIN_SIZE} max={CUSTOM_MAX_SIZE} value={height} onChange={(e) => setHeight(Number(e.target.value))} /></label>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <p className="muted small">A animação é criada no Modo Básico. O Modo Avançado chega numa fase posterior.</p>
      <div><button className="primary">Criar animação</button></div>
    </form>
  );
}

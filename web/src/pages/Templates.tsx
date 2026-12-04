import { DIVULGACAO_FORMAT_IDS, DISPLAY_FORMATS, dimensionsLabel } from '@bannerfront/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import type { ClientItem } from './Clients';
import { useCrumbs } from '../Breadcrumb';

interface TemplateSummary {
  id: string;
  name: string;
  client: string | null;
  clientId: string | null;
  formatId: string;
  width: number;
  height: number;
  updatedAt: string;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const formats = DISPLAY_FORMATS.filter((f) => (DIVULGACAO_FORMAT_IDS as readonly string[]).includes(f.id));

export function Templates() {
  useCrumbs([{ label: 'Templates' }]);
  const [params] = useSearchParams();
  const { can } = useAuth();
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(params.get('novo') !== null);

  const load = useCallback(async () => {
    try {
      const [t, c] = await Promise.all([
        api<{ projects: TemplateSummary[] }>('GET', '/api/projects?scope=templates'),
        api<{ clients: ClientItem[] }>('GET', '/api/clients'),
      ]);
      setTemplates(t.projects);
      setClients(c.clients);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function remove(t: TemplateSummary) {
    if (!confirm(`Excluir o template "${t.name}"? As campanhas já criadas com ele não mudam.`)) return;
    try {
      await api('DELETE', `/api/projects/${t.id}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // Agrupa por cliente (genéricos primeiro).
  const groups = new Map<string, TemplateSummary[]>();
  for (const t of templates ?? []) {
    const key = t.client ?? '';
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, 'pt-BR')));
  const order = (id: string) => (DIVULGACAO_FORMAT_IDS as readonly string[]).indexOf(id);

  return (
    <>
      <div className="row">
        <h1>Templates</h1>
        <div className="spacer" />
        {can('templates:write') && <button className="primary" onClick={() => setCreating((v) => !v)}>{creating ? 'Fechar' : 'Novo template'}</button>}
      </div>
      <p className="muted">
        Um template é o modelo de um formato (Billboard, Retângulo Médio ou Mobile). Na aba <strong>Camada</strong> do editor, marque
        quais camadas a campanha preenche: logotipo, chamada, texto do botão e imagem principal. O restante (fundo, animações,
        telas) vira o padrão de todos os banners criados com ele.
      </p>

      {creating && <NewTemplate clients={clients} />}
      {error && <p className="error">{error}</p>}

      {templates === null ? (
        <p className="muted">Carregando…</p>
      ) : templates.length === 0 ? (
        <div className="card"><p className="muted">Nenhum template ainda.</p></div>
      ) : (
        keys.map((key) => (
          <div className="card" key={key}>
            <h3 style={{ marginTop: 0 }}>{key || 'Genéricos (valem para qualquer cliente)'}</h3>
            <table>
              <thead><tr><th>Nome</th><th>Formato</th><th>Atualizado</th><th /></tr></thead>
              <tbody>
                {groups.get(key)!.sort((a, b) => order(a.formatId) - order(b.formatId)).map((t) => (
                  <tr key={t.id}>
                    <td><Link to={`/projetos/${t.id}`}>{t.name}</Link></td>
                    <td>{dimensionsLabel(t.width, t.height)}</td>
                    <td>{fmtDate(t.updatedAt)}</td>
                    <td className="right">
                      <Link to={`/projetos/${t.id}`}><button>Abrir no editor</button></Link>{' '}
                      {can('templates:write') && <button className="danger" onClick={() => void remove(t)}>Excluir</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
    </>
  );
}

function NewTemplate({ clients }: { clients: ClientItem[] }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [formatId, setFormatId] = useState<string>(formats[0]!.id);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api<{ project: { id: string } }>('POST', '/api/projects', {
        name,
        media: 'divulgacao',
        isTemplate: true,
        clientId: clientId || undefined,
        kind: 'basic',
        formatId,
      });
      navigate(`/projetos/${created.project.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form className="card grid" onSubmit={submit}>
      <label>Nome do template<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} placeholder="Ex.: ACSO — Billboard" /></label>
      <label>
        Cliente
        <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">Genérico (qualquer cliente)</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label>
        Formato
        <select value={formatId} onChange={(e) => setFormatId(e.target.value)}>
          {formats.map((f) => <option key={f.id} value={f.id}>{f.label} ({f.width}x{f.height})</option>)}
        </select>
      </label>
      {error && <p className="error">{error}</p>}
      <div><button className="primary">Criar e abrir no editor</button></div>
    </form>
  );
}

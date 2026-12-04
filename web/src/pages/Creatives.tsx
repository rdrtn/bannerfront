import { DIVULGACAO_FORMAT_IDS, dimensionsLabel } from '@bannerfront/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { logoUrl, type ClientItem } from './Clients';
import { useCrumbs } from '../Breadcrumb';

export interface CampaignListItem {
  id: string;
  name: string;
  clientName: string;
  createdAt: string;
  formats: { id: string; formatId: string; label: string }[];
}

const fmtDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function Creatives() {
  useCrumbs([{ label: 'Criativos' }]);
  const [params] = useSearchParams();
  const { can } = useAuth();
  const [campaigns, setCampaigns] = useState<CampaignListItem[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(params.get('novo') !== null);

  const load = useCallback(async () => {
    try {
      setCampaigns((await api<{ campaigns: CampaignListItem[] }>('GET', `/api/campaigns${q ? `?q=${encodeURIComponent(q)}` : ''}`)).campaigns);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [q]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <>
      <div className="row">
        <h1>Criativos</h1>
        <div className="spacer" />
        <input type="search" placeholder="Buscar por campanha ou cliente" value={q} onChange={(e) => setQ(e.target.value)} />
        {can('pieces:create') && <button className="primary" onClick={() => setCreating((v) => !v)}>{creating ? 'Fechar' : 'Nova campanha'}</button>}
      </div>
      {creating && <NewCampaign />}
      {error && <p className="error">{error}</p>}
      <div className="card">
        {campaigns === null ? (
          <p className="muted">Carregando…</p>
        ) : campaigns.length === 0 ? (
          <p className="muted">Nenhuma campanha ainda.</p>
        ) : (
          <table>
            <thead><tr><th>Campanha</th><th>Cliente</th><th>Formatos</th><th>Criada em</th></tr></thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id}>
                  <td><Link to={`/criativos/${c.id}`}>{c.name}</Link></td>
                  <td>{c.clientName}</td>
                  <td>{c.formats.map((f) => f.label).join(' · ')}</td>
                  <td>{fmtDate(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function NewCampaign() {
  const navigate = useNavigate();
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [logoId, setLogoId] = useState('');
  const [headline, setHeadline] = useState('');
  const [ctaText, setCtaText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heroRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ clients: ClientItem[] }>('GET', '/api/clients').then((r) => setClients(r.clients)).catch((err) => setError(errorMessage(err)));
  }, []);
  const client = clients.find((c) => c.id === clientId);

  function pickClient(id: string) {
    setClientId(id);
    setLogoId(clients.find((c) => c.id === id)?.logos[0]?.id ?? '');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.set('payload', JSON.stringify({ name, clientId, logoId: logoId || null, headline, ctaText }));
      const hero = heroRef.current?.files?.[0];
      if (hero) form.set('hero', hero);
      const r = await api<{ campaign: { id: string }; warnings: string[]; missingFormats: string[] }>('POST', '/api/campaigns', form);
      navigate(`/criativos/${r.campaign.id}`, { state: { warnings: r.warnings, missingFormats: r.missingFormats } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card grid" onSubmit={submit}>
      <p className="muted small" style={{ margin: 0 }}>
        Os três banners (Billboard, Retângulo Médio e Mobile) são criados juntos, a partir dos templates do cliente.
      </p>
      <label>Nome da campanha<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} placeholder="Ex.: Prêmio Melhores do Ano" /></label>
      <label>
        Cliente
        <select value={clientId} onChange={(e) => pickClient(e.target.value)} required>
          <option value="">Escolha…</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      {client && (
        <label>
          Logotipo
          {client.logos.length === 0 ? (
            <span className="muted small">Este cliente não tem logotipo cadastrado (menu Clientes). Os banners usam o logotipo do template.</span>
          ) : (
            <span className="logo-choice">
              <select value={logoId} onChange={(e) => setLogoId(e.target.value)}>
                <option value="">Manter o do template</option>
                {client.logos.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
              {logoId && <img src={logoUrl(logoId)} alt="" className="logo-pick" />}
            </span>
          )}
        </label>
      )}
      <label>Chamada<textarea value={headline} onChange={(e) => setHeadline(e.target.value)} rows={3} maxLength={400} placeholder="Texto principal da animação" /></label>
      <label>Texto do botão<input value={ctaText} onChange={(e) => setCtaText(e.target.value)} maxLength={80} placeholder="Ex.: Confira" /></label>
      <label>Imagem principal<input type="file" accept="image/png,image/jpeg,image/webp" ref={heroRef} /></label>
      <p className="muted small" style={{ margin: 0 }}>Campos em branco mantêm o que está no template.</p>
      {error && <p className="error">{error}</p>}
      <div><button className="primary" disabled={busy}>{busy ? 'Criando…' : 'Criar os 3 banners'}</button></div>
    </form>
  );
}

export const FORMAT_ORDER = DIVULGACAO_FORMAT_IDS;
export { dimensionsLabel };

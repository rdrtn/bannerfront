import { DIVULGACAO_FORMAT_IDS, dimensionsLabel } from '@bannerfront/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { SortTh, useSortedRows } from '../sort';
import { useAuth } from '../auth';
import { useCrumbs } from '../Breadcrumb';
import { CreativeForm, type TemplateChoices } from './CreativeForm';

export interface CampaignListItem {
  id: string;
  name: string;
  media: 'divulgacao' | 'avulsa';
  subject: string | null;
  clientName: string;
  templateName: string | null;
  createdAt: string;
  formats: { id: string; formatId: string; label: string }[];
}

const fmtDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const MEDIA_LABEL = { divulgacao: 'Mídia de divulgação', avulsa: 'Mídia avulsa' } as const;

/** Criativos Rápidos: banners criados a partir de um template pronto. */
export function Creatives() {
  useCrumbs([{ label: 'Criativos Rápidos' }]);
  const { can } = useAuth();
  const [campaigns, setCampaigns] = useState<CampaignListItem[] | null>(null);
  const campaignSort = useSortedRows(campaigns, {
    name: (c) => c.name,
    client: (c) => c.clientName,
    media: (c) => MEDIA_LABEL[c.media],
    template: (c) => c.templateName,
    formats: (c) => c.formats.length,
    createdAt: (c) => Date.parse(c.createdAt),
  });
  const [q, setQ] = useState('');
  const [media, setMedia] = useState<'' | 'divulgacao' | 'avulsa'>('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (media) params.set('media', media);
      setCampaigns((await api<{ campaigns: CampaignListItem[] }>('GET', `/api/campaigns${params.size ? `?${params}` : ''}`)).campaigns);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [q, media]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <h1 style={{ whiteSpace: 'nowrap' }}>Criativos Rápidos</h1>
        <div className="spacer" />
        <input type="search" style={{ flex: '1 1 140px', minWidth: 100, maxWidth: 280 }} placeholder="Buscar campanha ou cliente" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={media} onChange={(e) => setMedia(e.target.value as typeof media)} aria-label="Tipo de mídia">
          <option value="">Todas as mídias</option>
          <option value="divulgacao">Mídia de divulgação</option>
          <option value="avulsa">Mídia avulsa</option>
        </select>
        {can('pieces:create') && (
          <div className="btn-pair">
            <Link to="/criativos-rapidos/novo?midia=divulgacao"><button className="primary">Novo Divul</button></Link>
            <Link to="/criativos-rapidos/novo?midia=avulsa"><button className="primary">Novo Avulso</button></Link>
          </div>
        )}
      </div>
      <p className="muted">Escolha um template já pronto, preencha os campos e os banners saem prontos para baixar.</p>
      {error && <p className="error">{error}</p>}
      <div className="card">
        {campaigns === null ? (
          <p className="muted">Carregando…</p>
        ) : campaigns.length === 0 ? (
          <p className="muted">Nenhum criativo ainda.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <SortTh label="Campanha" sortKey="name" sort={campaignSort.sort} onSort={campaignSort.onSort} />
                <SortTh label="Cliente" sortKey="client" sort={campaignSort.sort} onSort={campaignSort.onSort} />
                <SortTh label="Mídia" sortKey="media" sort={campaignSort.sort} onSort={campaignSort.onSort} />
                <SortTh label="Template" sortKey="template" sort={campaignSort.sort} onSort={campaignSort.onSort} />
                <SortTh label="Formatos" sortKey="formats" sort={campaignSort.sort} onSort={campaignSort.onSort} />
                <SortTh label="Criada em" sortKey="createdAt" firstDir="desc" sort={campaignSort.sort} onSort={campaignSort.onSort} />
              </tr>
            </thead>
            <tbody>
              {campaignSort.sorted.map((c) => (
                <tr key={c.id}>
                  <td><Link to={`/criativos-rapidos/${c.id}`}>{c.name}</Link></td>
                  <td>{c.clientName}</td>
                  <td>{MEDIA_LABEL[c.media]}{c.subject ? ` · ${c.subject}` : ''}</td>
                  <td>{c.templateName ?? <span className="muted">(excluído)</span>}</td>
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

/** Tela de criação: escolher o template, preencher e ver o banner mudando ao lado. */
export function NewCreative() {
  const [params] = useSearchParams();
  const midia = params.get('midia');
  const media = midia === 'divulgacao' || midia === 'avulsa' ? midia : null;
  useCrumbs([{ label: 'Criativos Rápidos', to: '/criativos-rapidos' }, { label: media === 'avulsa' ? 'Novo criativo avulso' : media === 'divulgacao' ? 'Novo criativo de divulgação' : 'Novo criativo' }]);
  const navigate = useNavigate();
  const [choices, setChoices] = useState<TemplateChoices | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<TemplateChoices>('GET', '/api/templates?usable=1').then(setChoices).catch((err) => setError(errorMessage(err)));
  }, []);

  async function submit(form: FormData) {
    const r = await api<{ campaign: { id: string }; warnings: string[] }>('POST', '/api/campaigns', form);
    navigate(`/criativos-rapidos/${r.campaign.id}`, { state: { warnings: r.warnings } });
  }

  return (
    <>
      <h1>{media === 'avulsa' ? 'Novo criativo avulso' : media === 'divulgacao' ? 'Novo criativo de divulgação' : 'Novo criativo'}</h1>
      {error && <p className="error">{error}</p>}
      {!choices ? (
        <p className="muted">Carregando…</p>
      ) : (
        <CreativeForm
          choices={choices}
          media={media}
          onSubmit={submit}
          submitLabel={(n) => (n > 1 ? `Criar os ${n} banners` : 'Criar o banner')}
        />
      )}
    </>
  );
}

export const FORMAT_ORDER = DIVULGACAO_FORMAT_IDS;
export { dimensionsLabel };

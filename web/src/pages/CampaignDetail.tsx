import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { logoUrl, type ClientItem } from './Clients';
import { useCrumbs } from '../Breadcrumb';

interface Report {
  ok: boolean;
  errors: string[];
  warnings: string[];
  zipName: string | null;
  totalBytes: number;
  maxBytes: number;
  overBudget: boolean;
  totalDurationMs: number | null;
}

interface Detail {
  campaign: {
    id: string;
    name: string;
    clientId: string | null;
    clientName: string;
    fields: { headline: string | null; ctaText: string | null; logo: { logoId: string } | null; hero: { assetId: string; fileName: string } | null };
    createdAt: string;
    updatedAt: string;
  };
  creatives: { id: string; name: string; formatId: string; formatLabel: string; width: number; height: number; updatedAt: string; report: Report | null }[];
}

const kb = (bytes: number) => `${(bytes / 1000).toFixed(1).replace('.', ',')} KB`;

export function CampaignDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const initial = (location.state ?? {}) as { warnings?: string[]; missingFormats?: string[] };
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>(initial.warnings ?? []);
  const [missing] = useState<string[]>(initial.missingFormats ?? []);
  useCrumbs([{ label: 'Criativos', to: '/criativos' }, { label: data?.campaign.name ?? 'Campanha' }]);

  const load = useCallback(async () => {
    try {
      setData(await api<Detail>('GET', `/api/campaigns/${id}`));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  async function remove() {
    if (!data || !confirm(`Excluir a campanha "${data.campaign.name}" e os banners dela? Esta ação não pode ser desfeita.`)) return;
    try {
      await api('DELETE', `/api/campaigns/${id}`);
      navigate('/criativos');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Carregando…</p>;
  const { campaign, creatives } = data;
  const downloadable = creatives.filter((c) => c.report?.ok).length;

  return (
    <>
      <div className="row">
        <h1>{campaign.name}</h1>
        <span className="muted">{campaign.clientName}</span>
        <div className="spacer" />
        {downloadable > 0 && <a href={`/api/campaigns/${campaign.id}/package`}><button className="primary">Baixar os {downloadable} ZIPs</button></a>}
        {can('projects:delete') && <button className="danger" onClick={() => void remove()}>Excluir campanha</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {missing.length > 0 && (
        <p className="notice">Sem template para: {missing.join(', ')}. Peça a um Designer para criar (menu Templates) e crie a campanha de novo, ou monte esse formato à parte.</p>
      )}
      {notes.length > 0 && (
        <ul className="ed-warn">{notes.map((n, i) => <li key={i}>⚠ {n}</li>)}</ul>
      )}

      <div className="creatives">
        {creatives.map((c) => (
          <div className="card creative" key={c.id}>
            <div className="row" style={{ marginBottom: '.4rem' }}>
              <h3 style={{ margin: 0 }}>{c.formatLabel}</h3>
              <span className="muted small">{c.width}x{c.height}</span>
            </div>
            <Preview src={`/api/campaigns/${campaign.id}/creatives/${c.id}/preview/index.html?v=${encodeURIComponent(campaign.updatedAt)}-${encodeURIComponent(c.updatedAt)}`} width={c.width} height={c.height} />
            {c.report && <ReportView report={c.report} />}
            <div className="row" style={{ marginTop: '.6rem', marginBottom: 0 }}>
              {c.report?.ok ? (
                <a href={`/api/campaigns/${campaign.id}/creatives/${c.id}/download`}><button>Baixar ZIP</button></a>
              ) : (
                <button disabled>Baixar ZIP</button>
              )}
              {can('projects:read') && <Link to={`/projetos/${c.id}`}><button>{can('projects:write') ? 'Editar no editor' : 'Ver no editor'}</button></Link>}
            </div>
          </div>
        ))}
      </div>

      {can('pieces:create') && <EditFields detail={data} onSaved={(d, w) => { setData(d); setNotes(w); }} onError={setError} />}
    </>
  );
}

function Preview({ src, width, height }: { src: string; width: number; height: number }) {
  const scale = Math.min(1, 460 / width);
  return (
    <div className="preview" style={{ width: Math.round(width * scale), height: Math.round(height * scale) }}>
      <iframe
        title="Pré-visualização"
        src={src}
        width={width}
        height={height}
        sandbox="allow-scripts allow-same-origin"
        style={{ transform: `scale(${scale})`, transformOrigin: '0 0' }}
      />
    </div>
  );
}

function ReportView({ report }: { report: Report }) {
  return (
    <div className="report">
      {report.ok ? (
        <div className={report.overBudget ? 'weight over' : 'weight'}>
          <strong>{kb(report.totalBytes)}</strong> de {kb(report.maxBytes)} {report.overBudget ? '— acima do limite' : '— dentro do limite'}
        </div>
      ) : null}
      {report.zipName && <div className="muted small">{report.zipName}.zip</div>}
      {report.errors.map((e, i) => <p className="error small" key={`e${i}`}>{e}</p>)}
      {report.warnings.map((w, i) => <p className="warn small" key={`w${i}`}>⚠ {w}</p>)}
    </div>
  );
}

function EditFields({ detail, onSaved, onError }: { detail: Detail; onSaved(d: Detail, warnings: string[]): void; onError(m: string | null): void }) {
  const { campaign } = detail;
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [headline, setHeadline] = useState(campaign.fields.headline ?? '');
  const [ctaText, setCtaText] = useState(campaign.fields.ctaText ?? '');
  const [logoId, setLogoId] = useState(campaign.fields.logo?.logoId ?? '');
  const [busy, setBusy] = useState(false);
  const heroRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ clients: ClientItem[] }>('GET', '/api/clients').then((r) => setClients(r.clients)).catch(() => undefined);
  }, []);
  const logos = clients.find((c) => c.id === campaign.clientId)?.logos ?? [];

  async function submit(e: FormEvent) {
    e.preventDefault();
    onError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.set('payload', JSON.stringify({ headline, ctaText, ...(logoId ? { logoId } : {}) }));
      const hero = heroRef.current?.files?.[0];
      if (hero) form.set('hero', hero);
      const r = await api<Detail & { warnings: string[] }>('PUT', `/api/campaigns/${campaign.id}`, form);
      if (heroRef.current) heroRef.current.value = '';
      onSaved({ campaign: r.campaign, creatives: r.creatives }, r.warnings);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card grid" onSubmit={submit}>
      <h3 style={{ margin: 0 }}>Campos da campanha</h3>
      <p className="muted small" style={{ margin: 0 }}>Ao atualizar, os três banners recebem os novos textos e imagens. Ajustes de posição e animação feitos no editor continuam.</p>
      <label>Chamada<textarea value={headline} onChange={(e) => setHeadline(e.target.value)} rows={3} maxLength={400} /></label>
      <label>Texto do botão<input value={ctaText} onChange={(e) => setCtaText(e.target.value)} maxLength={80} /></label>
      {logos.length > 0 && (
        <label>
          Logotipo
          <span className="logo-choice">
            <select value={logoId} onChange={(e) => setLogoId(e.target.value)}>
              {!campaign.fields.logo && <option value="">Do template</option>}
              {logos.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
            {logoId && <img src={logoUrl(logoId)} alt="" className="logo-pick" />}
          </span>
        </label>
      )}
      <label>
        Imagem principal
        <input type="file" accept="image/png,image/jpeg,image/webp" ref={heroRef} />
        {campaign.fields.hero && <span className="muted small">Atual: {campaign.fields.hero.fileName}. Envie outra para trocar.</span>}
      </label>
      <div><button className="primary" disabled={busy}>{busy ? 'Atualizando…' : 'Atualizar os banners'}</button></div>
    </form>
  );
}

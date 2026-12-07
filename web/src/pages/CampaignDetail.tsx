import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { useCrumbs } from '../Breadcrumb';
import { CreativeForm, type EditTarget } from './CreativeForm';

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
    media: 'divulgacao' | 'avulsa';
    subject: string | null;
    clientId: string | null;
    clientName: string;
    packId: string | null;
    templateId: string | null;
    templateName: string | null;
    fields: {
      headline: string | null;
      ctaText: string | null;
      logo: { logoId: string } | null;
      hero: { assetId: string; fileName: string; width: number; height: number } | null;
      framing: Record<string, { x: number; y: number; zoom: number }>;
      ctaMove?: Record<string, { dx: number; dy: number }>;
    };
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
  const initial = (location.state ?? {}) as { warnings?: string[] };
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>(initial.warnings ?? []);
  useCrumbs([{ label: 'Criativos Rápidos', to: '/criativos-rapidos' }, { label: data?.campaign.name ?? 'Campanha' }]);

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
      navigate('/criativos-rapidos');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Carregando…</p>;
  const { campaign, creatives } = data;
  const downloadable = creatives.filter((c) => c.report?.ok).length;

  /** Um ZIP por formato: dispara um download de cada vez (o navegador pode pedir permissão uma vez). */
  function downloadEach() {
    creatives
      .filter((c) => c.report?.ok)
      .forEach((c, i) => {
        window.setTimeout(() => {
          const a = document.createElement('a');
          a.href = `/api/campaigns/${campaign.id}/creatives/${c.id}/download`;
          a.download = '';
          document.body.appendChild(a);
          a.click();
          a.remove();
        }, i * 500);
      });
  }

  // Duas colunas: cada banner vai para a coluna mais baixa, para os previews ficarem juntos.
  const columns: (typeof creatives)[] = [[], []];
  const heights = [0, 0];
  for (const c of creatives) {
    const k = heights[0] <= heights[1] ? 0 : 1;
    columns[k]!.push(c);
    heights[k]! += Math.round(c.height * Math.min(1, 460 / c.width)) + 170;
  }

  return (
    <>
      <div className="row">
        <h1>{campaign.name}</h1>
        <span className="muted">{campaign.clientName}{campaign.subject ? ` · ${campaign.subject}` : ''}</span>
        <span className="badge">{campaign.media === 'avulsa' ? 'Mídia avulsa' : 'Mídia de divulgação'}</span>
        <div className="spacer" />
        {downloadable > 1 && (
          <button className="primary" onClick={downloadEach} title="Baixa um ZIP por formato, cada um com o nome oficial">Baixar os {downloadable} individualmente</button>
        )}
        {downloadable > 0 && (
          <a href={`/api/campaigns/${campaign.id}/package`}><button title={downloadable > 1 ? 'Um único ZIP com os ZIPs de cada formato dentro' : undefined}>{downloadable > 1 ? `Baixar os ${downloadable} em um ZIP` : 'Baixar ZIP'}</button></a>
        )}
        {can('projects:delete') && <button className="danger" onClick={() => void remove()}>Excluir campanha</button>}
      </div>
      {error && <p className="error">{error}</p>}
      <p className="muted small">Template: {campaign.templateName ?? 'excluído (os banners continuam valendo)'}</p>
      {notes.length > 0 && (
        <ul className="ed-warn">{notes.map((n, i) => <li key={i}>⚠ {n}</li>)}</ul>
      )}

      <div className="creatives">
        {columns.filter((col) => col.length > 0).map((col, ci) => (
          <div className="creatives-col" key={ci}>
        {col.map((c) => (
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
              {can('projects:read') && <Link to={`/animacoes/${c.id}`}><button>{can('projects:write') ? 'Editar no editor' : 'Ver no editor'}</button></Link>}
            </div>
          </div>
        ))}
          </div>
        ))}
      </div>

      {can('pieces:create') && <EditFields detail={data} onSaved={(d, w) => { setData(d); setNotes(w); }} />}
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

function EditFields({ detail, onSaved }: { detail: Detail; onSaved(d: Detail, warnings: string[]): void }) {
  const { campaign, creatives } = detail;
  const [templateSources, setTemplateSources] = useState<EditTarget['templateSources'] | null>(null);

  // Os formatos do template de origem (se ainda existir) dão o enquadramento padrão ao trocar a foto.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (campaign.packId) {
          const r = await api<{ pack: { formats: { projectId: string; formatId: string; label: string }[] } }>('GET', `/api/template-packs/${campaign.packId}`);
          if (!cancelled) setTemplateSources(r.pack.formats.map((f) => ({ formatId: f.formatId, label: f.label, projectId: f.projectId })));
        } else if (campaign.templateId && creatives[0]) {
          if (!cancelled) setTemplateSources([{ formatId: creatives[0].formatId, label: creatives[0].formatLabel, projectId: campaign.templateId }]);
        } else if (!cancelled) setTemplateSources([]);
      } catch {
        if (!cancelled) setTemplateSources([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [campaign.packId, campaign.templateId, creatives]);

  if (!campaign.fields.hero || !campaign.clientId || !campaign.fields.logo || templateSources === null) return null;
  const target: EditTarget = {
    campaignId: campaign.id,
    media: campaign.media,
    name: campaign.name,
    subject: campaign.subject,
    clientId: campaign.clientId,
    headline: campaign.fields.headline ?? '',
    ctaText: campaign.fields.ctaText ?? '',
    logoId: campaign.fields.logo.logoId,
    framing: campaign.fields.framing,
    ctaMove: campaign.fields.ctaMove ?? {},
    hero: campaign.fields.hero,
    creatives: creatives.map((c) => ({ formatId: c.formatId, label: c.formatLabel, projectId: c.id })),
    templateSources,
  };

  async function submit(form: FormData) {
    const r = await api<Detail & { warnings: string[] }>('PUT', `/api/campaigns/${campaign.id}`, form);
    onSaved({ campaign: r.campaign, creatives: r.creatives }, r.warnings);
  }

  return (
    <>
      <h2 style={{ marginTop: '1.5rem' }}>Editar campos</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Ao atualizar, os banners recebem os novos textos e imagens. Ajustes de posição e animação feitos no editor continuam. Trocar a imagem principal reinicia o enquadramento.
      </p>
      <CreativeForm
        key={`${campaign.id}:${campaign.updatedAt}`}
        mode="edit"
        edit={target}
        onSubmit={submit}
        submitLabel={(n) => (n > 1 ? `Atualizar os ${n} banners` : 'Atualizar o banner')}
      />
    </>
  );
}

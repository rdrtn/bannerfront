import { dimensionsLabel } from '@bannerfront/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';

interface BannerItem {
  id: string;
  name: string;
  origin: 'criativo' | 'animacao';
  campaignId: string | null;
  campaignName: string | null;
  client: string | null;
  subject: string | null;
  media: 'divulgacao' | 'avulsa';
  formatId: string;
  width: number;
  height: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

interface BannerPage {
  banners: BannerItem[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

const ORIGIN_LABEL = { criativo: 'Criativo Rápido', animacao: 'Animação' } as const;
const MEDIA_LABEL = { divulgacao: 'Divulgação', avulsa: 'Avulsa' } as const;
const fmtDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const PAGE_SIZE = 25;

/** Listagem corrida de todos os banners do sistema (só do administrador). */
export function Banners() {
  const [data, setData] = useState<BannerPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [origin, setOrigin] = useState<'all' | 'criativo' | 'animacao'>('all');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), origin });
      if (q.trim()) params.set('q', q.trim());
      setData(await api<BannerPage>('GET', `/api/system/banners?${params}`));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [q, origin, page]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <>
      <div className="row">
        <h2 style={{ margin: 0 }}>Banners gerados</h2>
        <span className="muted small">{data ? `${data.total} banner(s)` : ''}</span>
        <div className="spacer" />
        <select value={origin} onChange={(e) => { setOrigin(e.target.value as typeof origin); setPage(1); }} aria-label="Origem">
          <option value="all">Todas as origens</option>
          <option value="criativo">Criativos Rápidos</option>
          <option value="animacao">Animações</option>
        </select>
        <input type="search" placeholder="Buscar por nome, cliente, assunto, campanha ou autor" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Buscar banners" />
      </div>
      <p className="muted small">Todos os banners criados no sistema, do mais recente para o mais antigo (templates não entram). Visível só para o administrador.</p>
      {error && <p className="error">{error}</p>}
      <div className="card">
        {data === null ? (
          <p className="muted">Carregando…</p>
        ) : data.banners.length === 0 ? (
          <p className="muted">Nenhum banner encontrado.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Criado em</th><th>Banner</th><th>Origem</th><th>Cliente</th><th>Mídia</th><th>Formato</th><th>Criado por</th><th /></tr>
            </thead>
            <tbody>
              {data.banners.map((b) => (
                <tr key={b.id}>
                  <td>{fmtDate(b.createdAt)}</td>
                  <td>
                    <Link to={`/animacoes/${b.id}`}>{b.name}</Link>
                    {(b.subject || b.campaignName) && <div className="muted small">{b.origin === 'criativo' && b.campaignName ? `Campanha: ${b.campaignName}` : b.subject}{b.origin === 'criativo' && b.subject ? ` · ${b.subject}` : ''}</div>}
                  </td>
                  <td>{b.campaignId ? <Link to={`/criativos-rapidos/${b.campaignId}`}>{ORIGIN_LABEL[b.origin]}</Link> : ORIGIN_LABEL[b.origin]}</td>
                  <td>{b.client ?? 'Sem cliente'}</td>
                  <td>{MEDIA_LABEL[b.media]}</td>
                  <td>{dimensionsLabel(b.width, b.height)}</td>
                  <td>{b.createdBy ?? '—'}</td>
                  <td className="right">
                    <a href={b.campaignId ? `/api/campaigns/${b.campaignId}/creatives/${b.id}/download` : `/api/projects/${b.id}/export/download`}><button className="mini">Baixar ZIP</button></a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.pages > 1 && (
        <div className="pager">
          <div className="spacer" />
          <button className="mini" disabled={page <= 1} onClick={() => setPage(1)} aria-label="Primeira página">«</button>
          <button className="mini" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
          <span className="small">Página {data.page} de {data.pages}</span>
          <button className="mini" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Próxima</button>
          <button className="mini" disabled={page >= data.pages} onClick={() => setPage(data.pages)} aria-label="Última página">»</button>
        </div>
      )}
    </>
  );
}

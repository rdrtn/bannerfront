import { dimensionsLabel } from '@bannerfront/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { SortTh, useServerSort, type SortDir } from '../sort';
import { useDialog, useToast } from '../Feedback';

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
const PAGE_SIZES = [25, 50, 100] as const;
type BannerSort = 'createdAt' | 'name' | 'origin' | 'client' | 'media' | 'format' | 'createdBy';

/** Listagem corrida de todos os banners do sistema (só do administrador). */
export function Banners() {
  const [data, setData] = useState<BannerPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [origin, setOrigin] = useState<'all' | 'criativo' | 'animacao'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const bannerSort = useServerSort<BannerSort>();
  const sortBy = (key: BannerSort, firstDir?: SortDir) => {
    bannerSort.onSort(key, firstDir);
    setPage(1);
  };
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const dialog = useDialog();
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), origin });
      if (q.trim()) params.set('q', q.trim());
      if (bannerSort.sort) {
        params.set('sort', bannerSort.sort.key);
        params.set('dir', bannerSort.sort.dir);
      }
      setData(await api<BannerPage>('GET', `/api/system/banners?${params}`));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [q, origin, page, pageSize, bannerSort.sort]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  const pageIds = data?.banners.map((b) => b.id) ?? [];
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const toggleOne = (id: string) => setSelected((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  /** Liga ou desliga todos os banners desta página (a seleção de outras páginas é mantida). */
  const toggleAll = () => setSelected((cur) => {
    const next = new Set(cur);
    for (const id of pageIds) { if (allOnPage) next.delete(id); else next.add(id); }
    return next;
  });

  /** Baixa o ZIP (um ZIP com o ZIP de cada banner) de uma lista de banners. */
  async function downloadMany(ids: string[]) {
    setBusy(true);
    try {
      const res = await fetch('/api/system/banners/download', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.message ?? `Erro ${res.status}`);
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'banners.zip';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      const skipped = Number(res.headers.get('x-export-problems') ?? 0);
      if (skipped > 0) toast(`${skipped} banner(s) não puderam ser exportados e ficaram de fora do ZIP (ex.: sem camadas).`, 'info');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function removeMany(ids: string[], label: string) {
    const ok = await dialog.confirm({
      title: ids.length === 1 ? 'Excluir banner' : 'Excluir banners',
      message: ids.length === 1
        ? `Excluir o banner "${label}"? Não dá para desfazer. Se for o último banner da campanha, a campanha também some.`
        : `Excluir ${ids.length} banners selecionados? Não dá para desfazer. Campanhas que ficarem sem banners também somem.`,
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api<{ deleted: number; campaignsRemoved: number }>('POST', '/api/system/banners/delete', { ids });
      toast(`${r.deleted} banner(s) excluído(s)${r.campaignsRemoved ? ` e ${r.campaignsRemoved} campanha(s) sem banners removida(s)` : ''}.`, 'ok');
      setSelected((cur) => { const next = new Set(cur); for (const id of ids) next.delete(id); return next; });
      // Se esvaziou a página (e não é a primeira), volta uma página.
      if (data && data.banners.length === ids.filter((id) => pageIds.includes(id)).length && page > 1) setPage(page - 1);
      else await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  const selectedIds = [...selected];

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
        <input type="search" placeholder="Buscar por nome, cliente ou campanha" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Buscar banners" />
      </div>
      <p className="muted small">Todos os banners criados no sistema, do mais recente para o mais antigo (templates não entram). Visível só para o administrador.</p>
      {error && <p className="error">{error}</p>}
      <div className="row bulk-bar">
        <button className="mini" onClick={toggleAll} disabled={pageIds.length === 0}>{allOnPage ? 'Desmarcar todos' : 'Selecionar todos'}</button>
        <span className="muted small">{selectedIds.length === 0 ? 'Nenhum banner selecionado' : `${selectedIds.length} selecionado(s)`}</span>
        <div className="spacer" />
        <button className="mini" disabled={busy || selectedIds.length === 0} onClick={() => void downloadMany(selectedIds)}>Baixar todos os selecionados</button>
        <button className="mini danger" disabled={busy || selectedIds.length === 0} onClick={() => void removeMany(selectedIds, '')}>Excluir todos os selecionados</button>
      </div>
      <div className="card">
        {data === null ? (
          <p className="muted">Carregando…</p>
        ) : data.banners.length === 0 ? (
          <p className="muted">Nenhum banner encontrado.</p>
        ) : (
          <table>
            <thead>
              <tr><th className="check-col"><input type="checkbox" checked={allOnPage} onChange={toggleAll} aria-label="Selecionar todos desta página" /></th><SortTh label="Criado em" sortKey="createdAt" firstDir="desc" sort={bannerSort.sort} onSort={sortBy} /><SortTh label="Banner" sortKey="name" sort={bannerSort.sort} onSort={sortBy} /><SortTh label="Origem" sortKey="origin" sort={bannerSort.sort} onSort={sortBy} /><SortTh label="Cliente" sortKey="client" sort={bannerSort.sort} onSort={sortBy} /><SortTh label="Mídia" sortKey="media" sort={bannerSort.sort} onSort={sortBy} /><SortTh label="Formato" sortKey="format" sort={bannerSort.sort} onSort={sortBy} /><SortTh label="Criado por" sortKey="createdBy" sort={bannerSort.sort} onSort={sortBy} /><th /></tr>
            </thead>
            <tbody>
              {data.banners.map((b) => (
                <tr key={b.id} className={selected.has(b.id) ? 'selected' : undefined}>
                  <td className="check-col"><input type="checkbox" checked={selected.has(b.id)} onChange={() => toggleOne(b.id)} aria-label={`Selecionar ${b.name}`} /></td>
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
                    <a href={b.campaignId ? `/api/campaigns/${b.campaignId}/creatives/${b.id}/download` : `/api/projects/${b.id}/export/download`}><button className="mini">Baixar ZIP</button></a>{' '}
                    <button className="mini danger" disabled={busy} onClick={() => void removeMany([b.id], b.name)}>Excluir</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.total > 0 && (
        <div className="pager">
          <label className="small row" style={{ margin: 0, gap: '.4rem' }}>
            Por página
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} aria-label="Itens por página">
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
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
      )}
    </>
  );
}

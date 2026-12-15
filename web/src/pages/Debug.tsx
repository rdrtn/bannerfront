import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { setDebugEnabled } from '../debug';
import { useDialog, useToast } from '../Feedback';
import { SortTh, useServerSort, type SortDir } from '../sort';

interface LogEntry {
  id: number;
  createdAt: string;
  level: 'error' | 'warn' | 'info';
  source: 'server' | 'client';
  userName: string | null;
  method: string | null;
  path: string | null;
  status: number | null;
  durationMs: number | null;
  message: string;
  details: unknown;
}
interface LogPage {
  entries: LogEntry[];
  total: number;
  page: number;
  pages: number;
  enabled: boolean;
  retentionDays: number;
  maxRows: number;
}

const LEVEL_LABEL = { error: 'Erro', warn: 'Aviso', info: 'Info' } as const;
const SOURCE_LABEL = { server: 'Servidor', client: 'Navegador' } as const;
const fmt = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });

/** Sistema › Debug (administrador): liga/desliga o registro e mostra os logs. */
export function Debug() {
  const [data, setData] = useState<LogPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState<'all' | 'error' | 'warn' | 'info'>('all');
  const [source, setSource] = useState<'all' | 'server' | 'client'>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const logSort = useServerSort<'createdAt' | 'level' | 'source' | 'user' | 'path' | 'message'>();
  const sortBy = (key: 'createdAt' | 'level' | 'source' | 'user' | 'path' | 'message', firstDir?: SortDir) => {
    logSort.onSort(key, firstDir);
    setPage(1);
  };
  const [busy, setBusy] = useState(false);
  const dialog = useDialog();
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '50', level, source });
      if (q.trim()) params.set('q', q.trim());
      if (logSort.sort) {
        params.set('sort', logSort.sort.key);
        params.set('dir', logSort.sort.dir);
      }
      const r = await api<LogPage>('GET', `/api/debug/logs?${params}`);
      setData(r);
      setDebugEnabled(r.enabled);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [page, level, source, q, logSort.sort]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), q ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [load, q]);

  async function toggle(enabled: boolean) {
    setBusy(true);
    try {
      await api('PUT', '/api/debug/status', { enabled });
      setDebugEnabled(enabled);
      toast(enabled ? 'Debug ligado.' : 'Debug desligado. O que já foi registrado continua na lista.', 'ok');
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    const ok = await dialog.confirm({ title: 'Limpar registro', message: 'Apagar todas as linhas do registro de debug? Não dá para desfazer.', confirmLabel: 'Limpar', danger: true });
    if (!ok) return;
    try {
      const r = await api<{ removed: number }>('DELETE', '/api/debug/logs');
      toast(`${r.removed} linha(s) apagada(s).`, 'ok');
      setPage(1);
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  const enabled = data?.enabled ?? false;

  return (
    <>
      <div className="card">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div>
            <h2 style={{ margin: 0 }}>Debug {enabled && <span className="badge ok">ligado</span>}</h2>
            <p className="muted small" style={{ margin: '.3rem 0 0' }}>
              Ligado, o sistema registra respostas de falha (4xx e 5xx), requisições lentas (mais de 2 s) e erros do navegador de qualquer pessoa, com a tela, a build e,
              no editor, o projeto e a camada selecionada. Senhas e cookies nunca são gravados. O registro guarda {data?.retentionDays ?? 7} dias ou {data?.maxRows ?? 5000} linhas
              (o que estourar primeiro). Quando está ligado, o selo de build no canto da tela mostra a flag <strong>Debug</strong>.
            </p>
          </div>
          <div className="spacer" />
          <button className={enabled ? '' : 'primary'} disabled={busy || data === null} onClick={() => void toggle(!enabled)}>
            {enabled ? 'Desligar debug' : 'Ligar debug'}
          </button>
        </div>
      </div>

      <div className="row" style={{ marginBottom: '.6rem' }}>
        <h2 style={{ margin: 0 }}>Registro</h2>
        <span className="muted small">{data ? `${data.total} linha(s)` : ''}</span>
        <div className="spacer" />
        <select value={level} onChange={(e) => { setLevel(e.target.value as typeof level); setPage(1); }} aria-label="Nível">
          <option value="all">Todos os níveis</option>
          <option value="error">Erros</option>
          <option value="warn">Avisos</option>
          <option value="info">Info</option>
        </select>
        <select value={source} onChange={(e) => { setSource(e.target.value as typeof source); setPage(1); }} aria-label="Origem">
          <option value="all">Servidor e navegador</option>
          <option value="server">Só servidor</option>
          <option value="client">Só navegador</option>
        </select>
        <input type="search" style={{ width: 240, minWidth: 0 }} placeholder="Buscar mensagem, rota ou pessoa" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Buscar no registro" />
        <button className="mini" onClick={() => void load()}>Atualizar</button>
        <a href="/api/debug/logs/download"><button className="mini">Baixar JSON</button></a>
        <button className="mini danger" onClick={() => void clearAll()} disabled={!data || data.total === 0}>Limpar</button>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="card">
        {data === null ? (
          <p className="muted">Carregando…</p>
        ) : data.entries.length === 0 ? (
          <p className="muted">{enabled ? 'Nada registrado ainda.' : 'Nada registrado. Ligue o debug para começar a registrar.'}</p>
        ) : (
          <table className="debug-table">
            <thead>
              <tr>
                <SortTh label="Quando" sortKey="createdAt" firstDir="desc" sort={logSort.sort} onSort={sortBy} />
                <SortTh label="Nível" sortKey="level" sort={logSort.sort} onSort={sortBy} />
                <SortTh label="Origem" sortKey="source" sort={logSort.sort} onSort={sortBy} />
                <SortTh label="Pessoa" sortKey="user" sort={logSort.sort} onSort={sortBy} />
                <SortTh label="Rota" sortKey="path" sort={logSort.sort} onSort={sortBy} />
                <SortTh label="Mensagem" sortKey="message" sort={logSort.sort} onSort={sortBy} />
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <Fragment key={e.id}>
                  <tr className="debug-row" onClick={() => setOpen(open === e.id ? null : e.id)} style={{ cursor: 'pointer' }}>
                    <td className="nowrap">{fmt(e.createdAt)}</td>
                    <td><span className={`badge debug-${e.level}`}>{LEVEL_LABEL[e.level]}</span></td>
                    <td>{SOURCE_LABEL[e.source]}</td>
                    <td>{e.userName ?? '—'}</td>
                    <td className="debug-path">{e.method ? `${e.method} ` : ''}{e.path ?? '—'}{e.status ? ` · ${e.status}` : ''}{e.durationMs !== null ? ` · ${e.durationMs} ms` : ''}</td>
                    <td>{e.message}</td>
                  </tr>
                  {open === e.id && (
                    <tr className="debug-detail">
                      <td colSpan={6}>
                        <pre>{e.details === null ? 'Sem detalhes.' : JSON.stringify(e.details, null, 2).replace(/\\n/g, '\n')}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.pages > 1 && (
        <div className="pager">
          <div className="spacer" />
          <button className="mini" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
          <span className="small">Página {data.page} de {data.pages}</span>
          <button className="mini" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Próxima</button>
        </div>
      )}
    </>
  );
}

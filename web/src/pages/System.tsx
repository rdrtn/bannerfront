import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useCrumbs } from '../Breadcrumb';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { SortTh, useSortedRows } from '../sort';

interface Info {
  counts: { users: number; projects: number; fonts: number; activeSessions: number };
  disk: { fontsBytes: number; tempBytes: number };
}
interface AuditEntry {
  id: number;
  action: string;
  entity: string | null;
  userName: string | null;
  createdAt: string;
}

const mb = (b: number) => `${(b / 1_000_000).toFixed(1)} MB`;

const TAB_LABELS: Record<string, string> = { fontes: 'Fontes', programas: 'Programas', usuarios: 'Usuários', geral: 'Geral', banners: 'Banners', debug: 'Debug', preferencias: 'Preferências' };

/** Moldura do menu Sistema: abas por perfil (Fontes e Preferências para todos; Usuários e Geral só para o administrador). */
export function SystemLayout() {
  const { can } = useAuth();
  const { pathname } = useLocation();
  const tab = TAB_LABELS[pathname.split('/')[2] ?? ''];
  useCrumbs([{ label: 'Sistema', to: '/sistema' }, ...(tab ? [{ label: tab }] : [])]);
  return (
    <>
      <h1>Sistema</h1>
      <div className="subtabs">
        {can('fonts:read') && <NavLink to="/sistema/fontes">Fontes</NavLink>}
        {can('programs:read') && <NavLink to="/sistema/programas">Programas</NavLink>}
        {can('users:manage') && <NavLink to="/sistema/usuarios">Usuários</NavLink>}
        {can('system:manage') && <NavLink to="/sistema/banners">Banners</NavLink>}
        {can('system:manage') && <NavLink to="/sistema/geral">Geral</NavLink>}
        {can('system:manage') && <NavLink to="/sistema/debug">Debug</NavLink>}
        <NavLink to="/sistema/preferencias">Preferências</NavLink>
      </div>
      <Outlet />
    </>
  );
}

export function System() {
  const [info, setInfo] = useState<Info | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const auditSort = useSortedRows(audit, { when: (a) => Date.parse(a.createdAt), who: (a) => a.userName, action: (a) => a.action });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setInfo(await api<Info>('GET', '/api/system/info'));
      setAudit((await api<{ entries: AuditEntry[] }>('GET', '/api/audit')).entries);
    } catch (err) {
      setMessage({ ok: false, text: errorMessage(err) });
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function clearTemp() {
    try {
      const r = await api<{ freedBytes: number; expiredSessionsRemoved: number }>('POST', '/api/system/clear-temp');
      setMessage({ ok: true, text: `Liberados ${mb(r.freedBytes)}; ${r.expiredSessionsRemoved} sessões vencidas removidas.` });
      await load();
    } catch (err) {
      setMessage({ ok: false, text: errorMessage(err) });
    }
  }

  return (
    <>
      {message && <p className={message.ok ? 'ok' : 'error'}>{message.text}</p>}
      {info && (
        <div className="card">
          <p>
            {info.counts.users} usuários · {info.counts.projects} animações e templates · {info.counts.fonts} fontes · {info.counts.activeSessions} sessões ativas
          </p>
          <p className="muted">Fontes em disco: {mb(info.disk.fontsBytes)} · Arquivos temporários: {mb(info.disk.tempBytes)}</p>
          <button onClick={() => void clearTemp()}>Limpar temporários</button>
        </div>
      )}
      <div className="card">
        <h2>Registro de atividades <span className="muted small">(últimas 200)</span></h2>
        <table>
          <thead>
            <tr>
              <SortTh label="Quando" sortKey="when" firstDir="desc" sort={auditSort.sort} onSort={auditSort.onSort} />
              <SortTh label="Quem" sortKey="who" sort={auditSort.sort} onSort={auditSort.onSort} />
              <SortTh label="Ação" sortKey="action" sort={auditSort.sort} onSort={auditSort.onSort} />
            </tr>
          </thead>
          <tbody>
            {auditSort.sorted.map((a) => (
              <tr key={a.id}>
                <td className="small">{new Date(a.createdAt).toLocaleString('pt-BR')}</td>
                <td>{a.userName ?? '—'}</td>
                <td>{a.action}{a.entity && <span className="muted small"> · {a.entity}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

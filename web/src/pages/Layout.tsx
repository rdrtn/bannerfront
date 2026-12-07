import { ROLE_LABELS, type Permission } from '@bannerfront/shared';
import { NavLink, Outlet } from 'react-router-dom';
import { CrumbBar } from '../Breadcrumb';
import { useAuth } from '../auth';

const LINKS: { to: string; label: string; permission?: Permission }[] = [
  { to: '/animacoes', label: 'Animações', permission: 'projects:read' },
  { to: '/criativos-rapidos', label: 'Criativos Rápidos', permission: 'creatives:read' },
  { to: '/templates', label: 'Templates', permission: 'templates:write' },
  { to: '/clientes', label: 'Clientes', permission: 'clients:read' },
  { to: '/sistema', label: 'Sistema' },
];

export function Layout() {
  const { user, logout, can } = useAuth();
  return (
    <div className="shell">
      <CrumbBar />
      <header className="topbar">
        <NavLink to="/" end className="brand" title="Home"><img src="/framer-logo.png" alt="Framer" /></NavLink>
        <nav>
          {LINKS.filter((l) => !l.permission || can(l.permission)).map((l) => (
            <NavLink key={l.to} to={l.to} className={({ isActive }) => (isActive ? 'active' : '')}>
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="spacer" />
        <NavLink to="/conta" className="user">
          {user!.name} <span className="muted">· {ROLE_LABELS[user!.role]}</span>
        </NavLink>
        <button onClick={() => void logout()}>Sair</button>
      </header>
      <main>
        <Outlet />
      </main>
    </div>
  );
}

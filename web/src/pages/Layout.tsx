import { ROLE_LABELS, type Permission } from '@bannerfront/shared';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { CrumbBar } from '../Breadcrumb';
import { useAuth } from '../auth';
import { useTheme } from '../theme';
import { BrandLogo } from '../BrandLogo';

const LINKS: { to: string; label: string; permission?: Permission }[] = [
  { to: '/animacoes', label: 'Animações', permission: 'projects:read' },
  { to: '/criativos-rapidos', label: 'Criativos Rápidos', permission: 'creatives:read' },
  { to: '/templates', label: 'Templates', permission: 'templates:write' },
  { to: '/clientes', label: 'Clientes', permission: 'clients:read' },
  { to: '/sistema', label: 'Sistema' },
];

export function Layout() {
  const { user, logout, can } = useAuth();
  const { theme, toggle } = useTheme();
  const location = useLocation();
  return (
    <div className="shell">
      <CrumbBar />
      <header className="topbar">
        <NavLink to="/" end className="brand" title="Home"><BrandLogo /></NavLink>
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
        <button className="theme-toggle" onClick={toggle} title={theme === 'dark' ? 'Mudar para o modo claro' : 'Mudar para o modo escuro'} aria-label={theme === 'dark' ? 'Mudar para o modo claro' : 'Mudar para o modo escuro'}>
          {theme === 'dark' ? '☀' : '☾'}
        </button>
        <button onClick={() => void logout()}>Sair</button>
      </header>
      {/* A chave é o caminho: a cada tela nova o conteúdo é montado de novo e entra com fade. */}
      <main key={location.pathname} className="page-fade">
        <Outlet />
      </main>
    </div>
  );
}

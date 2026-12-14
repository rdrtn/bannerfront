import type { Permission } from '@bannerfront/shared';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useAuth } from './auth';
import { Layout } from './pages/Layout';
import { Login } from './pages/Login';
import { Projects } from './pages/Projects';
import { Fonts } from './pages/Fonts';
import { Users } from './pages/Users';
import { Debug } from './pages/Debug';
import { System, SystemLayout } from './pages/System';
import { Home } from './pages/Home';
import { Preferences } from './pages/Preferences';
import { Account } from './pages/Account';
import { Creatives, NewCreative } from './pages/Creatives';
import { CampaignDetail } from './pages/CampaignDetail';
import { Templates } from './pages/Templates';
import { Banners } from './pages/Banners';
import { Clients, Programs } from './pages/Clients';
import { Editor } from './editor/Editor';

/** Os endereços antigos (/criativos) agora são /criativos-rapidos. */
function RedirectCreative() {
  const { id } = useParams();
  return <Navigate to={id ? `/criativos-rapidos/${id}` : '/criativos-rapidos'} replace />;
}

/** Os endereços antigos (/projetos) agora são /animacoes. */
function RedirectAnimation() {
  const { id } = useParams();
  return <Navigate to={id ? `/animacoes/${id}` : '/animacoes'} replace />;
}

function Guard({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = useAuth();
  return can(permission) ? <>{children}</> : <Navigate to="/" replace />;
}

export function App() {
  const { user, loading } = useAuth();
  if (loading) return <div className="center muted">Carregando…</div>;
  if (!user) return <Login />;

  return (
    <Routes>
      <Route path="animacoes/:id" element={<Guard permission="projects:read"><Editor /></Guard>} />
      <Route path="projetos/:id" element={<RedirectAnimation />} />
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="animacoes" element={<Guard permission="projects:read"><Projects /></Guard>} />
        <Route path="projetos" element={<RedirectAnimation />} />
        <Route path="criativos-rapidos" element={<Guard permission="creatives:read"><Creatives /></Guard>} />
        <Route path="criativos-rapidos/novo" element={<Guard permission="pieces:create"><NewCreative /></Guard>} />
        <Route path="criativos-rapidos/:id" element={<Guard permission="creatives:read"><CampaignDetail /></Guard>} />
        <Route path="criativos" element={<RedirectCreative />} />
        <Route path="criativos/:id" element={<RedirectCreative />} />
        <Route path="templates" element={<Guard permission="templates:write"><Templates /></Guard>} />
        <Route path="clientes" element={<Guard permission="clients:read"><Clients /></Guard>} />
        <Route path="fontes" element={<Navigate to="/sistema/fontes" replace />} />
        <Route path="usuarios" element={<Navigate to="/sistema/usuarios" replace />} />
        <Route path="sistema" element={<SystemLayout />}>
          <Route index element={<Navigate to="/sistema/fontes" replace />} />
          <Route path="fontes" element={<Guard permission="fonts:read"><Fonts /></Guard>} />
          <Route path="programas" element={<Guard permission="programs:read"><Programs /></Guard>} />
          <Route path="banners" element={<Guard permission="system:manage"><Banners /></Guard>} />
          <Route path="geral" element={<Guard permission="system:manage"><System /></Guard>} />
          <Route path="debug" element={<Guard permission="system:manage"><Debug /></Guard>} />
          <Route path="usuarios" element={<Guard permission="users:manage"><Users /></Guard>} />
          <Route path="preferencias" element={<Preferences />} />
        </Route>
        <Route path="conta" element={<Account />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

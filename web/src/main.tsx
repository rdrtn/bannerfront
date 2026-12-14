import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { App } from './App';
import { AuthProvider } from './auth';
import { BuildBadge } from './BuildBadge';
import { CrumbsProvider } from './Breadcrumb';
import { FeedbackProvider } from './Feedback';
import { Splash } from './Splash';
import { installDebugCapture } from './debug';
import { initTheme } from './theme';
import './styles.css';

initTheme();

// Roteador de dados: é ele que permite perguntar sobre alterações não salvas ao sair do editor
// (links, breadcrumb, botão Voltar do navegador).
function Root() {
  return (
    <AuthProvider>
      <FeedbackProvider>
        <CrumbsProvider>
          <App />
          <BuildBadge />
          <Splash />
        </CrumbsProvider>
      </FeedbackProvider>
    </AuthProvider>
  );
}

installDebugCapture();

const router = createBrowserRouter([{ path: '*', element: <Root /> }]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

import { dimensionsLabel, type Permission } from '@bannerfront/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useCrumbs } from '../Breadcrumb';
import { useAuth } from '../auth';

type IconName = 'banner' | 'template' | 'play' | 'film' | 'convert' | 'frame' | 'weight' | 'cta' | 'folder' | 'users' | 'grid' | 'gear';

/** Ícones simples de traço (24x24), todos no mesmo estilo. */
const ICONS: Record<IconName, string> = {
  banner: 'M3 7h18v10H3z M7 11h6 M7 14h4',
  template: 'M4 4h16v16H4z M4 10h16 M10 10v10',
  play: 'M8 5v14l11-7z',
  film: 'M4 5h16v14H4z M8 5v14 M16 5v14 M4 9h4 M4 15h4 M16 9h4 M16 15h4',
  convert: 'M4 8h13l-3-3 M20 16H7l3 3',
  frame: 'M4 4h16v16H4z M8 8h8v8H8z',
  weight: 'M5 20h14l-2-11H7z M9 9a3 3 0 0 1 6 0',
  cta: 'M3 9h18v6H3z M8 12h8',
  folder: 'M3 6h6l2 2h10v11H3z',
  users: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M3 19c0-3 3-5 6-5s6 2 6 5 M17 8a2.5 2.5 0 0 1 0 5 M18 15c2 .5 3 2 3 4',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M18.4 5.6l-2.1 2.1 M7.7 16.3l-2.1 2.1',
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

interface HomeCard {
  title: string;
  description: string;
  icon: IconName;
  /** Destino do card. Sem destino, o card aparece como "Em breve". */
  to?: string;
  /** Quem pode usar; sem permissão, qualquer perfil logado. */
  permission?: Permission;
  /** Card que vale por dois (o dobro da largura). */
  wide?: boolean;
}

interface HomeGroup {
  title: string;
  cards: HomeCard[];
}

const GROUPS: HomeGroup[] = [
  {
    title: 'Mídia de divulgação',
    cards: [
      { title: 'Criar banner usando template', description: 'Os 3 banners da campanha a partir de um template.', icon: 'banner', to: '/criativos-rapidos/novo?midia=divulgacao', permission: 'pieces:create', wide: true },
      { title: 'Criar ou editar um template', description: 'Monte o template dos 3 formatos da divulgação.', icon: 'template', to: '/templates?novo=divulgacao', permission: 'templates:write' },
    ],
  },
  {
    title: 'Mídia avulsa',
    cards: [
      { title: 'Criar Animação', description: 'Banner de qualquer tamanho, do zero.', icon: 'play', to: '/animacoes?novo=avulsa', permission: 'projects:write', wide: true },
      { title: 'Criar template de animação', description: 'Template de um banner de formato livre.', icon: 'template', to: '/templates?novo=avulso', permission: 'templates:write' },
      { title: 'Usar template', description: 'Banner avulso a partir de um template.', icon: 'banner', to: '/criativos-rapidos/novo?midia=avulsa', permission: 'pieces:create' },
      { title: 'Converter banner para vídeo', description: 'Transforma um banner animado em MP4.', icon: 'convert', permission: 'pieces:create' },
    ],
  },
  {
    title: 'Correção de material',
    cards: [
      { title: 'Inserir bordas', description: 'Adiciona borda a um banner pronto.', icon: 'frame', permission: 'pieces:create' },
      { title: 'Diminuir peso', description: 'Reduz o peso de um banner que passou do limite.', icon: 'weight', permission: 'pieces:create' },
      { title: 'Inserir CTA', description: 'Acrescenta um botão de chamada a um banner pronto.', icon: 'cta', permission: 'pieces:create' },
    ],
  },
  {
    title: 'Criação de vídeos',
    cards: [
      { title: 'Criar Vídeo', description: 'Vídeo pré-roll a partir do zero.', icon: 'film', permission: 'pieces:create' },
      { title: 'Converter vídeo', description: 'Ajusta um vídeo para outro formato ou peso.', icon: 'convert', permission: 'pieces:create' },
    ],
  },
  {
    title: 'Gerenciador de conteúdo',
    cards: [
      { title: 'Animações', description: 'Seus banners e animações.', icon: 'folder', to: '/animacoes', permission: 'projects:read' },
      { title: 'Clientes', description: 'Clientes e logotipos.', icon: 'users', to: '/clientes', permission: 'clients:read' },
      { title: 'Criativos Rápidos', description: 'Campanhas e banners já criados a partir de templates.', icon: 'grid', to: '/criativos-rapidos', permission: 'creatives:read' },
      { title: 'Opções do sistema', description: 'Fontes, preferências e administração.', icon: 'gear', to: '/sistema' },
    ],
  },
];

interface RecentProject {
  id: string;
  name: string;
  client: string | null;
  width: number;
  height: number;
  kind: 'basic' | 'advanced';
  updatedAt: string;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function CardView({ card }: { card: HomeCard }) {
  const body = (
    <>
      <span className="home-icon"><Icon name={card.icon} /></span>
      <span className="home-card-text">
        {!card.to && <span className="soon">Em breve</span>}
        <strong>{card.title}</strong>
        <span className="muted small">{card.description}</span>
      </span>
    </>
  );
  return card.to ? (
    <Link to={card.to} className={`home-card${card.wide ? ' wide' : ''}`}>{body}</Link>
  ) : (
    <div className={`home-card disabled${card.wide ? ' wide' : ''}`} aria-disabled="true" title="Esta função ainda não está disponível.">{body}</div>
  );
}

/** Página inicial: cards do que o perfil logado pode fazer, mais os projetos mexidos por último (animações). */
export function Home() {
  const { can } = useAuth();
  useCrumbs([]);
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const canProjects = can('projects:read');

  useEffect(() => {
    if (!canProjects) return;
    api<{ projects: RecentProject[] }>('GET', '/api/projects')
      .then((r) => setRecent(r.projects.slice(0, 5)))
      .catch(() => setRecent([]));
  }, [canProjects]);

  const groups = GROUPS.map((g) => ({ ...g, cards: g.cards.filter((c) => !c.permission || can(c.permission)) })).filter((g) => g.cards.length > 0);

  return (
    <div className="home">
      <div className="home-main">
        <h1 className="home-title">O que vamos criar hoje?</h1>

        {groups.map((g) => (
          <section key={g.title} className="home-group">
            <h2>{g.title}</h2>
            <div className="home-cards">
              {g.cards.map((c) => <CardView key={c.title} card={c} />)}
            </div>
          </section>
        ))}
      </div>

      {recent.length > 0 && (
        <aside className="home-side" aria-label="Continuar de onde parou">
          <h2>Continuar de onde parou</h2>
          <div className="recent">
            {recent.map((p) => (
              <Link key={p.id} to={p.kind === 'basic' ? `/animacoes/${p.id}` : '/animacoes'} className="recent-item">
                <strong>{p.name}</strong>
                <span className="muted small">{p.client ?? 'Sem cliente'} · {dimensionsLabel(p.width, p.height)}</span>
                <span className="muted small">{fmtDate(p.updatedAt)}</span>
              </Link>
            ))}
          </div>
          <Link to="/animacoes" className="home-side-all">Ver todas as animações →</Link>
        </aside>
      )}
    </div>
  );
}

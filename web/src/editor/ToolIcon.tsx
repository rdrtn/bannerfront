/** Ícones de traço (24x24) dos botões do card "Elementos", no mesmo estilo dos ícones da Home. */
const PATHS = {
  logo: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z',
  hero: 'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M17.5 9h.01',
  image: 'M4 5h16v14H4z M4 16l4-4 4 4 3-3 5 5 M9 9.5h.01',
  headline: 'M3 11v2a1 1 0 0 0 1 1h2l8 4V6L6 10H4a1 1 0 0 0-1 1z M18 9a4 4 0 0 1 0 6',
  cta: 'M3 9h18v6H3z M8 12h8',
  text: 'M5 7V4h14v3 M12 4v16 M9 20h6',
  shape: 'M4 4h9v9H4z M17 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  program: 'M3 6h18v11H3z M8 21h8 M12 17v4 M10 9.5l4 2-4 2z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  unlink: 'M10 14a4 4 0 0 0 5.7 0l1.5-1.5 M14 10a4 4 0 0 0-5.7 0l-1.5 1.5 M4 4l3 3 M20 20l-3-3',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M7 5v14 M17 5v14',
  icon: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.5 2.9 1-6.1L3.2 9.5l6.1-.9z',
} as const;

export type ToolIconName = keyof typeof PATHS;

export function ToolIcon({ name }: { name: ToolIconName }) {
  return (
    <svg className="tool-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

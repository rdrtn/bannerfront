/** Logotipo do Framer: no tema escuro usa a versão com o texto claro (as cores da marca não mudam). */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <>
      <img className={`${className ?? ''} logo-on-light`.trim()} src="/framer-logo.png" alt="Framer" />
      <img className={`${className ?? ''} logo-on-dark`.trim()} src="/framer-logo-light.png" alt="Framer" />
    </>
  );
}

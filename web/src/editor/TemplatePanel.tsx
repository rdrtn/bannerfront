import {
  CTA_MAX,
  HEADLINE_MAX,
  HERO_MIN,
  packStatus,
  type PackFormatStatus,
  type TemplateStatus,
} from '@bannerfront/shared';
import { Link } from 'react-router-dom';

export interface PackFormatView {
  projectId: string;
  formatId: string;
  label: string;
  complete: boolean;
  slots: TemplateStatus['slots'];
  issues: string[];
}

export interface PackView {
  id: string;
  name: string;
  /** O pacote foi marcado como "sem imagem de chamada". */
  noHero?: boolean;
  formats: PackFormatView[];
}

const SLOT_LABEL: Record<string, string> = {
  logo: 'Logotipo',
  headline: 'Texto de Chamada',
  'cta-text': 'Texto do botão',
  'hero-image': 'Imagem de Chamada',
};

/** O pacote com o formato aberto trocado pelo estado ao vivo (o que está na tela, mesmo sem salvar). */
export function livePackStatus(pack: PackView, currentProjectId: string, live: TemplateStatus, noHero: boolean) {
  const formats: PackFormatStatus[] = pack.formats.map((f) =>
    f.projectId === currentProjectId ? { formatId: f.formatId, status: live } : { formatId: f.formatId, status: { complete: f.complete, slots: f.slots, issues: f.issues } },
  );
  return packStatus(formats, { noHero });
}

/** Abas dos três formatos de um pacote de template, com a situação de cada um. */
export function PackTabs({ pack, currentProjectId, live, packLabel }: { pack: PackView; currentProjectId: string; live: TemplateStatus; packLabel: string }) {
  return (
    <div className="pack-tabs" role="tablist" aria-label="Formatos do pacote">
      {pack.formats.map((f) => {
        const current = f.projectId === currentProjectId;
        const ok = current ? live.complete : f.complete;
        return (
          <Link
            key={f.projectId}
            to={`/animacoes/${f.projectId}`}
            role="tab"
            aria-selected={current}
            className={`pack-tab${current ? ' on' : ''}${ok ? ' ok' : ''}`}
            title={ok ? `${f.label}: completo` : `${f.label}: incompleto`}
          >
            <span className="dot" aria-hidden="true" />
            {f.label}
          </Link>
        );
      })}
      <span className="spacer" />
      <span className={`pack-status${packLabel === 'Completo' ? ' ok' : ''}`}>{packLabel}</span>
    </div>
  );
}

/** Aba "Projeto" de um template: o que falta para ele ficar completo e os limites dos campos. */
export function TemplateStatusPanel({
  status,
  isPack,
  packLabel,
  noHero,
  canEdit,
  busy,
  onNoHero,
}: {
  status: TemplateStatus;
  isPack: boolean;
  packLabel: string | null;
  /** O template (ou o pacote) foi marcado como "sem imagem de chamada". */
  noHero: boolean;
  canEdit: boolean;
  busy: boolean;
  onNoHero: (value: boolean) => void;
}) {
  const hasHero = status.slots.includes('hero-image');
  return (
    <section className="sec">
      <h3>Situação do template</h3>
      <p className={status.complete ? 'tpl-ok' : 'tpl-bad'}>{status.complete ? 'Este formato está completo.' : 'Este formato está incompleto.'}</p>
      {status.issues.length > 0 && (
        <ul className="issues">
          {status.issues.map((i, n) => <li key={n} className="error">{i}</li>)}
        </ul>
      )}
      {isPack && packLabel && (
        <p className="small">
          Pacote: <strong>{packLabel}</strong>. O pacote só aparece no Criativos Rápidos quando os 3 formatos estão completos e a imagem principal é usada em pelo menos um
          {noHero ? ' (ou o pacote é marcado como sem imagem de chamada, como está agora)' : ''}.
        </p>
      )}
      {!isPack && !noHero && !hasHero && <p className="muted small">Falta o campo “{SLOT_LABEL['hero-image']}”. Template avulso precisa dos 4 campos, ou marque abaixo que ele não usa imagem de chamada.</p>}
      <label className="check no-hero-option">
        <input type="checkbox" checked={noHero} disabled={!canEdit || busy} onChange={(e) => onNoHero(e.target.checked)} />
        <span>
          <strong>{isPack ? 'Este pacote não usa imagem de chamada' : 'Este template não usa imagem de chamada'}</strong>
          <span className="muted small"> Marcado, a imagem não é exigida para o template ficar completo e o formulário do Criativos Rápidos não pede a foto. Logotipo, texto de chamada e texto do botão continuam obrigatórios.{isPack ? ' Vale para os 3 formatos.' : ''}</span>
        </span>
      </label>
      {noHero && hasHero && <p className="error small">Este formato tem o campo “{SLOT_LABEL['hero-image']}”, mas a opção acima está marcada. Apague o campo (ou troque o tipo da camada) ou desmarque a opção.</p>}
      <p className="muted small">
        Campos usados aqui: {status.slots.length ? status.slots.map((s) => SLOT_LABEL[s] ?? s).join(', ') : 'nenhum ainda'}.
      </p>
      <ul className="muted small tpl-rules">
        <li>Texto de Chamada: o texto de exemplo tem {HEADLINE_MAX} caracteres (o máximo do formulário) e precisa caber na caixa.</li>
        <li>Botão: o texto de exemplo tem {CTA_MAX} caracteres; a largura do botão acompanha o texto. Em “Fixar pela” (aba Camada) escolha se ele fica parado pelo centro, pela esquerda ou pela direita quando o texto for mais curto.</li>
        <li>Logotipo: a logo do cliente entra inteira e centralizada na caixa do placeholder.</li>
        <li>Imagem de Chamada: mínimo de {HERO_MIN.width}x{HERO_MIN.height} px, proporção livre; o enquadramento padrão (foco e aproximação) vale quando o banner for criado.</li>
        <li>Os placeholders aparecem só aqui no editor: não vão para o banner.</li>
      </ul>
    </section>
  );
}

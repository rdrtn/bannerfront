import { useEffect } from 'react';

interface Props {
  saving: boolean;
  /** Hora do último salvamento automático, quando o salvamento automático está ligado. */
  autosavedAt: Date | null;
  onSave(): void;
  onDiscard(): void;
  onCancel(): void;
}

/** Pergunta o que fazer com as alterações não salvas ao sair do projeto. */
export function LeaveDialog({ saving, autosavedAt, onSave, onDiscard, onCancel }: Props) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !saving && onCancel();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [saving, onCancel]);

  const at = autosavedAt?.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="modal-back">
      <div className="modal narrow-modal" role="alertdialog" aria-label="Alterações não salvas">
        <h2>Salvar as alterações antes de sair?</h2>
        <p className="muted">
          {at
            ? `O salvamento automático guardou o projeto às ${at}. Só o que foi feito depois disso ainda não está salvo.`
            : 'Há alterações neste projeto que ainda não foram salvas.'}
        </p>
        <div className="row leave-actions">
          <button className="primary" disabled={saving} onClick={onSave} autoFocus>{saving ? 'Salvando…' : 'Salvar e voltar'}</button>
          <button className="danger" disabled={saving} onClick={onDiscard}>Voltar sem salvar</button>
          <button disabled={saving} onClick={onCancel}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

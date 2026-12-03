import { AUTOSAVE_OPTIONS, DEFAULT_PREFERENCES } from '@bannerfront/shared';
import { useState } from 'react';
import { errorMessage } from '../api';
import { useAuth } from '../auth';

const label = (min: number) => (min === 0 ? 'Desligado' : min === 1 ? 'A cada 1 minuto' : `A cada ${min} minutos`);

/** Preferências de quem está logado (qualquer perfil). Por ora: salvamento automático do editor. */
export function Preferences() {
  const { preferences, savePreferences } = useAuth();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function change(autosaveMinutes: number) {
    setMessage(null);
    try {
      await savePreferences({ autosaveMinutes });
      setMessage({ ok: true, text: autosaveMinutes === 0 ? 'Salvamento automático desligado.' : `O editor vai salvar sozinho ${label(autosaveMinutes).toLowerCase()}.` });
    } catch (err) {
      setMessage({ ok: false, text: errorMessage(err) });
    }
  }

  return (
    <div className="card narrow">
      <h2>Editor</h2>
      <label>
        Salvamento automático
        <select value={preferences.autosaveMinutes} onChange={(e) => void change(Number(e.target.value))}>
          {AUTOSAVE_OPTIONS.map((m) => (
            <option key={m} value={m}>
              {label(m)}{m === DEFAULT_PREFERENCES.autosaveMinutes ? ' (padrão)' : ''}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">
        Com o salvamento automático ligado, o editor grava o projeto sozinho no intervalo escolhido e só pergunta sobre salvar, ao sair,
        pelo que foi feito depois do último salvamento. Vale só para você.
      </p>
      {message && <p className={message.ok ? 'ok' : 'error'}>{message.text}</p>}
    </div>
  );
}

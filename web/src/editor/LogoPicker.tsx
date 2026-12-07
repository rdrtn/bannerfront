import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { availableVariants, logoUrl, VARIANT_LABEL, type ClientItem, type ClientLogo, type LogoVariant } from '../pages/Clients';

/** Janela para escolher um logotipo de um cliente cadastrado. */
export function LogoPicker(props: { projectClient: string; onPick(logo: ClientLogo, client: ClientItem, variant: LogoVariant): void; onClose(): void }) {
  const [clients, setClients] = useState<ClientItem[] | null>(null);
  const [clientId, setClientId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ clients: ClientItem[] }>('GET', '/api/clients')
      .then((r) => {
        setClients(r.clients);
        const match = r.clients.find((c) => c.name.toLowerCase() === props.projectClient.trim().toLowerCase());
        setClientId((match ?? r.clients.find((c) => c.logos.length > 0) ?? r.clients[0])?.id ?? '');
      })
      .catch((err) => setError(errorMessage(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [props]);

  const client = clients?.find((c) => c.id === clientId);
  return (
    <div className="modal-back" onPointerDown={props.onClose}>
      <div className="modal" role="dialog" aria-label="Escolher logotipo" onPointerDown={(e) => e.stopPropagation()}>
        <div className="row">
          <h2>Escolher logotipo</h2>
          <div className="spacer" />
          <button onClick={props.onClose}>Fechar</button>
        </div>
        {error && <p className="error">{error}</p>}
        {clients === null && !error && <p className="muted">Carregando…</p>}
        {clients && clients.length === 0 && (
          <p className="muted">
            Nenhum cliente cadastrado ainda. Cadastre o cliente e os logotipos em <Link to="/clientes">Clientes</Link> e volte aqui.
          </p>
        )}
        {clients && clients.length > 0 && (
          <>
            <label>
              Cliente
              <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.logos.length})
                  </option>
                ))}
              </select>
            </label>
            {client && client.logos.length === 0 && (
              <p className="muted">
                Este cliente ainda não tem logotipos. Envie em <Link to="/clientes">Clientes</Link>.
              </p>
            )}
            <div className="logo-grid pick">
              {client?.logos.map((l) => (
                <div key={l.id} className="logo-pick-set">
                  <strong className="small">{l.label} <span className="muted">{l.width}x{l.height}</span></strong>
                  <div className="logo-pick-variants">
                    {availableVariants(l).map((v) => (
                      <button key={v} className="logo-choice" onClick={() => props.onPick(l, client, v)} title={`Inserir ${l.label} (${VARIANT_LABEL[v].toLowerCase()})`}>
                        <div className="logo-thumb" style={v === 'white' ? { background: '#3a3f4b' } : undefined}><img src={logoUrl(l.id, v, v === 'color' ? l.bytes : l.variants[v]?.bytes)} alt={`${l.label} ${VARIANT_LABEL[v].toLowerCase()}`} /></div>
                        <span className="small">{VARIANT_LABEL[v]}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

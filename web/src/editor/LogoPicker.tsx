import { BACKDROP_LABEL, BACKDROP_SHAPES } from '@bannerfront/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { availableVariants, logoUrl, VARIANT_LABEL, type ClientItem, type ClientLogo, type LogoVariant } from '../pages/Clients';

export type Backdrop = { shape: (typeof BACKDROP_SHAPES)[number]; color: string } | null;

/**
 * Janela para escolher um logotipo de um cliente cadastrado (`kind: 'client'`) ou de um programa da TV
 * (`kind: 'program'`, que também deixa escolher uma forma de fundo para o logotipo).
 */
export function LogoPicker(props: {
  kind?: 'client' | 'program';
  projectClient: string;
  onPick(logo: ClientLogo, client: ClientItem, variant: LogoVariant, backdrop: Backdrop): void;
  onClose(): void;
}) {
  const program = props.kind === 'program';
  const [clients, setClients] = useState<ClientItem[] | null>(null);
  const [clientId, setClientId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [backdropShape, setBackdropShape] = useState<'none' | (typeof BACKDROP_SHAPES)[number]>('none');
  const [backdropColor, setBackdropColor] = useState('#ffffff');
  const backdrop: Backdrop = backdropShape === 'none' ? null : { shape: backdropShape, color: backdropColor };

  useEffect(() => {
    api<Record<string, ClientItem[]>>('GET', program ? '/api/programs' : '/api/clients')
      .then((raw) => {
        const r = { clients: raw[program ? 'programs' : 'clients'] ?? [] };
        setClients(r.clients);
        const match = program ? undefined : r.clients.find((c) => c.name.toLowerCase() === props.projectClient.trim().toLowerCase());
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
      <div className="modal" role="dialog" aria-label={program ? 'Escolher programa' : 'Escolher logotipo'} onPointerDown={(e) => e.stopPropagation()}>
        <div className="row">
          <h2>{program ? 'Escolher programa' : 'Escolher logotipo'}</h2>
          <div className="spacer" />
          <button onClick={props.onClose}>Fechar</button>
        </div>
        {error && <p className="error">{error}</p>}
        {clients === null && !error && <p className="muted">Carregando…</p>}
        {clients && clients.length === 0 && (
          <p className="muted">
            {program ? (
              <>Nenhum programa cadastrado ainda. Cadastre o programa e os logotipos em <Link to="/sistema/programas">Sistema › Programas</Link> e volte aqui.</>
            ) : (
              <>Nenhum cliente cadastrado ainda. Cadastre o cliente e os logotipos em <Link to="/clientes">Clientes</Link> e volte aqui.</>
            )}
          </p>
        )}
        {clients && clients.length > 0 && (
          <>
            <label>
              {program ? 'Programa' : 'Cliente'}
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
                {program ? <>Este programa ainda não tem logotipos. Envie em <Link to="/sistema/programas">Sistema › Programas</Link>.</> : <>Este cliente ainda não tem logotipos. Envie em <Link to="/clientes">Clientes</Link>.</>}
              </p>
            )}
            {program && (
              <div className="row backdrop-pick">
                <label>
                  Forma atrás do logotipo
                  <select value={backdropShape} onChange={(e) => setBackdropShape(e.target.value as typeof backdropShape)}>
                    <option value="none">Nenhuma</option>
                    {BACKDROP_SHAPES.map((sh) => <option key={sh} value={sh}>{BACKDROP_LABEL[sh]}</option>)}
                  </select>
                </label>
                {backdropShape !== 'none' && (
                  <label>
                    Cor
                    <input type="color" value={backdropColor} onChange={(e) => setBackdropColor(e.target.value)} />
                  </label>
                )}
                <span className="muted small">A forma fica na mesma camada do logotipo; cor e tamanho dá para mudar depois nas propriedades.</span>
              </div>
            )}
            <div className="logo-grid pick">
              {client?.logos.map((l) => (
                <div key={l.id} className="logo-pick-set">
                  <strong className="small">{l.label} <span className="muted">{l.width}x{l.height}</span></strong>
                  <div className="logo-pick-variants">
                    {availableVariants(l).map((v) => (
                      <button key={v} className="logo-choice" onClick={() => props.onPick(l, client, v, backdrop)} title={`Inserir ${l.label} (${VARIANT_LABEL[v].toLowerCase()})`}>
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

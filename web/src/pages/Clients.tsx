import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { useCrumbs } from '../Breadcrumb';

export interface ClientLogo {
  id: string;
  clientId: string;
  label: string;
  fileName: string;
  width: number;
  height: number;
  bytes: number;
}

export interface ClientItem {
  id: string;
  name: string;
  logos: ClientLogo[];
}

export const logoUrl = (id: string) => `/api/logos/${id}/file`;

export function Clients() {
  const { can } = useAuth();
  useCrumbs([{ label: 'Clientes' }]);
  const [clients, setClients] = useState<ClientItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');

  const load = useCallback(async () => {
    try {
      setClients((await api<{ clients: ClientItem[] }>('GET', '/api/clients')).clients);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    try {
      await api('POST', '/api/clients', { name });
      setName('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <div className="row">
        <h1>Clientes</h1>
        <div className="spacer" />
        {can('clients:write') && (
          <form className="row inline-form" onSubmit={add}>
            <input placeholder="Nome do novo cliente" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
            <button className="primary">Adicionar cliente</button>
          </form>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {clients === null ? (
        <p className="muted">Carregando…</p>
      ) : clients.length === 0 ? (
        <div className="card"><p className="muted">Nenhum cliente cadastrado. Cadastre o cliente e envie os logotipos dele; depois é só usar o botão “Logotipo” no editor.</p></div>
      ) : (
        clients.map((c) => <ClientCard key={c.id} client={c} onChanged={load} onError={setError} />)
      )}
    </>
  );
}

function ClientCard({ client, onChanged, onError }: { client: ClientItem; onChanged(): Promise<void>; onError(message: string | null): void }) {
  const { can } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);

  async function rename() {
    const next = prompt('Novo nome do cliente:', client.name)?.trim();
    if (!next || next === client.name) return;
    try {
      await api('PATCH', `/api/clients/${client.id}`, { name: next });
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  async function remove() {
    if (!confirm(`Excluir o cliente "${client.name}" e os ${client.logos.length} logotipo(s) dele? Os banners já criados não são afetados.`)) return;
    try {
      await api('DELETE', `/api/clients/${client.id}`);
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  async function upload(e: FormEvent) {
    e.preventDefault();
    const files = Array.from(fileRef.current?.files ?? []);
    if (files.length === 0) return;
    setBusy(true);
    onError(null);
    try {
      for (const file of files) {
        const form = new FormData();
        form.set('label', files.length === 1 ? label : '');
        form.set('file', file);
        await api('POST', `/api/clients/${client.id}/logos`, form);
      }
      setLabel('');
      if (fileRef.current) fileRef.current.value = '';
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function removeLogo(logo: ClientLogo) {
    if (!confirm(`Remover o logotipo "${logo.label}"?`)) return;
    try {
      await api('DELETE', `/api/clients/${client.id}/logos/${logo.id}`);
      await onChanged();
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  return (
    <div className="card">
      <div className="row">
        <h2>{client.name}</h2>
        <span className="muted small">{client.logos.length} logotipo(s)</span>
        <div className="spacer" />
        {can('clients:write') && <button onClick={() => void rename()}>Renomear</button>}
        {can('clients:delete') && <button className="danger" onClick={() => void remove()}>Excluir</button>}
      </div>
      <div className="logo-grid">
        {client.logos.map((l) => (
          <figure key={l.id}>
            <div className="logo-thumb"><img src={logoUrl(l.id)} alt={l.label} /></div>
            <figcaption>
              <strong>{l.label}</strong>
              <span className="muted small">{l.width}x{l.height}</span>
              {can('clients:write') && <button className="mini danger" onClick={() => void removeLogo(l)}>Remover</button>}
            </figcaption>
          </figure>
        ))}
      </div>
      {can('clients:write') && (
        <form className="row" onSubmit={upload}>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple required />
          <input placeholder="Nome (ex.: Principal, Branco)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} />
          <button disabled={busy}>{busy ? 'Enviando…' : 'Enviar logotipo'}</button>
          <span className="muted small">PNG com fundo transparente é o ideal.</span>
        </form>
      )}
    </div>
  );
}

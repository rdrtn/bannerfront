-- Programas da TV: mesma estrutura dos clientes (nome + logotipos), separados pela coluna `kind`.

ALTER TABLE clients ADD COLUMN kind text NOT NULL DEFAULT 'client' CHECK (kind IN ('client', 'program'));
DROP INDEX clients_name_key;
CREATE UNIQUE INDEX clients_kind_name_key ON clients (kind, lower(name));

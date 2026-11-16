-- Clientes e seus logotipos (usados pelo botão "Logotipo" do editor).

CREATE TABLE clients (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX clients_name_key ON clients (lower(name));

CREATE TABLE client_logos (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  uuid NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  label      text NOT NULL,
  ext        text NOT NULL CHECK (ext IN ('png', 'jpg', 'webp')),
  mime_type  text NOT NULL,
  file_name  text NOT NULL,
  width      integer NOT NULL,
  height     integer NOT NULL,
  bytes      integer NOT NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_logos_client_idx ON client_logos (client_id);

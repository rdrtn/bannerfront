-- Fase 4: versões monocromáticas (preto e branco) de cada logotipo do cliente.
-- Saem automaticamente do PNG com fundo transparente, ou entram por upload manual.

CREATE TABLE client_logo_variants (
  logo_id    uuid NOT NULL REFERENCES client_logos (id) ON DELETE CASCADE,
  variant    text NOT NULL CHECK (variant IN ('black', 'white')),
  ext        text NOT NULL CHECK (ext IN ('png', 'jpg', 'webp')),
  mime_type  text NOT NULL,
  file_name  text NOT NULL,
  width      integer NOT NULL,
  height     integer NOT NULL,
  bytes      integer NOT NULL,
  -- true: gerada pelo sistema a partir do logotipo colorido; false: enviada pela pessoa.
  auto       boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (logo_id, variant)
);

-- Busca de clientes por nome.
CREATE INDEX clients_name_lower_idx ON clients (lower(name));

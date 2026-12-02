-- Fase 2: clientes ligados aos projetos, templates e campanhas (3 banners de divulgação gerados juntos).

CREATE TABLE campaigns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  client_id   uuid REFERENCES clients (id) ON DELETE SET NULL,
  client_name text NOT NULL,
  -- Campos preenchidos nos templates: chamada, texto do botão, logotipo e imagem principal.
  fields      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaigns_created_idx ON campaigns (created_at DESC);

ALTER TABLE projects
  ADD COLUMN client_id   uuid REFERENCES clients (id) ON DELETE SET NULL,
  ADD COLUMN is_template boolean NOT NULL DEFAULT false,
  ADD COLUMN campaign_id uuid REFERENCES campaigns (id) ON DELETE CASCADE,
  ADD COLUMN template_id uuid REFERENCES projects (id) ON DELETE SET NULL;

CREATE INDEX projects_client_idx ON projects (client_id);
CREATE INDEX projects_campaign_idx ON projects (campaign_id);
CREATE INDEX projects_template_idx ON projects (is_template) WHERE is_template;

-- Projetos que já existiam ganham o vínculo quando o nome do cliente bate com um cliente cadastrado.
UPDATE projects p SET client_id = c.id FROM clients c WHERE lower(p.client) = lower(c.name);

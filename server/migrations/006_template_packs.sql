-- Fase 3, etapa 3: templates em pacote (3 formatos da divulgação) e avulsos, e Criativos Rápidos por template.

-- Os templates, campanhas e criativos da Fase 2 eram de teste (modelo antigo, por cliente): saem.
-- (Os arquivos de imagem deles ficam órfãos no disco e são varridos na inicialização do servidor.)
DELETE FROM campaigns;                       -- apaga em cascata os criativos das campanhas
DELETE FROM projects WHERE is_template;      -- templates antigos

-- Pacote de template de mídia de divulgação: agrupa um template por formato (Billboard, Retângulo Médio, Mobile).
CREATE TABLE template_packs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE projects
  -- Pacote a que o template pertence; nulo em template avulso e em projetos comuns.
  ADD COLUMN pack_id uuid REFERENCES template_packs (id) ON DELETE CASCADE,
  -- Conferência do template feita ao salvar: { complete, slots, issues }.
  ADD COLUMN template_info jsonb;
CREATE INDEX projects_pack_idx ON projects (pack_id);

-- Templates são genéricos: o cliente só entra quando o criativo é criado.
UPDATE projects SET client = NULL, client_id = NULL WHERE is_template;

ALTER TABLE campaigns
  ADD COLUMN media text NOT NULL DEFAULT 'divulgacao' CHECK (media IN ('divulgacao', 'avulsa')),
  ADD COLUMN subject text,
  -- Template usado: o pacote (divulgação) ou o template avulso.
  ADD COLUMN pack_id uuid REFERENCES template_packs (id) ON DELETE SET NULL,
  ADD COLUMN template_id uuid REFERENCES projects (id) ON DELETE SET NULL;

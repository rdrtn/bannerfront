-- Modelos de forma (vetores) salvos pela equipe e reaproveitados no editor.
-- `data` guarda os contornos (normalizados) e a proporção; o desenho é validado na API.

CREATE TABLE shape_models (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  data       jsonb NOT NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Nome único sem diferenciar maiúsculas/minúsculas.
CREATE UNIQUE INDEX shape_models_name_key ON shape_models (lower(name));

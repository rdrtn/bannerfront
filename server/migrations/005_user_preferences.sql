-- Fase 3: preferências de cada usuário (por ora, o intervalo do salvamento automático do editor).
ALTER TABLE users ADD COLUMN preferences jsonb NOT NULL DEFAULT '{}'::jsonb;

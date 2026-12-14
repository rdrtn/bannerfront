-- Debug/logs: configurações do sistema (por ora só o interruptor de debug) e o registro de logs.
CREATE TABLE app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE debug_logs (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  level text NOT NULL CHECK (level IN ('error', 'warn', 'info')),
  source text NOT NULL CHECK (source IN ('server', 'client')),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  user_name text,
  method text,
  path text,
  status integer,
  duration_ms integer,
  message text NOT NULL,
  details jsonb
);
CREATE INDEX debug_logs_created_idx ON debug_logs (created_at DESC);

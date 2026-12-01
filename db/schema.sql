-- QueuePilot PostgreSQL Schema (Backend PRD v1.1 Section 13)
-- Compatible with PostgreSQL 13+ and Supabase Postgres (transaction pooler).

CREATE TABLE IF NOT EXISTS queues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('demo','live')),
  service_date date NOT NULL,
  last_issued_number int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);

CREATE TABLE IF NOT EXISTS queue_state (
  queue_id uuid PRIMARY KEY REFERENCES queues(id) ON DELETE CASCADE,
  called_number int,
  source_level smallint,
  updated_at timestamptz,
  skipped int[] NOT NULL DEFAULT '{}',
  withdrawn int[] NOT NULL DEFAULT '{}',
  completed int[] NOT NULL DEFAULT '{}',
  in_service int[] NOT NULL DEFAULT '{}',
  version int NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS queue_events (
  id bigserial PRIMARY KEY,
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN (
    'called','skipped','withdrawn','service_started','completed',
    'student_report','withdraw_request','reset'
  )),
  queue_number int,
  source_level smallint NOT NULL CHECK (source_level BETWEEN 0 AND 3),
  accepted boolean NOT NULL DEFAULT true,
  session_id uuid,
  client_action_id uuid,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS queue_events_by_time ON queue_events (queue_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS queue_events_by_type ON queue_events (queue_id, type, occurred_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS queue_events_action_once ON queue_events (queue_id, client_action_id)
  WHERE client_action_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  ticket_code char(6) NOT NULL CHECK (ticket_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  queue_number int NOT NULL,
  claimed_at timestamptz,
  UNIQUE (queue_id, ticket_code),
  UNIQUE (queue_id, queue_number)
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL UNIQUE REFERENCES tickets(id),
  queue_number int NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','completed','withdrawn','missed_confirmed','ended')),
  in_service boolean NOT NULL DEFAULT false,
  plan jsonb NOT NULL DEFAULT '{}',
  plan_version int NOT NULL DEFAULT 0,
  llm_calls_used int NOT NULL DEFAULT 0,
  last_state_version int NOT NULL DEFAULT -1,
  last_eval_at timestamptz,
  next_eval_at timestamptz,
  eval_lock_until timestamptz,
  eval_snapshot jsonb NOT NULL DEFAULT '{}',
  pending_escalation text,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS sessions_due ON sessions (next_eval_at) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  type text NOT NULL,
  text text NOT NULL,
  reason text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('Agent','Rules','Rules fallback')),
  dedupe_key text NOT NULL,
  push_status text NOT NULL DEFAULT 'pending'
    CHECK (push_status IN ('pending','sent','failed','no_subscription')),
  push_attempts int NOT NULL DEFAULT 0,
  last_error text,
  queue_time timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS decisions (
  id bigserial PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  queue_time timestamptz NOT NULL,
  trigger text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('Agent','Rules','Rules fallback')),
  action text NOT NULL CHECK (action IN (
    'silent','inform','leave_by','urgent','conflict_advisory','ask_refresh'
  )),
  label text CHECK (label IN ('Proactive replan','Self-correction')),
  escalation_reason text,
  reason text NOT NULL,
  inputs jsonb NOT NULL,
  notification_id uuid REFERENCES notifications(id) ON DELETE SET NULL,
  llm_calls int NOT NULL DEFAULT 0,
  latency_ms int,
  repeat_count int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS decisions_by_session ON decisions (session_id, id DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_success_at timestamptz,
  failure_count int NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash text PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('student','staff')),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  session_id uuid REFERENCES sessions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count int NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE IF NOT EXISTS llm_usage (
  day date PRIMARY KEY,
  calls int NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS demo_runs (
  queue_id uuid PRIMARY KEY REFERENCES queues(id) ON DELETE CASCADE,
  scenario_id text NOT NULL,
  seed int NOT NULL,
  status text NOT NULL DEFAULT 'paused' CHECK (status IN ('paused','playing')),
  speed int NOT NULL DEFAULT 1,
  virtual_base timestamptz NOT NULL,
  real_base timestamptz NOT NULL,
  applied_through timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS heartbeat (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO heartbeat DEFAULT VALUES ON CONFLICT DO NOTHING;

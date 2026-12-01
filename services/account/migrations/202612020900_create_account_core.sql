CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_number char(10) NOT NULL UNIQUE CHECK (account_number ~ '^[0-9]{10}$'),
  user_id uuid NOT NULL,
  account_name varchar(100) NOT NULL,
  currency varchar(10) NOT NULL DEFAULT 'VND' CHECK (currency = 'VND'),
  balance bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),
  status varchar(20) NOT NULL CHECK (status IN ('ACTIVE', 'FROZEN')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, currency)
);

CREATE TABLE posting_requests (
  transfer_id uuid PRIMARY KEY,
  payload_hash char(64) NOT NULL,
  requester_user_id uuid NOT NULL,
  from_account_id uuid NOT NULL,
  to_account_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  currency varchar(10) NOT NULL,
  description varchar(140) NOT NULL,
  status varchar(20) NOT NULL CHECK (status IN ('APPLIED', 'REJECTED')),
  reason_code varchar(50),
  decided_at timestamptz NOT NULL,
  committed_at timestamptz,
  event_id uuid,
  receipt jsonb NOT NULL
);

CREATE TABLE ledger_entries (
  entry_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts(id),
  signed_amount bigint NOT NULL,
  kind varchar(30) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operation_id, account_id, kind)
);
CREATE INDEX ledger_entries_account_created_idx ON ledger_entries(account_id, created_at DESC);

CREATE TABLE demo_fundings (
  funding_id uuid PRIMARY KEY,
  run_id varchar(64) NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts(id),
  amount bigint NOT NULL CHECK (amount > 0),
  payload_hash char(64) NOT NULL,
  actor_id uuid NOT NULL,
  balance_after bigint NOT NULL,
  applied_at timestamptz NOT NULL
);

CREATE TABLE account_audit (
  audit_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts(id),
  old_status varchar(20) NOT NULL,
  new_status varchar(20) NOT NULL,
  reason varchar(500) NOT NULL,
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE outbox (
  event_id uuid PRIMARY KEY,
  type varchar(60) NOT NULL CHECK (type = 'TransferPosted'),
  version integer NOT NULL CHECK (version = 1),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0,
  lease_until timestamptz
);
CREATE INDEX outbox_pending_idx ON outbox(published_at, created_at) WHERE published_at IS NULL;

-- Ledger entries are append-only; application DB role must not be granted UPDATE or DELETE.
CREATE FUNCTION reject_immutable_row_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_mutation();
CREATE TRIGGER posting_requests_immutable BEFORE UPDATE OR DELETE ON posting_requests
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_mutation();
CREATE TRIGGER demo_fundings_immutable BEFORE UPDATE OR DELETE ON demo_fundings
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_mutation();
CREATE TRIGGER account_audit_append_only BEFORE UPDATE OR DELETE ON account_audit
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_row_mutation();

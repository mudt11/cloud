ALTER TABLE outbox
  DROP CONSTRAINT outbox_type_check,
  ADD CONSTRAINT outbox_type_check CHECK (type IN ('TransferPosted', 'AccountStatusChanged'));

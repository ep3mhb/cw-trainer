-- RFD A60: the digital modes. Every server change for releases 0.16.0 to
-- 0.23.0 is in this one migration, so that the releases after 0.16.0 are
-- uploads of the client alone (the owner's decision, 9 December 2026: as
-- little going back and forth as possible).

-- The mode a training session trained. Every session held so far was CW.
-- The report keeps CW's characters and course position apart from the
-- digital modes' (store.ts, trainingReport), so a reading course in Hell
-- never moves the Koch position.
ALTER TABLE training_sessions
  ADD COLUMN mode TEXT NOT NULL DEFAULT 'cw'
  CHECK (mode IN ('cw', 'rtty', 'psk31', 'hell', 'sstv', 'ft8'));

-- A picture a member sent of their own over SSTV (from 0.21.0). The picture
-- itself goes member to member over the contact's data channel and never
-- reaches this server; what is kept is what the administrator's report
-- shows: who, which file, how large, when. Removed with the account
-- (deleteMember), since a file name can say more than its owner meant.
CREATE TABLE picture_transfers (
  id         BIGSERIAL PRIMARY KEY,
  member_id  BIGINT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  file_name  TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX picture_transfers_sent ON picture_transfers (sent_at DESC);

BEGIN;
CREATE TABLE IF NOT EXISTS missions (
  id text PRIMARY KEY,
  source text NOT NULL CHECK(source IN ('sim','serial','indexed','legacy','binary')),
  started_ms bigint NOT NULL,
  settings jsonb NOT NULL,
  byte_count bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One append transaction includes both the RX bytes and their receive index.
-- Never replace a previous capture or fill missing measurements.
CREATE TABLE IF NOT EXISTS raw_chunks (
  mission text NOT NULL REFERENCES missions(id),
  pos bigint NOT NULL CHECK(pos>=0),
  payload bytea NOT NULL CHECK(octet_length(payload) BETWEEN 1 AND 262144),
  rx_index jsonb NOT NULL,
  sha256 text NOT NULL,
  PRIMARY KEY(mission,pos)
);
COMMIT;

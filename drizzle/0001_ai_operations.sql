CREATE TABLE IF NOT EXISTS ai_operations (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  operation_key TEXT NOT NULL,
  lease TEXT NOT NULL,
  expires INTEGER NOT NULL,
  result TEXT,
  PRIMARY KEY(session_id, operation_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ai_operations_expiry ON ai_operations(expires);

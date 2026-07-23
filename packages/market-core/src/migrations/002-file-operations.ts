export const FILE_OPERATIONS_MIGRATION = {
  version: 2,
  name: "durable_file_operation_intents",
  sql: `
CREATE TABLE file_operations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('upload', 'delete')),
  target_id TEXT,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX file_operations_created ON file_operations(created_at);
`,
} as const;

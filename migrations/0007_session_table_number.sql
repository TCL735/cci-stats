-- Which table a session was played at, as written on it ("252") or described ("corner
-- table"). Optional; older sessions have none.
ALTER TABLE sessions ADD COLUMN table_number TEXT
  CHECK (table_number IS NULL OR length(table_number) BETWEEN 1 AND 40);

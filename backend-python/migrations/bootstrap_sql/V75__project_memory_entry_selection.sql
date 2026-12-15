ALTER TABLE review_memory_project_sources
    ADD COLUMN entry_selection_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS review_memory_binding_entries (
    binding_id BIGINT NOT NULL,
    entry_id BIGINT NOT NULL,
    PRIMARY KEY (binding_id, entry_id),
    FOREIGN KEY (binding_id) REFERENCES review_memory_project_sources (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO review_memory_binding_entries (binding_id, entry_id)
SELECT b.id, e.id FROM review_memory_project_sources b
JOIN projects p ON p.id = b.project_id
JOIN review_memory_entries e ON e.source_id = b.source_id
WHERE b.entry_selection_enabled = FALSE
  AND (b.target_type IS NOT NULL OR EXISTS (
      SELECT 1 FROM review_memory_entries x WHERE x.source_id = b.source_id AND x.target_type IS NOT NULL
  ))
  AND (b.target_type IS NULL OR b.target_type = COALESCE(NULLIF(UPPER(REPLACE(TRIM(p.target_type), '-', '_')), ''), 'GENERAL'))
  AND (e.target_type IS NULL OR e.target_type = COALESCE(NULLIF(UPPER(REPLACE(TRIM(p.target_type), '-', '_')), ''), 'GENERAL'));

UPDATE review_memory_project_sources b
SET b.entry_selection_enabled = TRUE
WHERE b.entry_selection_enabled = FALSE
  AND (b.target_type IS NOT NULL OR EXISTS (
      SELECT 1 FROM review_memory_entries e WHERE e.source_id = b.source_id AND e.target_type IS NOT NULL
  ));

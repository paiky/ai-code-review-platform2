ALTER TABLE code_quality_review_results
    ALTER COLUMN requested_engine SET DEFAULT 'UNKNOWN',
    ALTER COLUMN effective_engine SET DEFAULT 'UNKNOWN';

ALTER TABLE code_quality_review_settings
    DROP COLUMN standard_review_enabled;

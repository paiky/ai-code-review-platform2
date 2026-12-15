ALTER TABLE code_quality_review_settings
  ADD COLUMN severity_policy_json TEXT NULL;
ALTER TABLE code_quality_review_settings
  ADD COLUMN severity_policy_version INT NOT NULL DEFAULT 1;

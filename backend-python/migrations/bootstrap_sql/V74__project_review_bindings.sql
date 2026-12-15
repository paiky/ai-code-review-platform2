CREATE TABLE IF NOT EXISTS project_review_bindings (
    project_id BIGINT NOT NULL PRIMARY KEY,
    profile_code VARCHAR(64) NULL,
    provider_code VARCHAR(64) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO project_review_bindings (project_id, profile_code, provider_code)
SELECT p.id,
       COALESCE(
           NULLIF(TRIM(CASE WHEN c.id IS NULL THEN p.default_code_quality_profile_code
                            ELSE c.code_quality_profile_code END), ''),
           CASE
               WHEN NULLIF(TRIM(p.target_type), '') IS NULL THEN 'file-default-ai-review'
               WHEN UPPER(REPLACE(TRIM(p.target_type), '-', '_')) = 'BACKEND' THEN 'backend-default-ai-review'
               WHEN UPPER(REPLACE(TRIM(p.target_type), '-', '_')) = 'WEB_PC' THEN 'web-pc-default-ai-review'
               WHEN UPPER(REPLACE(TRIM(p.target_type), '-', '_')) = 'APP_IOS' THEN 'app-ios-default-ai-review'
               WHEN UPPER(REPLACE(TRIM(p.target_type), '-', '_')) = 'APP_ANDROID' THEN 'app-android-default-ai-review'
               WHEN UPPER(REPLACE(TRIM(p.target_type), '-', '_')) = 'APP_CROSS_PLATFORM' THEN 'app-cross-platform-default-ai-review'
           END
       ),
       CASE WHEN c.id IS NULL THEN p.default_code_quality_provider_code ELSE c.provider_code END
FROM projects p
LEFT JOIN project_target_configs c ON c.project_id = p.id
 AND c.target_type = CASE WHEN UPPER(REPLACE(TRIM(p.target_type), '-', '_')) IN
     ('BACKEND','WEB_PC','APP_IOS','APP_ANDROID','APP_CROSS_PLATFORM')
     THEN UPPER(REPLACE(TRIM(p.target_type), '-', '_')) ELSE 'GENERAL' END
LEFT JOIN project_review_bindings b ON b.project_id = p.id
WHERE b.project_id IS NULL;

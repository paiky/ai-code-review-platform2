CREATE TABLE review_feedback_learnings (
    feedback_id BIGINT NOT NULL PRIMARY KEY,
    execution_id VARCHAR(128) NULL,
    base_sha VARCHAR(64) NULL,
    head_sha VARCHAR(64) NULL,
    source_repo VARCHAR(128) NULL,
    source_branch VARCHAR(255) NULL,
    target_branch VARCHAR(255) NULL,
    project_id BIGINT NOT NULL,
    revision VARCHAR(32) NOT NULL,
    state VARCHAR(32) NOT NULL,
    available_at DATETIME NULL,
    assessment_json TEXT NULL,
    INDEX idx_feedback_learning_queue (state, available_at),
    INDEX idx_feedback_learning_branch (project_id, source_branch(180))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

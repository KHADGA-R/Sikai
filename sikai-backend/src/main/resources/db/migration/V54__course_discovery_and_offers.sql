CREATE TABLE course_view_history (
    user_id VARCHAR(36) NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    course_id BIGINT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
    viewed_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, course_id)
);
CREATE INDEX course_view_history_recent ON course_view_history(user_id, viewed_at);

CREATE TABLE student_course_interest (
    user_id VARCHAR(36) NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    category VARCHAR(80) NOT NULL,
    PRIMARY KEY (user_id, category)
);

ALTER TABLE course ADD COLUMN offer_price DECIMAL(12,2) CHECK (offer_price > 0);
ALTER TABLE course ADD COLUMN offer_starts_at BIGINT;
ALTER TABLE course ADD COLUMN offer_ends_at BIGINT;

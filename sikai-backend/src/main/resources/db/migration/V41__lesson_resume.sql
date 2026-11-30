CREATE TABLE lesson_resume (
    user_id VARCHAR(36) NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    course_id BIGINT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
    lesson_id BIGINT NOT NULL REFERENCES lesson(id) ON DELETE CASCADE,
    seconds DOUBLE PRECISION NOT NULL CHECK (seconds >= 0),
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, course_id)
);

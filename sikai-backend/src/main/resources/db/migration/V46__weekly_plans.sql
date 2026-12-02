CREATE TABLE course_week (
    id VARCHAR(36) PRIMARY KEY,
    course_id BIGINT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
    starts_on VARCHAR(10) NOT NULL,
    objective VARCHAR(1000) NOT NULL,
    published BOOLEAN NOT NULL,
    slot_id VARCHAR(36) REFERENCES live_slot(id) ON DELETE SET NULL,
    lesson_id BIGINT REFERENCES lesson(id) ON DELETE SET NULL,
    UNIQUE(course_id, starts_on)
);

CREATE TABLE course_week_assignment (
    week_id VARCHAR(36) NOT NULL REFERENCES course_week(id) ON DELETE CASCADE,
    assignment_id VARCHAR(36) NOT NULL REFERENCES course_assignment(id) ON DELETE CASCADE,
    PRIMARY KEY(week_id, assignment_id)
);

CREATE INDEX course_week_assignment_reverse ON course_week_assignment(assignment_id, week_id);
ALTER TABLE assignment_submission ADD COLUMN mistake_tag VARCHAR(120);
ALTER TABLE lesson_quiz_attempt ADD COLUMN question_results TEXT;

CREATE TABLE live_cohort (
    id VARCHAR(36) PRIMARY KEY,
    teacher_id VARCHAR(36) NOT NULL REFERENCES teacher(id),
    title VARCHAR(120) NOT NULL,
    timezone VARCHAR(100) NOT NULL
);

ALTER TABLE live_slot ADD COLUMN cohort_id VARCHAR(36) REFERENCES live_cohort(id);
CREATE INDEX live_slot_cohort_idx ON live_slot(cohort_id,start_at);

CREATE TABLE live_cohort_enrollment (
    cohort_id VARCHAR(36) NOT NULL REFERENCES live_cohort(id) ON DELETE CASCADE,
    student_id VARCHAR(36) NOT NULL REFERENCES app_user(id),
    PRIMARY KEY (cohort_id,student_id)
);

ALTER TABLE booking ADD COLUMN joined_at BIGINT;
ALTER TABLE booking ADD COLUMN attendance VARCHAR(12) CHECK (attendance IN ('present','absent','excused'));

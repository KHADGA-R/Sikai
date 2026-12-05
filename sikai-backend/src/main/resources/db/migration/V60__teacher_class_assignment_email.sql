ALTER TABLE live_slot ADD COLUMN teacher_email_status VARCHAR(12);
ALTER TABLE live_slot ADD CONSTRAINT live_slot_teacher_email_status
    CHECK (teacher_email_status IN ('queued', 'sent', 'failed'));
CREATE INDEX idx_live_slot_teacher_email ON live_slot(teacher_email_status, start_at);

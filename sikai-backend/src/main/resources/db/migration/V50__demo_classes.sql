ALTER TABLE live_slot ADD COLUMN demo_subject VARCHAR(80);
ALTER TABLE live_slot ADD COLUMN demo_level VARCHAR(80);
ALTER TABLE booking ADD COLUMN demo_campaign VARCHAR(100);

CREATE INDEX live_slot_demo_subject_idx ON live_slot(demo_subject,start_at);
CREATE INDEX booking_demo_student_idx ON booking(student_id,status);

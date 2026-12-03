CREATE TABLE live_class_request (
    id VARCHAR(36) PRIMARY KEY,
    slot_id VARCHAR(36) NOT NULL REFERENCES live_slot(id) ON DELETE CASCADE,
    student_id VARCHAR(36) NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('hand', 'help')),
    requested_at BIGINT NOT NULL,
    UNIQUE (slot_id, student_id)
);

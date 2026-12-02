ALTER TABLE live_slot ADD COLUMN paid_title VARCHAR(120);
ALTER TABLE live_slot ADD COLUMN paid_price DECIMAL(12,2) CHECK (paid_price > 0);
ALTER TABLE checkout_order ALTER COLUMN course_id DROP NOT NULL;
ALTER TABLE checkout_payment ALTER COLUMN course_id DROP NOT NULL;
ALTER TABLE checkout_order ADD COLUMN live_slot_id VARCHAR(36) REFERENCES live_slot(id);
ALTER TABLE checkout_order ADD COLUMN seat_hold_until BIGINT;
ALTER TABLE checkout_order ADD COLUMN booking_id VARCHAR(36) REFERENCES booking(id);
ALTER TABLE checkout_order ADD COLUMN booking_goals VARCHAR(1000);
ALTER TABLE checkout_order ADD COLUMN booking_timezone VARCHAR(100);
ALTER TABLE checkout_order ADD CONSTRAINT checkout_order_purchase_kind CHECK (
    (course_id IS NOT NULL AND live_slot_id IS NULL) OR (course_id IS NULL AND live_slot_id IS NOT NULL)
);
CREATE INDEX checkout_live_hold_idx ON checkout_order(live_slot_id,status,seat_hold_until);

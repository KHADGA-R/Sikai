ALTER TABLE live_slot ADD COLUMN offer_price DECIMAL(12,2) CHECK (offer_price > 0);
ALTER TABLE live_slot ADD COLUMN offer_starts_at BIGINT;
ALTER TABLE live_slot ADD COLUMN offer_ends_at BIGINT;

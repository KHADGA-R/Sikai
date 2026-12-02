CREATE SEQUENCE checkout_order_number_seq START WITH 1001;
ALTER TABLE checkout_order ADD COLUMN order_number BIGINT DEFAULT nextval('checkout_order_number_seq') NOT NULL;
CREATE UNIQUE INDEX checkout_order_number_unique ON checkout_order(order_number);

CREATE TABLE order_support_request (
    id VARCHAR(36) PRIMARY KEY,
    order_id VARCHAR(36) NOT NULL REFERENCES checkout_order(id) ON DELETE CASCADE,
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('refund','cancellation')),
    message VARCHAR(1200) NOT NULL,
    created_at BIGINT NOT NULL,
    UNIQUE(order_id,kind)
);

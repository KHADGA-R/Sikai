ALTER TABLE order_support_request ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','processing','declined','needs_attention','refunded'));
ALTER TABLE order_support_request ADD COLUMN reviewed_by VARCHAR(36) REFERENCES app_user(id);
ALTER TABLE order_support_request ADD COLUMN reviewed_at BIGINT;
ALTER TABLE order_support_request ADD COLUMN refunded_at BIGINT;
ALTER TABLE order_support_request ADD COLUMN refund_reference VARCHAR(255);

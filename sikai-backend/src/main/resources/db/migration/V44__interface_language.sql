ALTER TABLE app_user ADD COLUMN interface_language VARCHAR(2) NOT NULL DEFAULT 'en'
    CHECK (interface_language IN ('en','ne'));

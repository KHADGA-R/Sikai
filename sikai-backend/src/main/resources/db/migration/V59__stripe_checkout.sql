ALTER TABLE checkout_payment DROP CONSTRAINT checkout_payment_provider_currency;
ALTER TABLE checkout_payment ADD CONSTRAINT checkout_payment_provider_currency
    CHECK ((provider IN ('esewa','khalti') AND currency='NPR') OR (provider IN ('paypal','stripe') AND currency='USD'));

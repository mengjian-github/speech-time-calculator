-- Migration 0005_subscription_id: the orders row records the Stripe
-- subscription it came from, so webhook fulfillment can resolve the buyer
-- (emailForSubscription) without guessing from a customer list. Existing
-- checkout fulfillment already writes this column (backend/stripe.mjs).
ALTER TABLE orders ADD COLUMN stripe_subscription_id TEXT;

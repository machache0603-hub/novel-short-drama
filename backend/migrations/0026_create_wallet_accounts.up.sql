-- user_id=0 stores the hashed redemption-code registry; positive IDs store user wallets.
CREATE TABLE IF NOT EXISTS wallet_accounts (
 user_id BIGINT PRIMARY KEY,
 data JSONB NOT NULL
);

-- Index the common-utils 2.17 login-code rotation lookup. `users_login_codes`
-- itself comes from init-0011; existing databases never re-run that file, so the
-- new partial index ships here instead (matches LOGIN_CODES_DDL_POSTGRES).

CREATE INDEX IF NOT EXISTS "users_login_codes_previous_code_hash" ON "users_login_codes" ("previousCodeHash") WHERE "previousCodeHash" IS NOT NULL;

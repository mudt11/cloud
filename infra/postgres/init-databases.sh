#!/bin/sh
set -eu

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 \
  --set user_password="$USER_DB_PASSWORD" \
  --set account_password="$ACCOUNT_DB_PASSWORD" \
  --set transaction_password="$TRANSACTION_DB_PASSWORD" \
  --set notification_password="$NOTIFICATION_DB_PASSWORD" <<'SQL'
CREATE ROLE user_service LOGIN PASSWORD :'user_password';
CREATE ROLE account_service LOGIN PASSWORD :'account_password';
CREATE ROLE transaction_service LOGIN PASSWORD :'transaction_password';
CREATE ROLE notification_service LOGIN PASSWORD :'notification_password';

CREATE DATABASE user_db OWNER user_service;
CREATE DATABASE account_db OWNER account_service;
CREATE DATABASE transaction_db OWNER transaction_service;
CREATE DATABASE notification_db OWNER notification_service;

REVOKE ALL ON DATABASE user_db FROM PUBLIC;
REVOKE ALL ON DATABASE account_db FROM PUBLIC;
REVOKE ALL ON DATABASE transaction_db FROM PUBLIC;
REVOKE ALL ON DATABASE notification_db FROM PUBLIC;
SQL

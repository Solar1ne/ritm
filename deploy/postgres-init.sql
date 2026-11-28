-- The official PostgreSQL image executes this file in POSTGRES_DB on first initialization.
\set ON_ERROR_STOP on
\getenv app_password RHYTHM_APP_PASSWORD
CREATE ROLE rhythm_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER DATABASE rhythm OWNER TO rhythm_app;
GRANT USAGE, CREATE ON SCHEMA public TO rhythm_app;

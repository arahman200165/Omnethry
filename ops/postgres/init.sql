-- Development database only. Two roles keep schema changes away from the request path.
CREATE ROLE omnethry_migrator LOGIN;
CREATE ROLE omnethry_app LOGIN;
CREATE DATABASE omnethry OWNER omnethry_migrator;
\connect omnethry
ALTER DEFAULT PRIVILEGES FOR ROLE omnethry_migrator GRANT USAGE ON SCHEMAS TO omnethry_app;
ALTER DEFAULT PRIVILEGES FOR ROLE omnethry_migrator GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO omnethry_app;
ALTER DEFAULT PRIVILEGES FOR ROLE omnethry_migrator GRANT USAGE, SELECT ON SEQUENCES TO omnethry_app;

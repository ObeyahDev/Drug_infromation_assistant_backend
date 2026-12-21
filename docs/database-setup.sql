-- Run ONCE on the PostgreSQL server, as an admin user (e.g. `postgres`):
--
--   psql postgres -f docs/database-setup.sql
--
-- Then set the password (it is never written in this file):
--
--   psql postgres -c "\password drug_app"
--
-- Creates a least-privilege login that owns only the app database.
-- Tables are created later by `npm run setup` (Prisma migrations), not here.

CREATE ROLE drug_app WITH LOGIN;

-- UTF8 is required: other encodings cannot store Arabic text.
CREATE DATABASE drug_assistant
  OWNER drug_app
  ENCODING 'UTF8'
  TEMPLATE template0;

-- Nobody except the owner may connect.
REVOKE ALL ON DATABASE drug_assistant FROM PUBLIC;

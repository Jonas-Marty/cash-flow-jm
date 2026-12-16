-- This database belongs to the dev stack. The demo seed (scripts/dev/seed-demo.sh)
-- refuses any database without this setting, and production never has it.
ALTER DATABASE postgres SET "app.environment" TO 'dev';

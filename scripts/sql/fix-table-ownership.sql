-- Give every object in the public schema to the API's database user.
-- Run as the postgres superuser:
--   runuser -u postgres -- psql -v owner=gyds_admin -d gyds_explorer < fix-table-ownership.sql
--
-- Why: tables created by setup scripts running as "postgres" cannot be altered
-- by the API user. The API repairs its tables on startup, so the
-- feature list (/api/feature-gates) failed and every feature was hidden.

SELECT set_config('gyds.owner', :'owner', false);

DO $$
DECLARE
  r record;
  target text := current_setting('gyds.owner');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = target) THEN
    RAISE EXCEPTION 'Database role % does not exist', target;
  END IF;

  EXECUTE format('GRANT ALL ON SCHEMA public TO %I', target);

  -- ALTER TABLE also moves the sequences linked to each table.
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner <> target LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO %I', r.tablename, target);
    RAISE NOTICE 'Table % is now owned by %', r.tablename, target;
  END LOOP;

  FOR r IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' AND sequenceowner <> target LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO %I', r.sequencename, target);
  END LOOP;

  FOR r IN SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewowner <> target LOOP
    EXECUTE format('ALTER VIEW public.%I OWNER TO %I', r.viewname, target);
  END LOOP;
END $$;

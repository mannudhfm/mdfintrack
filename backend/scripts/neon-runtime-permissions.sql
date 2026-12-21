-- MD FinTrack runtime permissions for neondb.public.
-- In SQLTools, run each section separately on the indicated SSL connection.
-- Run A first. Run B only if the database or schema permissions are incorrect.
-- Run C as migration_user, then run D to see the effective runtime permissions.

-- A. Read-only preflight, run as migration_user.
SELECT current_database() AS database_name,
       session_user AS connected_role,
       current_user AS active_role,
       pg_get_userbyid(d.datdba) AS database_owner,
       pg_get_userbyid(n.nspowner) AS schema_owner,
       has_database_privilege('runtime_user', d.oid, 'CONNECT') AS runtime_connect,
       has_schema_privilege('runtime_user', n.oid, 'USAGE') AS runtime_schema_usage,
       has_schema_privilege('runtime_user', n.oid, 'CREATE') AS runtime_schema_create,
       has_database_privilege('runtime_user', d.oid, 'CREATE') AS runtime_database_create,
       has_schema_privilege('migration_user', n.oid, 'USAGE') AS migration_schema_usage,
       has_schema_privilege('migration_user', n.oid, 'CREATE') AS migration_schema_create
FROM pg_database d CROSS JOIN pg_namespace n
WHERE d.datname = current_database() AND n.nspname = 'public';

-- B1. Database grants only, run as neondb_owner if needed.
DO $database_owner$
BEGIN
  IF current_database() <> 'neondb' OR session_user <> 'neondb_owner'
    OR current_user <> 'neondb_owner' THEN
    RAISE EXCEPTION 'Section B1 requires a direct neondb_owner connection to neondb';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_database WHERE datname = 'neondb' AND datdba = current_user::regrole) THEN
    RAISE EXCEPTION 'neondb_owner does not own this database';
  END IF;
  GRANT CONNECT ON DATABASE neondb TO runtime_user;
  REVOKE CREATE ON DATABASE neondb FROM PUBLIC, runtime_user;
END;
$database_owner$;

-- B2. Schema grants only, run if needed as the public schema owner.
-- If A reports pg_database_owner, use neondb_owner for B2.
DO $schema_owner$
BEGIN
  IF current_database() <> 'neondb' OR session_user <> current_user
    OR current_user NOT IN ('neondb_owner', 'migration_user') THEN
    RAISE EXCEPTION 'Section B2 requires a direct connection as the schema owner in neondb';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_namespace WHERE nspname = 'public'
    AND pg_has_role(current_user, nspowner, 'USAGE')) THEN
    RAISE EXCEPTION 'Run section B2 as the actual public schema owner';
  END IF;

  REVOKE CREATE ON SCHEMA public FROM PUBLIC, runtime_user;
  GRANT USAGE ON SCHEMA public TO runtime_user;
  GRANT USAGE, CREATE ON SCHEMA public TO migration_user;
END;
$schema_owner$;

-- C. Application object grants, run as migration_user on the same Neon branch.
-- This single statement is atomic. An ownership or effective ACL check failure rolls it back.
DO $migration$
DECLARE
  app_tables constant text[] := ARRAY[
    'account', 'app_user', 'category', 'category_budget', 'contribution',
    'event', 'event_allocation', 'idempotency_record', 'import_batch', 'import_row',
    'ledger_transaction', 'loan', 'loan_payment', 'loan_payment_leg', 'merchant_rule',
    'migration_record', 'monthly_budget', 'recurring_item', 'recurring_occurrence',
    'savings_allocation', 'savings_goal', 'session', 'subcategory', 'user_preference',
    'vendor', 'workspace', 'workspace_member', 'workspace_preference'
  ];
  trigger_functions constant text[] := ARRAY[
    'public.verify_posting_dates()', 'public.protect_account_opening()',
    'public.enforce_refunds()', 'public.enforce_loan_payment()',
    'public.enforce_loan_leg()', 'public.enforce_changed_loan_transaction()'
  ];
  helper_functions constant text[] := ARRAY[
    'public.verify_refund_total(uuid, character varying)',
    'public.verify_loan_payment(uuid, character varying)'
  ];
  runtime_role constant text := 'runtime_user';
  object_name text;
  object_oid oid;
  privilege_type text;
  expected_privileges text[];
  effective_execute boolean;
BEGIN
  IF current_database() <> 'neondb' OR session_user <> 'migration_user'
    OR current_user <> 'migration_user' THEN
    RAISE EXCEPTION 'Section C requires a direct migration_user connection to neondb';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = runtime_role AND rolcanlogin
    AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN (
      'migration_user', 'neondb_owner', 'neon_superuser', 'pg_read_all_data', 'pg_write_all_data'
    ) AND pg_has_role(runtime_role, oid, 'MEMBER')) THEN
    RAISE EXCEPTION 'runtime_user must be a restricted login without owner or privileged role membership';
  END IF;
  IF NOT has_database_privilege(runtime_role, 'neondb', 'CONNECT')
    OR has_database_privilege(runtime_role, 'neondb', 'CREATE')
    OR NOT has_schema_privilege(runtime_role, 'public', 'USAGE')
    OR has_schema_privilege(runtime_role, 'public', 'CREATE')
    OR NOT has_schema_privilege(current_user, 'public', 'USAGE')
    OR NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Check section A and have the database/schema owner correct the grants before retrying';
  END IF;

  -- migration_record is an application table for browser data imports.
  -- _prisma_migrations is Prisma CLI history and receives no runtime grant.
  FOREACH object_name IN ARRAY app_tables || ARRAY['audit_log', '_prisma_migrations'] LOOP
    SELECT c.oid INTO object_oid FROM pg_class c
    WHERE c.oid = to_regclass(format('public.%I', object_name))
      AND c.relkind IN ('r', 'p') AND c.relowner = current_user::regrole;
    IF object_oid IS NULL THEN
      RAISE EXCEPTION 'Expected public.% to exist and be owned by migration_user', object_name;
    END IF;

    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, runtime_user', object_name);
    IF object_name = 'audit_log' THEN
      GRANT SELECT, INSERT ON TABLE public.audit_log TO runtime_user;
      expected_privileges := ARRAY['SELECT', 'INSERT'];
    ELSIF object_name = '_prisma_migrations' THEN
      expected_privileges := ARRAY[]::text[];
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO runtime_user', object_name);
      expected_privileges := ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
    END IF;

    -- Use the server's table privilege list (including MAINTAIN on PostgreSQL 17+).
    FOR privilege_type IN SELECT DISTINCT acl.privilege_type
      FROM aclexplode(acldefault('r', current_user::regrole)) AS acl
    LOOP
      IF has_table_privilege(runtime_role, object_oid, privilege_type)
          <> (privilege_type = ANY(expected_privileges))
        OR has_table_privilege(runtime_role, object_oid, privilege_type || ' WITH GRANT OPTION')
        OR (CASE WHEN privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') THEN
          has_any_column_privilege(runtime_role, object_oid, privilege_type)
            <> (privilege_type = ANY(expected_privileges))
          OR has_any_column_privilege(runtime_role, object_oid, privilege_type || ' WITH GRANT OPTION')
        ELSE false END)
      THEN
        RAISE EXCEPTION 'Unexpected effective % privilege for runtime_user on public.%', privilege_type, object_name;
      END IF;
    END LOOP;
  END LOOP;

  -- Trigger entry points run through installed triggers. Only the helpers are
  -- called by name as the runtime role from the SECURITY INVOKER trigger bodies.
  FOREACH object_name IN ARRAY trigger_functions || helper_functions LOOP
    SELECT p.oid INTO object_oid FROM pg_proc p
    WHERE p.oid = to_regprocedure(object_name) AND p.proowner = current_user::regrole;
    IF object_oid IS NULL THEN
      RAISE EXCEPTION 'Expected % to exist and be owned by migration_user', object_name;
    END IF;

    EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || object_name || ' FROM PUBLIC, runtime_user';
    effective_execute := object_name = ANY(helper_functions);
    IF effective_execute THEN
      EXECUTE 'GRANT EXECUTE ON FUNCTION ' || object_name || ' TO runtime_user';
    END IF;
    IF has_function_privilege(runtime_role, object_oid, 'EXECUTE') <> effective_execute
      OR has_function_privilege(runtime_role, object_oid, 'EXECUTE WITH GRANT OPTION') THEN
      RAISE EXCEPTION 'Unexpected effective EXECUTE privilege for runtime_user on %', object_name;
    END IF;
  END LOOP;
  IF NOT has_function_privilege(runtime_role, 'pg_catalog.gen_random_uuid()', 'EXECUTE') THEN
    RAISE EXCEPTION 'runtime_user cannot execute the built-in gen_random_uuid() used by UUID defaults';
  END IF;

  -- Future migrations grant access to each new runtime object explicitly.
  -- Never give default table grants that would also expose fresh Prisma or audit tables.
  ALTER DEFAULT PRIVILEGES REVOKE ALL ON TABLES FROM PUBLIC, runtime_user;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, runtime_user;
  ALTER DEFAULT PRIVILEGES REVOKE ALL ON SEQUENCES FROM PUBLIC, runtime_user;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, runtime_user;
  ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, runtime_user;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, runtime_user;
  -- No application sequences exist today. If an app column later calls nextval,
  -- grant USAGE on that specific sequence in the migration that introduces it.
END;
$migration$;

-- D. Read-only verification, run as migration_user. Also rerun A.
-- Ordinary app tables: all four CRUD columns true. Audit: only read and insert.
-- Prisma history: all false. No covered table permits TRUNCATE or TRIGGER.
SELECT c.relname AS table_name,
       pg_get_userbyid(c.relowner) AS owner,
       has_table_privilege('runtime_user', c.oid, 'SELECT') AS can_read,
       has_table_privilege('runtime_user', c.oid, 'INSERT') AS can_insert,
       has_table_privilege('runtime_user', c.oid, 'UPDATE') AS can_update,
       has_table_privilege('runtime_user', c.oid, 'DELETE') AS can_delete,
       has_table_privilege('runtime_user', c.oid, 'TRUNCATE') AS can_truncate,
       has_table_privilege('runtime_user', c.oid, 'TRIGGER') AS can_create_trigger
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

-- The two public helpers and the built-in UUID function permit EXECUTE.
SELECT p.oid::regprocedure AS function_name,
       has_function_privilege('runtime_user', p.oid, 'EXECUTE') AS can_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE (n.nspname = 'public' AND p.proowner = 'migration_user'::regrole)
   OR p.oid = 'pg_catalog.gen_random_uuid()'::regprocedure
ORDER BY p.proname;

-- Expected zero sequence rows with the current application migration.
SELECT c.relname AS sequence_name,
       has_sequence_privilege('runtime_user', c.oid, 'USAGE') AS can_use,
       has_sequence_privilege('runtime_user', c.oid, 'SELECT') AS can_read,
       has_sequence_privilege('runtime_user', c.oid, 'UPDATE') AS can_set_value
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S'
ORDER BY c.relname;

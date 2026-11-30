BEGIN;

-- Renaming/moving a function preserves its OID, so pre-existing RLS policies
-- still call the private implementation after the legacy RPC migration. Rebind
-- those calls to the public wrappers, which enforce session/access checks.
-- Keep the private implementations inaccessible to browser roles.
SET LOCAL search_path = pg_catalog;

DO $block$
DECLARE
 policy_row record;
 legacy_function record;
 wrapper_name text;
 using_expression text;
 check_expression text;
 alteration text;
BEGIN
 FOR policy_row IN
  SELECT DISTINCT pol.oid, pol.polname, pol.polrelid,
   ns.nspname AS table_schema, tab.relname AS table_name
  FROM pg_policy pol
  JOIN pg_class tab ON tab.oid = pol.polrelid
  JOIN pg_namespace ns ON ns.oid = tab.relnamespace
  JOIN pg_depend dep ON dep.classid = 'pg_policy'::regclass AND dep.objid = pol.oid
   AND dep.refclassid = 'pg_proc'::regclass
  JOIN pg_proc fn ON fn.oid = dep.refobjid
  JOIN pg_namespace fn_ns ON fn_ns.oid = fn.pronamespace
  WHERE fn_ns.nspname = 'crm_private' AND fn.proname ~ '^hfm_legacy_[0-9]+$'
 LOOP
  SELECT pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)
   INTO using_expression, check_expression FROM pg_policy WHERE oid = policy_row.oid;

  FOR legacy_function IN
   SELECT DISTINCT fn.oid, fn.proname, fn.proargtypes
   FROM pg_depend dep
   JOIN pg_proc fn ON fn.oid = dep.refobjid
   JOIN pg_namespace ns ON ns.oid = fn.pronamespace
   WHERE dep.classid = 'pg_policy'::regclass AND dep.objid = policy_row.oid
    AND dep.refclassid = 'pg_proc'::regclass
    AND ns.nspname = 'crm_private' AND fn.proname ~ '^hfm_legacy_[0-9]+$'
  LOOP
   -- Discover the original name from the wrapper's call, rather than hardcoding
   -- environment-specific OIDs. Match argument types to preserve overloads.
   SELECT fn.proname INTO STRICT wrapper_name
   FROM pg_proc fn JOIN pg_namespace ns ON ns.oid = fn.pronamespace
   WHERE ns.nspname = 'public' AND fn.prosecdef
    AND fn.proargtypes = legacy_function.proargtypes
    AND position(format('crm_private.%I(', legacy_function.proname) IN fn.prosrc) > 0;

   using_expression := replace(using_expression,
    format('crm_private.%I(', legacy_function.proname), format('public.%I(', wrapper_name));
   check_expression := replace(check_expression,
    format('crm_private.%I(', legacy_function.proname), format('public.%I(', wrapper_name));
  END LOOP;

  alteration := format('ALTER POLICY %I ON %I.%I',
   policy_row.polname, policy_row.table_schema, policy_row.table_name);
  IF using_expression IS NOT NULL THEN
   alteration := alteration || format(' USING (%s)', using_expression);
  END IF;
  IF check_expression IS NOT NULL THEN
   alteration := alteration || format(' WITH CHECK (%s)', check_expression);
  END IF;
  EXECUTE alteration;
 END LOOP;
END $block$;

COMMIT;

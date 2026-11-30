BEGIN;
CREATE OR REPLACE FUNCTION public.crm_service_actor_context(p_actor_id uuid,p_ip text,p_requested_company_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.users%ROWTYPE; company uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service access required'; END IF;
 SELECT * INTO a FROM public.users WHERE id=p_actor_id AND is_active AND crm_role<>'client';
 IF a.id IS NULL THEN RAISE EXCEPTION 'Active staff access required'; END IF;
 IF a.crm_role='superior_admin' THEN
  company:=coalesce(p_requested_company_id,a.company_id,(SELECT id FROM public.crm_companies WHERE status='active' ORDER BY is_default_registration DESC,id LIMIT 1));
 ELSE
  SELECT company_id INTO company FROM public.crm_offices WHERE id=a.office_id;
  IF company IS NULL OR (p_requested_company_id IS NOT NULL AND p_requested_company_id IS DISTINCT FROM company) THEN RAISE EXCEPTION 'Office boundary violation'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.crm_companies WHERE id=company AND status='active') THEN RAISE EXCEPTION 'Company is unavailable'; END IF;
 RETURN jsonb_build_object('actor_id',a.id,'role',a.crm_role,'is_admin',a.crm_role='superior_admin','office_id',a.office_id,'company_id',company,'access_scope',CASE WHEN a.crm_role='superior_admin' THEN 'platform' ELSE 'company' END);
END $$;
REVOKE ALL ON FUNCTION public.crm_service_actor_context(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_service_actor_context(uuid,text,uuid) TO service_role;
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN
 ('process_stake_completion','process_simulated_robot_profits','finalize_nowpayments_payment','finalize_btcpay_invoice','process_futures_engine','allocate_derivation_index','crm_resolve_registration_company','crm_registration_network_route') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.signature);
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION crm_private.guard_company_owned_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb; permitted boolean;
BEGIN
 IF auth.uid() IS NULL OR auth.role()='service_role' THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 PERFORM crm_private.assert_session();
 IF crm_private.actor_role()='superior_admin' THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_TABLE_NAME='crm_leads' THEN
  permitted:=true;
  FOR r IN SELECT value FROM jsonb_array_elements(CASE TG_OP WHEN 'INSERT' THEN jsonb_build_array(to_jsonb(NEW)) WHEN 'DELETE' THEN jsonb_build_array(to_jsonb(OLD)) ELSE jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) END) LOOP
   IF r->>'registered_user_id' IS NOT NULL THEN
    permitted:=permitted AND crm_private.can_access(auth.uid(),(r->>'registered_user_id')::uuid,true);
   ELSE
    permitted:=permitted AND coalesce((crm_private.actor_role()='office_admin' AND (r->>'office_id')::uuid=(SELECT office_id FROM public.users WHERE id=auth.uid())),false);
   END IF;
  END LOOP;
  IF permitted THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 END IF;
 RAISE EXCEPTION 'Record is outside your office or assignments';
END $$;
-- Prevent alternative legacy hierarchy/office/company entry points from
-- maintaining a second source of truth. History remains readable to Superior.
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND (p.proname LIKE 'crm_admin_%' OR p.proname LIKE 'crm_staff_%'
 OR p.proname IN ('crm_finalize_created_user','crm_set_account_role','crm_promote_client','crm_merge_orphan_client_identity')) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.signature);
 END LOOP;
END $$;
-- All previously exposed SECURITY DEFINER RPCs must validate client session
-- attestations too. Moving each original into the unexposed private schema
-- preserves its OID/dependencies, defaults, overloads, and return signature.
DO $block$
DECLARE f record; identity_args text; declaration_args text; result_type text; call_args text; old_name text; invocation text; anon_exec boolean; auth_exec boolean; checks text; arg integer; public_read boolean;
BEGIN
 FOR f IN SELECT p.*,n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prosecdef AND p.prokind='f' AND p.prorettype<>'trigger'::regtype
 AND p.proname NOT LIKE 'hfm_%' AND p.proname NOT IN ('handle_new_user','apply_wallet_transaction_balance')
 AND (has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('anon',p.oid,'EXECUTE'))
 LOOP
  identity_args:=pg_get_function_identity_arguments(f.oid); declaration_args:=pg_get_function_arguments(f.oid); result_type:=pg_get_function_result(f.oid);
  SELECT string_agg('$'||n,',' ORDER BY n) INTO call_args FROM generate_series(1,f.pronargs) n;
  old_name:='hfm_legacy_'||f.oid;
  anon_exec:=has_function_privilege('anon',f.oid,'EXECUTE'); auth_exec:=has_function_privilege('authenticated',f.oid,'EXECUTE');
  EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I',f.proname,identity_args,old_name);
  EXECUTE format('ALTER FUNCTION public.%I(%s) SET SCHEMA crm_private',old_name,identity_args);
  EXECUTE format('REVOKE ALL ON FUNCTION crm_private.%I(%s) FROM PUBLIC,anon,authenticated',old_name,identity_args);
  IF NOT EXISTS(SELECT 1 FROM unnest(f.proconfig) c WHERE c LIKE 'search_path=%') THEN
   EXECUTE format('ALTER FUNCTION crm_private.%I(%s) SET search_path=pg_catalog,public,extensions,pg_temp',old_name,identity_args);
  END IF;
  public_read:=f.proname IN ('get_current_eur_usd_rate','derivative_usd_per_currency','calculate_derivative_notional_usd','calculate_derivative_pnl_usd','calculate_derivative_spread_cost_usd');
  checks:=CASE WHEN public_read THEN 'IF auth.uid() IS NOT NULL THEN PERFORM crm_private.assert_session(); END IF; ' ELSE 'PERFORM crm_private.assert_session(); ' END;
  FOR arg IN 1..f.pronargs LOOP
   IF f.proargtypes[arg-1]='uuid'::regtype AND coalesce(f.proargnames[arg],'') ~ '(^|_)(user_id|client_id)$|^p_target(_id)?$' THEN
    checks:=checks||format('IF $%s IS NOT NULL THEN PERFORM crm_private.assert_actor_user_access($%s); END IF; ',arg,arg);
   END IF;
  END LOOP;
  invocation:=format('crm_private.%I(%s)',old_name,coalesce(call_args,''));
  invocation:=CASE WHEN f.prorettype='void'::regtype THEN 'PERFORM '||invocation||'; RETURN;'
   WHEN f.proretset THEN 'RETURN QUERY SELECT * FROM '||invocation||';'
   ELSE 'RETURN '||invocation||';' END;
  EXECUTE format('CREATE FUNCTION public.%I(%s) RETURNS %s LANGUAGE plpgsql SECURITY DEFINER SET search_path='''' AS %L',
   f.proname,declaration_args,result_type,'BEGIN '||checks||invocation||' END');
  EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC,anon,authenticated',f.proname,identity_args);
  IF anon_exec THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO anon',f.proname,identity_args); END IF;
  IF auth_exec THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated',f.proname,identity_args); END IF;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role',f.proname,identity_args);
 END LOOP;
END $block$;
-- Office records are visible to their office; only Superior mutates offices.
ALTER TABLE public.crm_offices ENABLE ROW LEVEL SECURITY;
CREATE POLICY hfm_office_boundary ON public.crm_offices AS RESTRICTIVE FOR ALL TO authenticated
 USING (crm_private.session_valid() AND (crm_private.actor_role()='superior_admin' OR id=(SELECT office_id FROM public.users WHERE id=auth.uid())))
 WITH CHECK (crm_private.session_valid() AND crm_private.actor_role()='superior_admin');
CREATE POLICY hfm_office_read ON public.crm_offices FOR SELECT TO authenticated USING (crm_private.session_valid() AND (crm_private.actor_role()='superior_admin' OR id=(SELECT office_id FROM public.users WHERE id=auth.uid())));
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN (
  'crm_workflow_desk_assignments','crm_agent_desk_assignments','crm_retention_manager_assignments','crm_agent_retention_assignments','crm_client_agent_assignments','crm_client_retention_assignments','crm_client_assignment_history'
 ) LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.table_name);
  EXECUTE format('CREATE POLICY hfm_legacy_assignment_boundary ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (crm_private.session_valid() AND crm_private.actor_role()=''superior_admin'') WITH CHECK (false)',t.table_name);
 END LOOP;
 IF to_regclass('public.crm_leads') IS NOT NULL THEN
  CREATE POLICY hfm_lead_boundary ON public.crm_leads AS RESTRICTIVE FOR ALL TO authenticated
   USING (crm_private.session_valid() AND (crm_private.actor_role()='superior_admin' OR
   (registered_user_id IS NULL AND crm_private.actor_role()='office_admin' AND office_id=(SELECT u.office_id FROM public.users u WHERE u.id=auth.uid())) OR public.hfm_can_read(registered_user_id)))
   WITH CHECK (crm_private.session_valid() AND (crm_private.actor_role()='superior_admin' OR
   (registered_user_id IS NULL AND crm_private.actor_role()='office_admin' AND office_id=(SELECT u.office_id FROM public.users u WHERE u.id=auth.uid())) OR public.hfm_can_read(registered_user_id)));
 END IF;
 IF to_regclass('storage.objects') IS NOT NULL THEN
  CREATE POLICY hfm_private_storage_boundary ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
   USING (bucket_id<>'kyc-documents' OR (crm_private.session_valid() AND public.hfm_can_read(nullif(split_part(name,'/',1),'')::uuid)))
   WITH CHECK (bucket_id<>'kyc-documents' OR (crm_private.session_valid() AND split_part(name,'/',1)=auth.uid()::text));
 END IF;
 IF to_regclass('public.messages') IS NOT NULL AND to_regclass('public.conversations') IS NOT NULL THEN
  CREATE POLICY hfm_message_boundary ON public.messages AS RESTRICTIVE FOR ALL TO authenticated
   USING (EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=conversation_id AND public.hfm_can_read(c.user_id)))
   WITH CHECK (EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=conversation_id AND public.hfm_can_read(c.user_id)));
 END IF;
END $$;
REVOKE INSERT,UPDATE,DELETE ON public.crm_staff_roles,public.crm_agent_desk_assignments,public.crm_retention_manager_assignments,public.crm_client_agent_assignments,public.crm_client_retention_assignments FROM authenticated,anon;
-- Future tables/functions must opt into permissions deliberately.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
COMMIT;

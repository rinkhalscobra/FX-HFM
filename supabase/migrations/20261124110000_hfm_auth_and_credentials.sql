BEGIN;
CREATE TABLE crm_private.provision_intents (
 token uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL,
 email text NOT NULL, role text NOT NULL, office_id uuid, parent_id uuid,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
CREATE TABLE public.hfm_credential_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), requester_id uuid NOT NULL REFERENCES public.users(id),
 target_id uuid NOT NULL REFERENCES public.users(id), kind text NOT NULL CHECK(kind IN ('password','email')),
 new_email text, reason text NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','executing','completed')),
 approved_by uuid REFERENCES public.users(id), approved_at timestamptz, lease_id uuid, leased_at timestamptz,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '1 day', created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.hfm_credential_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoped_credential_requests ON public.hfm_credential_requests FOR SELECT TO authenticated USING (
 crm_private.session_valid() AND ((requester_id=auth.uid() AND public.hfm_can_manage(target_id)) OR
 (public.hfm_can_manage(requester_id) AND public.hfm_can_manage(target_id)))
);
GRANT SELECT ON public.hfm_credential_requests,public.hfm_audit,public.hfm_migration_issues TO authenticated;
CREATE TABLE crm_private.client_handoffs (
 token uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL, target_id uuid NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '2 minutes'
);
CREATE FUNCTION crm_private.credential_request_allowed(r public.hfm_credential_requests) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT a.is_active AND a.id<>r.target_id AND r.expires_at>now() AND
  crm_private.can_access(a.id,r.target_id,true) AND (a.password_reset_mode='direct' OR
  (a.password_reset_mode='approval' AND r.approved_by IS NOT NULL AND
   crm_private.can_access(r.approved_by,a.id,true) AND crm_private.can_access(r.approved_by,r.target_id,true) AND
   EXISTS(SELECT 1 FROM public.users p WHERE p.id=r.approved_by AND p.crm_role IN ('superior_admin','office_admin') AND p.password_reset_mode<>'denied')))
 FROM public.users a WHERE a.id=r.requester_id),false)
$$;

CREATE FUNCTION public.hfm_prepare_provision(p_actor uuid,p_email text,p_role text,p_office uuid,p_parent uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.users%ROWTYPE; p public.users%ROWTYPE; result uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service access required'; END IF;
 SELECT * INTO a FROM public.users WHERE id=p_actor AND is_active;
 IF a.id IS NULL OR a.crm_role NOT IN ('superior_admin','office_admin','supervisor','agent') THEN RAISE EXCEPTION 'Staff access required'; END IF;
 IF p_role NOT IN ('superior_admin','office_admin','supervisor','agent','client') THEN RAISE EXCEPTION 'Invalid role'; END IF;
 IF p_role IN ('superior_admin','office_admin') AND a.crm_role<>'superior_admin' THEN RAISE EXCEPTION 'Only Superior Admins appoint Office Admins'; END IF;
 IF a.crm_role<>'superior_admin' AND (a.office_id IS NULL OR a.office_id IS DISTINCT FROM p_office) THEN RAISE EXCEPTION 'Office boundary violation'; END IF;
 IF (a.crm_role IN ('supervisor','agent') AND p_role<>'client') THEN RAISE EXCEPTION 'Only Office Admins and Superior Admins assign agents to supervisors'; END IF;
 IF p_role<>'superior_admin' AND NOT EXISTS(SELECT 1 FROM public.crm_offices WHERE id=p_office AND status='active') THEN RAISE EXCEPTION 'Select an active office'; END IF;
 IF p_role IN ('agent','client') THEN
 SELECT * INTO p FROM public.users WHERE id=p_parent AND is_active;
 IF p.id IS NULL OR p.office_id IS DISTINCT FROM p_office OR
 p.crm_role<>(CASE p_role WHEN 'agent' THEN 'supervisor' ELSE 'agent' END) THEN RAISE EXCEPTION 'Select a manager in the same office'; END IF;
 IF p.id<>a.id AND NOT crm_private.can_access(a.id,p.id,true) THEN RAISE EXCEPTION 'Manager outside your assignments'; END IF;
 END IF;
 INSERT INTO crm_private.provision_intents(actor_id,email,role,office_id,parent_id) VALUES(a.id,lower(btrim(p_email)),p_role,p_office,p_parent) RETURNING token INTO result;
 RETURN result;
END $$;

-- This replaces company security codes with the live, case-sensitive agent code.
-- Provisioning staff requires a short-lived service-issued intent, never metadata
-- fields supplied directly by an anonymous browser.
CREATE OR REPLACE FUNCTION crm_private.assign_new_user_company() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m jsonb; g public.users%ROWTYPE; ticket crm_private.provision_intents%ROWTYPE;
BEGIN
 SELECT * INTO g FROM public.users WHERE id=NEW.id;
 IF FOUND THEN
  -- BEFORE INSERT also runs for the idempotent onboarding UPSERT. Restore its
  -- authoritative fields rather than interpreting stale Auth metadata.
  NEW.crm_role:=g.crm_role; NEW.office_id:=g.office_id; NEW.company_id:=g.company_id;
  NEW.supervisor_id:=g.supervisor_id; NEW.assigned_agent_id:=g.assigned_agent_id;
  NEW.agent_case_code:=g.agent_case_code; NEW.case_number:=g.case_number; NEW.is_admin:=g.is_admin;
  NEW.is_active:=g.is_active; NEW.password_reset_mode:=g.password_reset_mode; NEW.can_manage_transactions:=g.can_manage_transactions;
  RETURN NEW;
 END IF;
 SELECT raw_user_meta_data INTO m FROM auth.users WHERE id=NEW.id;
 IF nullif(m->>'hfm_provision_token','') IS NOT NULL THEN
 DELETE FROM crm_private.provision_intents WHERE token=(m->>'hfm_provision_token')::uuid AND email=lower(NEW.email) AND expires_at>now() RETURNING * INTO ticket;
 IF ticket.token IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=ticket.actor_id AND is_active AND crm_role<>'client') THEN RAISE EXCEPTION 'Invalid provisioning authorization'; END IF;
 -- Recheck the complete scope in case leadership changed since preparation.
 IF NOT EXISTS(SELECT 1 FROM public.users a WHERE a.id=ticket.actor_id AND a.is_active AND (
  a.crm_role='superior_admin' OR (a.office_id=ticket.office_id AND (
   (a.crm_role='office_admin' AND ticket.role IN ('supervisor','agent','client')) OR
   (a.crm_role='supervisor' AND ticket.role='client' AND crm_private.can_access(a.id,ticket.parent_id,true)) OR
   (a.crm_role='agent' AND ticket.role='client' AND ticket.parent_id=a.id))))) THEN RAISE EXCEPTION 'Provisioning authorization changed'; END IF;
 NEW.crm_role:=ticket.role; NEW.office_id:=ticket.office_id;
 NEW.supervisor_id:=CASE WHEN ticket.role='agent' THEN ticket.parent_id END;
 NEW.assigned_agent_id:=CASE WHEN ticket.role='client' THEN ticket.parent_id END;
 NEW.password_reset_mode:=CASE WHEN ticket.role IN ('superior_admin','office_admin') THEN 'direct' ELSE 'approval' END;
 NEW.can_manage_transactions:=(ticket.role IN ('superior_admin','office_admin'));
 ELSE
 SELECT * INTO g FROM public.users WHERE crm_role='agent' AND is_active AND office_id IS NOT NULL
 AND agent_case_code=btrim(coalesce(m->>'crm_registration_code','')) COLLATE "C" FOR SHARE;
 IF g.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.crm_offices WHERE id=g.office_id AND status='active') THEN RAISE EXCEPTION 'A valid active agent case number is required'; END IF;
 NEW.crm_role:='client'; NEW.office_id:=g.office_id; NEW.assigned_agent_id:=g.id; NEW.case_number:=g.agent_case_code;
 END IF;
 SELECT company_id INTO NEW.company_id FROM public.crm_offices WHERE id=NEW.office_id;
 NEW.is_admin:=(NEW.crm_role='superior_admin');
 RETURN NEW;
END $$;
-- handle_new_user formerly swallowed onboarding failures, leaving orphan Auth
-- rows. New registrations are atomic; failed routing rolls back Auth creation.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM set_config('hfm.onboarding_user',NEW.id::text,true);
 PERFORM crm_private.ensure_client_onboarding(NEW.id);
 PERFORM set_config('hfm.onboarding_user','',true);
 RETURN NEW;
END $$;

CREATE FUNCTION public.hfm_attest_client_session(p_user uuid,p_session uuid,p_case text,p_handoff uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u public.users%ROWTYPE; handoff crm_private.client_handoffs%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service access required'; END IF;
 SELECT * INTO u FROM public.users WHERE id=p_user AND is_active FOR SHARE;
 IF u.id IS NULL OR NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=p_session AND user_id=u.id) THEN RAISE EXCEPTION 'Invalid session'; END IF;
 IF u.crm_role<>'client' THEN RETURN; END IF;
 IF p_handoff IS NOT NULL THEN
 DELETE FROM crm_private.client_handoffs WHERE token=p_handoff AND target_id=u.id AND expires_at>now() RETURNING * INTO handoff;
 IF handoff.token IS NULL OR NOT crm_private.can_access(handoff.actor_id,u.id,true) THEN RAISE EXCEPTION 'Client handoff is invalid or no longer authorized'; END IF;
 ELSE
 IF u.case_number IS NULL OR u.case_number IS DISTINCT FROM btrim(p_case) COLLATE "C" OR NOT EXISTS(
 SELECT 1 FROM public.users g JOIN public.crm_offices o ON o.id=g.office_id
 WHERE g.id=u.assigned_agent_id AND g.crm_role='agent' AND g.is_active AND g.office_id=u.office_id AND o.status='active' AND g.agent_case_code=u.case_number
 ) THEN RAISE EXCEPTION 'Invalid sign-in credentials'; END IF;
 END IF;
 INSERT INTO crm_private.client_sessions(session_id,user_id,actor_id) VALUES(p_session,u.id,handoff.actor_id) ON CONFLICT(session_id) DO NOTHING;
END $$;
CREATE FUNCTION public.hfm_create_handoff(p_target uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid;
BEGIN
 PERFORM crm_private.assert_session();
 IF NOT crm_private.can_access(auth.uid(),p_target,true) OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_target AND crm_role='client' AND is_active) THEN RAISE EXCEPTION 'Client is outside your assignments'; END IF;
 IF (SELECT count(*) FROM public.hfm_audit WHERE actor_id=auth.uid() AND action='client_handoff' AND created_at>now()-interval '1 minute')>=10 THEN RAISE EXCEPTION 'Too many client dashboards opened; wait one minute'; END IF;
 DELETE FROM crm_private.client_handoffs WHERE expires_at<=now();
 INSERT INTO crm_private.client_handoffs(actor_id,target_id) VALUES(auth.uid(),p_target) RETURNING token INTO result;
 INSERT INTO public.hfm_audit(actor_id,target_id,action,reason) VALUES(auth.uid(),p_target,'client_handoff','Staff opened assigned client dashboard'); RETURN result;
END $$;
CREATE FUNCTION public.hfm_resolve_case(p_code text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('valid',true,'office',o.name) FROM public.users a JOIN public.crm_offices o ON o.id=a.office_id
 WHERE a.crm_role='agent' AND a.is_active AND o.status='active' AND a.agent_case_code=btrim(p_code) COLLATE "C"
$$;

CREATE FUNCTION public.hfm_request_credentials(p_target uuid,p_kind text,p_email text,p_reason text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.users%ROWTYPE; result uuid;
BEGIN
 PERFORM crm_private.assert_session(); SELECT * INTO a FROM public.users WHERE id=auth.uid();
 IF NOT crm_private.can_access(a.id,p_target,true) OR a.id=p_target OR a.password_reset_mode='denied' THEN RAISE EXCEPTION 'Credential changes are denied'; END IF;
 IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'A reason is required'; END IF;
 IF p_kind='email' AND coalesce(p_email,'') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'Enter a valid email'; END IF;
 INSERT INTO public.hfm_credential_requests(requester_id,target_id,kind,new_email,reason,status)
 VALUES(a.id,p_target,p_kind,CASE WHEN p_kind='email' THEN lower(btrim(p_email)) END,p_reason,
 CASE WHEN a.password_reset_mode='direct' THEN 'approved' ELSE 'pending' END) RETURNING id INTO result;
 RETURN result;
END $$;
CREATE FUNCTION public.hfm_review_credentials(p_request uuid,p_approve boolean,p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.hfm_credential_requests%ROWTYPE;
BEGIN
 PERFORM crm_private.assert_session(); SELECT * INTO STRICT r FROM public.hfm_credential_requests WHERE id=p_request FOR UPDATE;
 IF r.status<>'pending' OR r.expires_at<=now() OR NOT crm_private.can_access(auth.uid(),r.requester_id,true)
 OR NOT crm_private.can_access(auth.uid(),r.target_id,true) OR auth.uid()=r.requester_id OR crm_private.actor_role() NOT IN ('superior_admin','office_admin')
 OR EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND password_reset_mode='denied') THEN RAISE EXCEPTION 'You cannot review this request'; END IF;
 IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'A reason is required'; END IF;
 UPDATE public.hfm_credential_requests SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,approved_by=auth.uid(),approved_at=now() WHERE id=r.id;
 INSERT INTO public.hfm_audit(actor_id,target_id,action,after_data,reason) VALUES(auth.uid(),r.target_id,'review_credentials',jsonb_build_object('request_id',r.id,'approved',p_approve),p_reason);
END $$;
CREATE FUNCTION public.hfm_lease_credentials(p_actor uuid,p_request uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.hfm_credential_requests%ROWTYPE; a public.users%ROWTYPE; result uuid:=gen_random_uuid();
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service access required'; END IF;
 SELECT * INTO STRICT r FROM public.hfm_credential_requests WHERE id=p_request FOR UPDATE;
 SELECT * INTO a FROM public.users WHERE id=p_actor AND is_active;
 IF NOT crm_private.credential_request_allowed(r) THEN RAISE EXCEPTION 'Credential authorization is no longer valid'; END IF;
 IF r.requester_id<>p_actor OR r.status<>'approved' OR r.expires_at<=now() OR a.password_reset_mode='denied'
 OR NOT crm_private.can_access(p_actor,r.target_id,true) OR p_actor=r.target_id THEN RAISE EXCEPTION 'Credential authorization is no longer valid'; END IF;
 IF a.password_reset_mode='approval' AND (r.approved_by IS NULL OR NOT crm_private.can_access(r.approved_by,p_actor,true) OR NOT crm_private.can_access(r.approved_by,r.target_id,true)
 OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=r.approved_by AND crm_role IN ('superior_admin','office_admin') AND password_reset_mode<>'denied')) THEN RAISE EXCEPTION 'Approval is required'; END IF;
 UPDATE public.hfm_credential_requests SET status='executing',lease_id=result,leased_at=now() WHERE id=r.id;
 RETURN jsonb_build_object('lease_id',result,'target_id',r.target_id,'kind',r.kind,'new_email',r.new_email);
END $$;
-- GoTrue updates credentials before user_metadata, within one transaction. Check
-- the newly stamped lease at that last step: failure rolls back the earlier
-- password/email update as well as the metadata update.
CREATE FUNCTION crm_private.guard_auth_credentials() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.hfm_credential_requests%ROWTYPE; marker text:=NEW.raw_user_meta_data->>'hfm_credential_lease';
BEGIN
 IF marker IS NOT NULL AND marker IS DISTINCT FROM OLD.raw_user_meta_data->>'hfm_credential_lease' THEN
  SELECT * INTO r FROM public.hfm_credential_requests WHERE lease_id=marker::uuid AND target_id=NEW.id AND status='executing' FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Credential permit is invalid'; END IF;
  PERFORM id FROM public.users WHERE id IN (r.requester_id,r.target_id,r.approved_by) ORDER BY id FOR SHARE;
  IF NOT crm_private.credential_request_allowed(r) OR (r.kind='email' AND lower(NEW.email) IS DISTINCT FROM r.new_email) THEN RAISE EXCEPTION 'Credential authorization changed'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hfm_guard_auth_credentials BEFORE UPDATE OF raw_user_meta_data ON auth.users FOR EACH ROW EXECUTE FUNCTION crm_private.guard_auth_credentials();
CREATE FUNCTION public.hfm_finish_credentials(p_lease uuid,p_success boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.hfm_credential_requests%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service access required'; END IF;
 SELECT * INTO STRICT r FROM public.hfm_credential_requests WHERE lease_id=p_lease AND status='executing' FOR UPDATE;
 UPDATE public.hfm_credential_requests SET status=CASE WHEN p_success THEN 'completed' ELSE 'approved' END,lease_id=NULL WHERE id=r.id;
 IF p_success THEN
 DELETE FROM crm_private.client_sessions WHERE user_id=r.target_id;
 DELETE FROM auth.sessions WHERE user_id=r.target_id;
 INSERT INTO public.hfm_audit(actor_id,target_id,action,after_data,reason) VALUES(r.requester_id,r.target_id,'change_credentials',jsonb_build_object('kind',r.kind,'request_id',r.id),r.reason);
 END IF;
END $$;
CREATE FUNCTION crm_private.sync_auth_email() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.email IS DISTINCT FROM OLD.email THEN
  PERFORM set_config('hfm.auth_email','yes',true);
  UPDATE public.users SET email=NEW.email,updated_at=now() WHERE id=NEW.id;
  PERFORM set_config('hfm.auth_email','',true);
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER hfm_sync_auth_email AFTER UPDATE OF email ON auth.users FOR EACH ROW EXECUTE FUNCTION crm_private.sync_auth_email();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA crm_private FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_private.actor_role(),crm_private.session_valid() TO authenticated;
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'hfm_%' LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',f.signature,CASE WHEN f.proname IN ('hfm_prepare_provision','hfm_attest_client_session','hfm_lease_credentials','hfm_finish_credentials') THEN 'service_role' ELSE 'authenticated' END);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.hfm_resolve_case(text) TO anon;
COMMIT;

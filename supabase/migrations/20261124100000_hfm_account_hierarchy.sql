-- Canonical hierarchy. Historical CRM tables are retained as migration evidence,
-- but no longer confer permissions. This migration never deletes Auth accounts.
BEGIN;
ALTER TABLE public.users DISABLE TRIGGER USER;
CREATE SCHEMA IF NOT EXISTS crm_private;
REVOKE ALL ON SCHEMA crm_private FROM PUBLIC, anon, authenticated;

CREATE TABLE public.hfm_migration_issues (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES public.users(id), issue text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}', resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.hfm_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid, target_id uuid, action text NOT NULL,
  before_data jsonb, after_data jsonb, reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.users
  ADD COLUMN crm_role text NOT NULL DEFAULT 'client',
  ADD COLUMN supervisor_id uuid REFERENCES public.users(id),
  ADD COLUMN assigned_agent_id uuid REFERENCES public.users(id),
  ADD COLUMN agent_case_code text COLLATE "C",
  ADD COLUMN case_number text COLLATE "C",
  ADD COLUMN is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN password_reset_mode text NOT NULL DEFAULT 'approval',
  ADD COLUMN can_manage_transactions boolean NOT NULL DEFAULT false;

-- A company administrator is not silently promoted to global administrator.
UPDATE public.users u SET crm_role = CASE
  WHEN u.is_admin AND u.company_id IS NULL THEN 'superior_admin'
  WHEN u.is_admin THEN 'office_admin'
  WHEN r.role = 'workflow_manager' THEN 'office_admin'
  WHEN r.role IN ('desk_manager','retention_manager') THEN 'supervisor'
  WHEN r.role IN ('agent','retention') THEN 'agent'
  ELSE 'client' END
FROM (SELECT a.id, s.role FROM public.users a LEFT JOIN public.crm_staff_roles s ON s.user_id=a.id) r
WHERE r.id=u.id;
DO $$ DECLARE chosen uuid:=nullif(current_setting('hfm.bootstrap_superior_id',true),'')::uuid; BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE crm_role='superior_admin') THEN
  IF chosen IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=chosen AND is_admin) THEN
   RAISE EXCEPTION 'No existing platform administrator found. Set hfm.bootstrap_superior_id to an explicitly selected existing administrator and rerun this migration.';
  END IF;
  UPDATE public.users SET crm_role='superior_admin' WHERE id=chosen;
 END IF;
END $$;
-- Infer a missing office only when the old company has exactly one office.
UPDATE public.users u SET office_id=o.id FROM (
  SELECT company_id, (array_agg(id ORDER BY id))[1] id
  FROM public.crm_offices GROUP BY company_id HAVING count(*)=1
) o WHERE u.office_id IS NULL AND u.company_id=o.company_id AND u.crm_role<>'superior_admin';
INSERT INTO public.hfm_migration_issues(user_id,issue,details)
SELECT id,'missing_office',jsonb_build_object('legacy_role',crm_role,'company_id',company_id)
FROM public.users WHERE office_id IS NULL AND crm_role<>'superior_admin';
-- Preserve all accounts; offices with ambiguous leadership need explicit review.
WITH ranked AS (
 SELECT id, office_id,row_number() OVER(PARTITION BY office_id ORDER BY is_admin DESC,id) n
 FROM public.users WHERE crm_role='office_admin'
) INSERT INTO public.hfm_migration_issues(user_id,issue,details)
SELECT id,'office_admin_requires_appointment',jsonb_build_object('office_id',office_id)
FROM ranked WHERE office_id IS NULL OR n>1;
UPDATE public.users SET crm_role='supervisor' WHERE id IN (
 SELECT user_id FROM public.hfm_migration_issues WHERE issue='office_admin_requires_appointment'
);
UPDATE public.users u SET supervisor_id=a.desk_manager_id
FROM public.crm_agent_desk_assignments a,public.users p
WHERE a.agent_id=u.id AND p.id=a.desk_manager_id AND u.crm_role='agent'
AND p.crm_role='supervisor' AND p.office_id=u.office_id;
UPDATE public.users u SET supervisor_id=a.retention_manager_id
FROM public.crm_retention_manager_assignments a,public.users p
WHERE a.retention_id=u.id AND p.id=a.retention_manager_id AND u.crm_role='agent'
AND p.crm_role='supervisor' AND p.office_id=u.office_id AND u.supervisor_id IS NULL;
UPDATE public.users u SET assigned_agent_id=a.agent_id
FROM public.crm_client_agent_assignments a, public.users p
WHERE a.client_id=u.id AND p.id=a.agent_id AND u.crm_role='client'
AND p.crm_role='agent' AND p.office_id=u.office_id AND NOT coalesce(u.is_promoted,false);
UPDATE public.users u SET assigned_agent_id=a.retention_id
FROM public.crm_client_retention_assignments a, public.users p
WHERE a.client_id=u.id AND p.id=a.retention_id AND u.crm_role='client'
AND p.crm_role='agent' AND p.office_id=u.office_id AND (coalesce(u.is_promoted,false) OR u.assigned_agent_id IS NULL);
INSERT INTO public.hfm_migration_issues(user_id,issue,details)
SELECT u.id,'legacy_assignment_not_imported',jsonb_build_object('legacy_owner',x.owner_id)
FROM public.users u JOIN (
 SELECT client_id id,agent_id owner_id FROM public.crm_client_agent_assignments
 UNION SELECT client_id,retention_id FROM public.crm_client_retention_assignments
) x ON x.id=u.id WHERE u.assigned_agent_id IS NULL;
-- New codes are unique and case-sensitive. They never alter the Auth identity.
UPDATE public.users SET agent_case_code='HFM-'||replace(id::text,'-','') WHERE crm_role='agent';
UPDATE public.users c SET case_number=a.agent_case_code FROM public.users a WHERE c.assigned_agent_id=a.id;
UPDATE public.users SET is_admin=(crm_role='superior_admin'),
 password_reset_mode=CASE WHEN crm_role IN ('superior_admin','office_admin') THEN 'direct' ELSE 'approval' END,
 can_manage_transactions=(crm_role IN ('superior_admin','office_admin'));
ALTER TABLE public.users ADD CONSTRAINT hfm_role CHECK(crm_role IN ('superior_admin','office_admin','supervisor','agent','client')),
 ADD CONSTRAINT hfm_reset_mode CHECK(password_reset_mode IN ('direct','approval','denied')),
 ADD CONSTRAINT hfm_case_format CHECK(agent_case_code IS NULL OR (agent_case_code=btrim(agent_case_code) AND length(agent_case_code) BETWEEN 3 AND 64));
CREATE UNIQUE INDEX hfm_one_office_admin ON public.users(office_id) WHERE crm_role='office_admin';
CREATE UNIQUE INDEX hfm_case_unique ON public.users(agent_case_code) WHERE agent_case_code IS NOT NULL;
CREATE INDEX hfm_agent_clients ON public.users(assigned_agent_id) WHERE assigned_agent_id IS NOT NULL;
CREATE INDEX hfm_supervisor_agents ON public.users(supervisor_id) WHERE supervisor_id IS NOT NULL;

CREATE TABLE crm_private.client_sessions (
 session_id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id),
 actor_id uuid REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now()
);
-- Existing browser sessions survive deployment. New client sessions require the
-- password + case-number exchange (or a scoped staff handoff).
INSERT INTO crm_private.client_sessions(session_id,user_id)
SELECT s.id,s.user_id FROM auth.sessions s JOIN public.users u ON u.id=s.user_id WHERE u.crm_role='client';

CREATE FUNCTION crm_private.can_access(p_actor uuid,p_target uuid,p_manage boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT a.is_active AND (a.crm_role='superior_admin' OR
 (a.id=t.id AND NOT p_manage) OR
 (a.office_id IS NOT NULL AND a.office_id=t.office_id AND (
  (a.crm_role='office_admin' AND t.crm_role IN ('supervisor','agent','client')) OR
  (a.crm_role='supervisor' AND ((t.crm_role='agent' AND t.supervisor_id=a.id) OR
   (t.crm_role='client' AND EXISTS(SELECT 1 FROM public.users g WHERE g.id=t.assigned_agent_id AND g.crm_role='agent' AND g.supervisor_id=a.id AND g.office_id=a.office_id)))) OR
  (a.crm_role='agent' AND t.crm_role='client' AND t.assigned_agent_id=a.id)
 ))) FROM public.users a CROSS JOIN public.users t WHERE a.id=p_actor AND t.id=p_target),false)
$$;
CREATE FUNCTION crm_private.session_valid() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.is_active
 AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=nullif(auth.jwt()->>'session_id','')::uuid AND s.user_id=u.id)
 AND (u.crm_role<>'client' OR EXISTS(SELECT 1 FROM crm_private.client_sessions s
 WHERE s.user_id=u.id AND s.session_id=nullif(auth.jwt()->>'session_id','')::uuid
 AND (s.actor_id IS NULL OR crm_private.can_access(s.actor_id,u.id,false)))))
$$;
CREATE FUNCTION crm_private.assert_session() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role()='service_role' THEN RETURN; END IF;
 IF NOT crm_private.session_valid() THEN RAISE EXCEPTION 'An active authorized session is required' USING ERRCODE='42501'; END IF;
END $$;
CREATE FUNCTION public.hfm_can_read(p_target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT crm_private.session_valid() AND crm_private.can_access(auth.uid(),p_target,false)
$$;
CREATE FUNCTION public.hfm_can_manage(p_target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT crm_private.session_valid() AND crm_private.can_access(auth.uid(),p_target,true)
$$;
CREATE OR REPLACE FUNCTION crm_private.actor_role_for(p_actor_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT crm_role FROM public.users WHERE id=p_actor_id AND is_active),'client')
$$;
CREATE OR REPLACE FUNCTION crm_private.actor_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT crm_private.actor_role_for(auth.uid()) $$;
CREATE OR REPLACE FUNCTION public.crm_my_role() RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM crm_private.assert_session(); RETURN crm_private.actor_role(); END $$;
CREATE OR REPLACE FUNCTION crm_private.can_actor_view_client(p_actor_id uuid,p_client_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT crm_private.can_access(p_actor_id,p_client_id,false) AND EXISTS(SELECT 1 FROM public.users WHERE id=p_client_id AND crm_role='client')
$$;
CREATE OR REPLACE FUNCTION crm_private.admin_can_manage_user(p_actor_id uuid,p_target_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT crm_private.can_access(p_actor_id,p_target_id,true)
$$;
CREATE OR REPLACE FUNCTION crm_private.assert_actor_user_access(p_target uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role()='service_role' THEN RETURN; END IF;
 IF nullif(current_setting('hfm.onboarding_user',true),'')::uuid=p_target THEN RETURN; END IF;
 PERFORM crm_private.assert_session();
 IF NOT crm_private.can_access(auth.uid(),p_target,false) THEN RAISE EXCEPTION 'Account is outside your assignments' USING ERRCODE='42501'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.require_admin() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role()='service_role' THEN RETURN; END IF;
 PERFORM crm_private.assert_session();
 IF crm_private.actor_role()<>'superior_admin' THEN RAISE EXCEPTION 'Superior Admin access required' USING ERRCODE='42501'; END IF;
END $$;

-- A dedicated trigger protects canonical security fields even inside obsolete
-- SECURITY DEFINER RPCs. Only the canonical mutation below sets its internal flag.
CREATE FUNCTION crm_private.hfm_guard_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.users%ROWTYPE; a public.users%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' AND NEW.email IS DISTINCT FROM OLD.email AND coalesce(current_setting('hfm.auth_email',true),'')<>'yes' THEN RAISE EXCEPTION 'Change login emails through the credential workflow'; END IF;
 IF TG_OP='UPDATE' AND (NEW.crm_role,NEW.office_id,NEW.company_id,NEW.supervisor_id,NEW.assigned_agent_id,
 NEW.agent_case_code,NEW.case_number,NEW.is_active,NEW.password_reset_mode,NEW.can_manage_transactions,NEW.is_admin)
 IS DISTINCT FROM (OLD.crm_role,OLD.office_id,OLD.company_id,OLD.supervisor_id,OLD.assigned_agent_id,
 OLD.agent_case_code,OLD.case_number,OLD.is_active,OLD.password_reset_mode,OLD.can_manage_transactions,OLD.is_admin)
 AND coalesce(current_setting('hfm.account_mutation',true),'')<>'yes' THEN
 RAISE EXCEPTION 'Use the hierarchy administration workflow' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND (NEW.crm_role,NEW.office_id,NEW.company_id,NEW.supervisor_id,NEW.assigned_agent_id,NEW.agent_case_code,NEW.case_number,NEW.is_active,NEW.password_reset_mode,NEW.can_manage_transactions,NEW.is_admin)
 IS DISTINCT FROM (OLD.crm_role,OLD.office_id,OLD.company_id,OLD.supervisor_id,OLD.assigned_agent_id,OLD.agent_case_code,OLD.case_number,OLD.is_active,OLD.password_reset_mode,OLD.can_manage_transactions,OLD.is_admin)
 AND auth.uid() IS NOT NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN
  PERFORM crm_private.assert_session(); SELECT * INTO a FROM public.users WHERE id=auth.uid();
  IF a.id=OLD.id OR NOT crm_private.can_access(a.id,OLD.id,true) THEN RAISE EXCEPTION 'Account is outside your hierarchy'; END IF;
  IF (NEW.office_id IS DISTINCT FROM OLD.office_id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.crm_role IN ('superior_admin','office_admin') OR OLD.crm_role IN ('superior_admin','office_admin')) AND a.crm_role<>'superior_admin' THEN RAISE EXCEPTION 'Superior Admin access required'; END IF;
  IF (NEW.crm_role,NEW.supervisor_id,NEW.password_reset_mode,NEW.can_manage_transactions) IS DISTINCT FROM (OLD.crm_role,OLD.supervisor_id,OLD.password_reset_mode,OLD.can_manage_transactions) AND a.crm_role NOT IN ('superior_admin','office_admin') THEN RAISE EXCEPTION 'Office Admin access required'; END IF;
  IF NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id AND (a.crm_role NOT IN ('superior_admin','office_admin','supervisor') OR (NEW.assigned_agent_id IS NOT NULL AND NOT crm_private.can_access(a.id,NEW.assigned_agent_id,true))) THEN RAISE EXCEPTION 'Client assignment is outside your hierarchy'; END IF;
 END IF;
 IF NEW.crm_role<>'superior_admin' AND NEW.office_id IS NULL AND
 (TG_OP='INSERT' OR NEW.crm_role IS DISTINCT FROM OLD.crm_role OR NEW.office_id IS DISTINCT FROM OLD.office_id) THEN
 RAISE EXCEPTION 'An office is required'; END IF;
 IF NEW.supervisor_id IS NOT NULL THEN
 SELECT * INTO p FROM public.users WHERE id=NEW.supervisor_id FOR SHARE;
 IF NEW.crm_role<>'agent' OR p.crm_role<>'supervisor' OR p.office_id IS DISTINCT FROM NEW.office_id OR (NOT p.is_active AND (TG_OP='INSERT' OR NEW.supervisor_id IS DISTINCT FROM OLD.supervisor_id)) THEN RAISE EXCEPTION 'Select an active supervisor in the same office'; END IF;
 END IF;
 IF NEW.assigned_agent_id IS NOT NULL THEN
 SELECT * INTO p FROM public.users WHERE id=NEW.assigned_agent_id FOR SHARE;
 IF NEW.crm_role<>'client' OR p.crm_role<>'agent' OR p.office_id IS DISTINCT FROM NEW.office_id OR (NOT p.is_active AND (TG_OP='INSERT' OR NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id)) THEN RAISE EXCEPTION 'Select an active agent in the same office'; END IF;
 NEW.case_number:=p.agent_case_code;
 ELSIF NEW.crm_role='client' THEN NEW.case_number:=NULL;
 END IF;
 IF NEW.crm_role<>'agent' THEN NEW.agent_case_code:=NULL; END IF;
 IF NEW.crm_role='agent' AND NEW.agent_case_code IS NULL THEN NEW.agent_case_code:='HFM-'||replace(NEW.id::text,'-',''); END IF;
 NEW.is_admin:=(NEW.crm_role='superior_admin');
 RETURN NEW;
END $$;
ALTER TABLE public.users ENABLE TRIGGER USER;
CREATE TRIGGER zz_hfm_guard_account BEFORE INSERT OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION crm_private.hfm_guard_account();
-- Retire the old office/company mutation switches. The new trigger above is the
-- sole authority; profile and company guards still enforce record boundaries.
CREATE OR REPLACE FUNCTION crm_private.protect_client_security_state() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF NEW.is_promoted IS DISTINCT FROM OLD.is_promoted AND auth.role() IS DISTINCT FROM 'service_role' AND crm_private.actor_role()<>'superior_admin' THEN RAISE EXCEPTION 'Legacy promotion history cannot be changed'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION crm_private.protect_user_company() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN IF NEW.company_id IS DISTINCT FROM OLD.company_id AND coalesce(current_setting('hfm.account_mutation',true),'')<>'yes' THEN RAISE EXCEPTION 'Use office administration'; END IF; RETURN NEW; END $$;

CREATE FUNCTION public.hfm_context() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 PERFORM crm_private.assert_session();
 SELECT jsonb_build_object('id',id,'role',crm_role,'office_id',office_id,'case_number',case_number,
 'agent_case_code',agent_case_code,'password_reset_mode',password_reset_mode,'can_manage_transactions',can_manage_transactions) INTO result FROM public.users WHERE id=auth.uid(); RETURN result;
END $$;
CREATE FUNCTION public.hfm_workspace() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM crm_private.assert_session();
 IF crm_private.actor_role()='client' THEN RAISE EXCEPTION 'Staff access required'; END IF;
 RETURN jsonb_build_object('accounts',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'id',u.id,'email',u.email,'first_name',u.first_name,'last_name',u.last_name,'role',u.crm_role,'office_id',u.office_id,
 'supervisor_id',u.supervisor_id,'assigned_agent_id',u.assigned_agent_id,'agent_case_code',u.agent_case_code,
 'case_number',u.case_number,'is_active',u.is_active,'password_reset_mode',u.password_reset_mode,'can_manage_transactions',u.can_manage_transactions) ORDER BY u.email)
 FROM public.users u WHERE crm_private.can_access(auth.uid(),u.id,false)),'[]'::jsonb),
 'offices',coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.name) FROM public.crm_offices o
 WHERE crm_private.actor_role()='superior_admin' OR o.id=(SELECT office_id FROM public.users WHERE id=auth.uid())),'[]'::jsonb),
 'companies',CASE WHEN crm_private.actor_role()='superior_admin' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name)) FROM public.crm_companies),'[]'::jsonb) ELSE '[]'::jsonb END);
END $$;

CREATE FUNCTION public.hfm_update_account(p_target uuid,p_patch jsonb,p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.users%ROWTYPE; t public.users%ROWTYPE; o public.crm_offices%ROWTYPE; new_role text; new_office uuid;
BEGIN
 PERFORM crm_private.assert_session();
 -- Serialize hierarchy changes, including simultaneous office-admin appointments.
 PERFORM pg_advisory_xact_lock(74621,1);
 SELECT * INTO a FROM public.users WHERE id=auth.uid();
 SELECT * INTO t FROM public.users WHERE id=p_target FOR UPDATE;
 IF NOT FOUND OR NOT crm_private.can_access(a.id,t.id,true) OR a.id=t.id THEN RAISE EXCEPTION 'You cannot manage this account'; END IF;
 IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'An audit reason is required'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('role','office_id','supervisor_id','assigned_agent_id','agent_case_code','is_active','password_reset_mode','can_manage_transactions')) THEN RAISE EXCEPTION 'Unsupported account change'; END IF;
 new_role:=coalesce(p_patch->>'role',t.crm_role);
 new_office:=CASE WHEN p_patch?'office_id' THEN (p_patch->>'office_id')::uuid ELSE t.office_id END;
 IF (new_office IS DISTINCT FROM t.office_id OR new_role IN ('superior_admin','office_admin') OR t.crm_role IN ('superior_admin','office_admin')) AND a.crm_role<>'superior_admin' THEN RAISE EXCEPTION 'Only Superior Admins move accounts or appoint Office Admins'; END IF;
 IF (p_patch?'role' OR p_patch?'supervisor_id' OR p_patch?'password_reset_mode' OR p_patch?'can_manage_transactions') AND a.crm_role NOT IN ('superior_admin','office_admin') THEN RAISE EXCEPTION 'Office Admin access required'; END IF;
 IF p_patch?'agent_case_code' AND t.crm_role<>'agent' THEN RAISE EXCEPTION 'Case codes belong to agents'; END IF;
 IF p_patch?'assigned_agent_id' AND a.crm_role NOT IN ('superior_admin','office_admin','supervisor') THEN RAISE EXCEPTION 'A manager must assign clients'; END IF;
 IF p_patch?'assigned_agent_id' AND p_patch->>'assigned_agent_id' IS NOT NULL AND NOT crm_private.can_access(a.id,(p_patch->>'assigned_agent_id')::uuid,true) THEN RAISE EXCEPTION 'The selected agent is outside your assignments'; END IF;
 IF new_role IS DISTINCT FROM t.crm_role AND (EXISTS(SELECT 1 FROM public.users WHERE supervisor_id=t.id OR assigned_agent_id=t.id)) THEN RAISE EXCEPTION 'Reassign this account’s dependents before changing its role'; END IF;
 IF new_office IS DISTINCT FROM t.office_id AND EXISTS(SELECT 1 FROM public.users WHERE supervisor_id=t.id OR assigned_agent_id=t.id) THEN RAISE EXCEPTION 'Reassign dependents before moving this account to another office'; END IF;
 IF new_office IS NOT NULL THEN SELECT * INTO STRICT o FROM public.crm_offices WHERE id=new_office AND status='active'; END IF;
 PERFORM set_config('hfm.account_mutation','yes',true);
 UPDATE public.users SET crm_role=new_role,office_id=new_office,
 company_id=CASE WHEN new_office IS NOT NULL THEN o.company_id ELSE company_id END,
 supervisor_id=CASE WHEN new_role<>'agent' THEN NULL WHEN p_patch?'supervisor_id' THEN (p_patch->>'supervisor_id')::uuid WHEN new_office IS DISTINCT FROM t.office_id THEN NULL ELSE supervisor_id END,
 assigned_agent_id=CASE WHEN new_role<>'client' THEN NULL WHEN p_patch?'assigned_agent_id' THEN (p_patch->>'assigned_agent_id')::uuid WHEN new_office IS DISTINCT FROM t.office_id THEN NULL ELSE assigned_agent_id END,
 agent_case_code=CASE WHEN p_patch?'agent_case_code' THEN nullif(btrim(p_patch->>'agent_case_code'),'') ELSE agent_case_code END,
 is_active=CASE WHEN p_patch?'is_active' THEN (p_patch->>'is_active')::boolean ELSE is_active END,
 password_reset_mode=coalesce(p_patch->>'password_reset_mode',CASE WHEN new_role IS DISTINCT FROM t.crm_role THEN CASE WHEN new_role IN ('superior_admin','office_admin') THEN 'direct' ELSE 'approval' END ELSE password_reset_mode END),
 can_manage_transactions=CASE WHEN p_patch?'can_manage_transactions' THEN (p_patch->>'can_manage_transactions')::boolean WHEN new_role IS DISTINCT FROM t.crm_role THEN new_role IN ('superior_admin','office_admin') ELSE can_manage_transactions END,
 updated_at=now() WHERE id=t.id;
 UPDATE public.users c SET case_number=g.agent_case_code,updated_at=now() FROM public.users g WHERE g.id=t.id AND c.assigned_agent_id=g.id AND c.case_number IS DISTINCT FROM g.agent_case_code;
 PERFORM set_config('hfm.account_mutation','',true);
 INSERT INTO public.hfm_audit(actor_id,target_id,action,before_data,after_data,reason)
 SELECT a.id,t.id,'update_account',to_jsonb(t),to_jsonb(u),p_reason FROM public.users u WHERE u.id=t.id;
END $$;

CREATE FUNCTION public.hfm_save_office(p_id uuid,p_name text,p_code text,p_company uuid,p_reason text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid;
BEGIN
 PERFORM public.require_admin();
 IF length(btrim(p_name))<2 OR length(btrim(p_reason))<3 THEN RAISE EXCEPTION 'Office name and audit reason are required'; END IF;
 IF p_id IS NULL THEN INSERT INTO public.crm_offices(name,code,company_id,status,created_by) VALUES(btrim(p_name),upper(btrim(p_code)),p_company,'active',auth.uid()) RETURNING id INTO result;
 ELSE UPDATE public.crm_offices SET name=btrim(p_name),code=upper(btrim(p_code)),updated_at=now() WHERE id=p_id RETURNING id INTO result; END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'Office not found'; END IF;
 INSERT INTO public.hfm_audit(actor_id,target_id,action,after_data,reason) VALUES(auth.uid(),result,'save_office',jsonb_build_object('name',p_name),p_reason);
 RETURN result;
END $$;

-- RLS is restrictive: permissive legacy policies cannot widen the hierarchy.
DO $block$
DECLARE t record; key_col text;
BEGIN
 FOR t IN SELECT c.table_name FROM information_schema.tables c WHERE c.table_schema='public' AND c.table_type='BASE TABLE' LOOP
  SELECT column_name INTO key_col FROM information_schema.columns WHERE table_schema='public' AND table_name=t.table_name
   AND column_name IN ('user_id','client_id') AND udt_name='uuid' ORDER BY CASE column_name WHEN 'user_id' THEN 0 ELSE 1 END LIMIT 1;
  IF t.table_name='users' THEN key_col:='id'; END IF;
  IF key_col IS NOT NULL THEN
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.table_name);
   EXECUTE format('CREATE POLICY hfm_boundary ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.hfm_can_read(%I)) WITH CHECK (public.hfm_can_read(%I))',t.table_name,key_col,key_col);
   EXECUTE format('CREATE POLICY hfm_scoped_read ON public.%I FOR SELECT TO authenticated USING (public.hfm_can_read(%I))',t.table_name,key_col);
  END IF;
 END LOOP;
END $block$;
ALTER TABLE public.hfm_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hfm_migration_issues ENABLE ROW LEVEL SECURITY;
CREATE POLICY superior_audit ON public.hfm_audit FOR SELECT TO authenticated USING (crm_private.session_valid() AND
 (crm_private.actor_role()='superior_admin' OR (public.hfm_can_read(target_id) AND crm_private.actor_role()<>'client')));
CREATE POLICY superior_issues ON public.hfm_migration_issues FOR SELECT TO authenticated USING (crm_private.actor_role()='superior_admin' AND crm_private.session_valid());
-- Realtime publishes only the permitted own profile. Existing publications keep
-- all their tables. REPLICA IDENTITY supports case-number updates in open tabs.
ALTER TABLE public.users REPLICA IDENTITY FULL;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') AND NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='users') THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.users; END IF;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_private FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA crm_private FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA crm_private TO authenticated;
-- Policy helpers are read-only; mutations stay inaccessible in the private schema.
GRANT EXECUTE ON FUNCTION crm_private.actor_role(),crm_private.session_valid() TO authenticated;
GRANT EXECUTE ON FUNCTION public.hfm_can_read(uuid),public.hfm_context(),public.hfm_workspace(),public.hfm_update_account(uuid,jsonb,text),public.hfm_save_office(uuid,text,text,uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.hfm_context(),public.hfm_workspace(),public.hfm_update_account(uuid,jsonb,text),public.hfm_save_office(uuid,text,text,uuid,text) FROM PUBLIC,anon;
COMMIT;

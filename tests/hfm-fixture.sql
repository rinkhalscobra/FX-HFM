-- Minimal pre-refactor schema. Deliberately includes permissive legacy policies
-- to verify that the migration's restrictive policies close them.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; CREATE SCHEMA crm_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role',true),'') $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}') $$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon,service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated,anon,service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,encrypted_password text,raw_user_meta_data jsonb DEFAULT '{}');
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id));
CREATE TABLE public.crm_companies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,status text DEFAULT 'active',is_default_registration boolean DEFAULT false);
CREATE TABLE public.crm_offices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,code text,company_id uuid REFERENCES public.crm_companies(id),status text DEFAULT 'active',created_by uuid,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE TABLE public.users(id uuid PRIMARY KEY REFERENCES auth.users(id),email text,first_name text,last_name text,office_id uuid REFERENCES public.crm_offices(id),company_id uuid REFERENCES public.crm_companies(id),is_admin boolean DEFAULT false,is_promoted boolean DEFAULT false,updated_at timestamptz DEFAULT now());
CREATE TABLE public.crm_staff_roles(user_id uuid PRIMARY KEY REFERENCES public.users(id),role text);
CREATE TABLE public.crm_agent_desk_assignments(agent_id uuid,desk_manager_id uuid);
CREATE TABLE public.crm_retention_manager_assignments(retention_id uuid,retention_manager_id uuid);
CREATE TABLE public.crm_client_agent_assignments(client_id uuid,agent_id uuid);
CREATE TABLE public.crm_client_retention_assignments(client_id uuid,retention_id uuid);
CREATE TABLE public.balances(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid UNIQUE REFERENCES public.users(id),usd_balance numeric DEFAULT 0,usdt_balance numeric DEFAULT 0,btc_balance numeric DEFAULT 0,updated_at timestamptz DEFAULT now());
CREATE TABLE public.transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES public.users(id),type text,amount numeric,currency text,status text DEFAULT 'pending',description text,withdrawal_details jsonb,balance_effect jsonb,balance_processed_at timestamptz,balance_reversed_at timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE public.futures_positions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,margin numeric,is_open boolean);
CREATE TABLE public.futures_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,reserved_margin numeric,status text);
CREATE TABLE public.crm_leads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),office_id uuid,company_id uuid,registered_user_id uuid);
CREATE TABLE public.conversations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid);
CREATE TABLE public.messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),conversation_id uuid,sender_id uuid,content text);
ALTER TABLE public.crm_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY legacy_everyone ON public.crm_leads FOR ALL TO authenticated USING(true) WITH CHECK(true);
CREATE POLICY legacy_everyone ON public.messages FOR ALL TO authenticated USING(true) WITH CHECK(true);
CREATE SCHEMA storage;
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY legacy_everyone ON storage.objects FOR ALL TO authenticated USING(true) WITH CHECK(true);
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT ALL ON storage.objects TO authenticated;
CREATE FUNCTION public.get_current_eur_usd_rate() RETURNS numeric LANGUAGE sql AS $$ SELECT 1.2::numeric $$;
CREATE FUNCTION public.apply_wallet_transaction_balance() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER apply_wallet_transaction_balance BEFORE INSERT OR UPDATE OR DELETE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.apply_wallet_transaction_balance();
CREATE FUNCTION crm_private.assign_new_user_company() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER crm_assign_new_user_company_trigger BEFORE INSERT ON public.users FOR EACH ROW EXECUTE FUNCTION crm_private.assign_new_user_company();
CREATE FUNCTION crm_private.ensure_client_onboarding(p_user_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN
 INSERT INTO public.users(id,email) SELECT id,email FROM auth.users WHERE id=p_user_id ON CONFLICT(id) DO UPDATE SET email=excluded.email;
 INSERT INTO public.balances(user_id) VALUES(p_user_id) ON CONFLICT(user_id) DO NOTHING; RETURN '{"success":true}'; END $$;
-- Legacy signature compatibility matters when using CREATE OR REPLACE.
CREATE FUNCTION crm_private.actor_role_for(p_actor_id uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'client'::text $$;
CREATE FUNCTION crm_private.assert_actor_user_access(p_target uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION crm_private.admin_can_manage_user(p_actor_id uuid,p_target_id uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.legacy_self_records() RETURNS SETOF public.balances LANGUAGE sql SECURITY DEFINER AS $$ SELECT * FROM public.balances WHERE user_id=auth.uid() $$;
CREATE FUNCTION public.legacy_records_for_user(p_user_id uuid) RETURNS SETOF public.balances LANGUAGE sql SECURITY DEFINER AS $$ SELECT * FROM public.balances WHERE user_id=p_user_id $$;
CREATE FUNCTION public.legacy_default(p_user_id uuid,p_count integer DEFAULT 2) RETURNS TABLE(email text,total integer) LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN QUERY SELECT u.email,p_count FROM users u WHERE id=p_user_id; END $$;
CREATE FUNCTION public.legacy_default(p_count integer DEFAULT 2) RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$ SELECT p_count $$;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balances ENABLE ROW LEVEL SECURITY;
-- Real legacy policies retain function OID dependencies when the RPC migration
-- renames/moves their helper. Keep them permissive to exercise hfm_boundary too.
CREATE FUNCTION public.check_admin_role(user_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.users u WHERE u.id=user_id AND u.is_admin)
$$;
CREATE POLICY legacy_everyone ON public.users FOR ALL TO authenticated
 USING(public.check_admin_role(auth.uid()) OR auth.uid() IS NOT NULL)
 WITH CHECK(public.check_admin_role(auth.uid()) OR auth.uid() IS NOT NULL);
CREATE POLICY legacy_everyone ON public.balances FOR ALL TO authenticated
 USING(public.check_admin_role(auth.uid()) OR auth.uid() IS NOT NULL)
 WITH CHECK(public.check_admin_role(auth.uid()) OR auth.uid() IS NOT NULL);
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can manage all transactions" ON public.transactions FOR ALL TO authenticated
 USING(public.check_admin_role(auth.uid())) WITH CHECK(public.check_admin_role(auth.uid()));
INSERT INTO public.crm_companies(id,name) VALUES('10000000-0000-0000-0000-000000000001','Company'),('10000000-0000-0000-0000-000000000002','Other company');
INSERT INTO public.crm_offices(id,name,code,company_id) VALUES
('20000000-0000-0000-0000-000000000001','Berlin','BER','10000000-0000-0000-0000-000000000001'),
('20000000-0000-0000-0000-000000000002','Paris','PAR','10000000-0000-0000-0000-000000000002');
INSERT INTO auth.users(id,email) SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'user'||n||'@example.test' FROM generate_series(1,12) n;
INSERT INTO public.users(id,email,is_admin,office_id,company_id) SELECT id,email,id IN ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002'),
CASE WHEN id='00000000-0000-0000-0000-000000000001' THEN NULL WHEN id IN ('00000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000010') THEN '20000000-0000-0000-0000-000000000002'::uuid ELSE '20000000-0000-0000-0000-000000000001'::uuid END,
CASE WHEN id='00000000-0000-0000-0000-000000000001' THEN NULL WHEN id IN ('00000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000010') THEN '10000000-0000-0000-0000-000000000002'::uuid ELSE '10000000-0000-0000-0000-000000000001'::uuid END FROM auth.users;
INSERT INTO public.crm_staff_roles(user_id,role) VALUES
('00000000-0000-0000-0000-000000000003','desk_manager'),('00000000-0000-0000-0000-000000000004','agent'),
('00000000-0000-0000-0000-000000000005','agent'),('00000000-0000-0000-0000-000000000008','workflow_manager'),
('00000000-0000-0000-0000-000000000009','agent');
INSERT INTO public.crm_agent_desk_assignments VALUES('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000003');
INSERT INTO public.crm_client_agent_assignments VALUES('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000004'),('00000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000005'),('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000004');
INSERT INTO public.balances(user_id,usd_balance,usdt_balance) SELECT id,100,100 FROM public.users;
INSERT INTO auth.sessions(id,user_id) SELECT id,id FROM auth.users;
-- Balances already include these historical effects; migrating must not credit
-- them again. The second record deliberately lacks historical conversion units.
INSERT INTO transactions(id,user_id,type,amount,currency,status,balance_effect,balance_processed_at) VALUES
('00000000-0000-0000-0000-000000000050','00000000-0000-0000-0000-000000000011','deposit',10,'USD','completed','{"ledger_asset":"USD","ledger_amount":10}',now()),
('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000011','deposit',5,'USD','completed','{"external_balance_change":true}',now());
INSERT INTO transactions(id,user_id,type,amount,currency,status) VALUES
('00000000-0000-0000-0000-000000000052','00000000-0000-0000-0000-000000000011','deposit',7,'USD','completed');
INSERT INTO transactions(id,user_id,type,amount,currency,status,description,balance_processed_at,balance_effect) VALUES
('00000000-0000-0000-0000-000000000053','00000000-0000-0000-0000-000000000011','deposit',10,'USD','completed','Sandbox payment deposit - historic',now(),'{"external_balance_change":true}');
INSERT INTO storage.objects(bucket_id,name) SELECT 'kyc-documents',id::text||'/id.png' FROM public.users;
INSERT INTO conversations(id,user_id) SELECT id,id FROM public.users;
INSERT INTO messages(conversation_id,sender_id,content) SELECT id,id,'Private record' FROM public.users;
INSERT INTO crm_leads(id,office_id,company_id,registered_user_id) SELECT id,office_id,company_id,id FROM users;

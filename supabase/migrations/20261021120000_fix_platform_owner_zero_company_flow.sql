/*
  The platform-owner network and platform administrator are company-neutral.

  - A fresh platform may contain zero companies.
  - Companies are created only through crm_admin_create_company().
  - Adding another approved IP attaches it to the explicitly selected company.
  - Remove the empty legacy PRIMARY placeholder, but never delete a company
    that contains users, leads, offices, or approved company networks.
*/

DELETE FROM public.crm_companies c
WHERE c.code = 'PRIMARY'
  AND c.created_by IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.company_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.crm_leads l WHERE l.company_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.crm_offices o WHERE o.company_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM crm_private.admin_ip_allowlist a WHERE a.company_id = c.id);

CREATE OR REPLACE FUNCTION public.crm_admin_add_ip(
  p_ip text,
  p_label text DEFAULT '',
  p_company_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_address inet;
  v_label text := btrim(COALESCE(p_label, ''));
  v_scope text;
  v_network_company uuid;
  v_target uuid;
BEGIN
  PERFORM public.require_admin();

  BEGIN
    v_address := btrim(p_ip)::inet;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Enter a single valid IP address';
  END;

  IF position('/' IN p_ip) > 0 OR length(v_label) > 80 THEN
    RAISE EXCEPTION 'Enter a single valid IP and a label up to 80 characters';
  END IF;

  SELECT n.access_scope, n.company_id
  INTO v_scope, v_network_company
  FROM crm_private.request_network_context() n;

  IF v_scope = 'platform' THEN
    IF p_company_id IS NULL THEN
      RAISE EXCEPTION 'Select a company before approving its IP address';
    END IF;
    v_target := p_company_id;
  ELSE
    v_target := v_network_company;
    IF p_company_id IS NOT NULL AND p_company_id IS DISTINCT FROM v_target THEN
      RAISE EXCEPTION 'This network may only manage its own company';
    END IF;
  END IF;

  IF v_target IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.crm_companies c
    WHERE c.id = v_target AND c.status = 'active'
  ) THEN
    RAISE EXCEPTION 'The selected company is unavailable';
  END IF;

  INSERT INTO crm_private.admin_ip_allowlist(
    address, label, created_by, company_id, access_scope
  ) VALUES (
    v_address, v_label, auth.uid(), v_target, 'company'
  );

  INSERT INTO public.admin_action_logs(
    admin_user_id, company_id, action, after_data, reason
  ) VALUES (
    auth.uid(), v_target, 'admin_ip_added',
    jsonb_build_object('ip', host(v_address), 'label', v_label),
    'CRM company network access'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.crm_admin_add_ip(text, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_admin_add_ip(text, text, uuid)
  TO authenticated;

NOTIFY pgrst, 'reload schema';

BEGIN;
CREATE FUNCTION public.hfm_resolve_migration_issue(p_issue bigint,p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.hfm_migration_issues%ROWTYPE;
BEGIN
 PERFORM public.require_admin();
 IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'A review reason is required'; END IF;
 SELECT * INTO STRICT i FROM public.hfm_migration_issues WHERE id=p_issue FOR UPDATE;
 IF i.issue='missing_office' AND EXISTS(SELECT 1 FROM public.users WHERE id=i.user_id AND office_id IS NULL AND crm_role<>'superior_admin') THEN RAISE EXCEPTION 'Assign an office first'; END IF;
 IF i.issue='transaction_ledger_snapshot_missing' AND EXISTS(SELECT 1 FROM public.transactions WHERE id=(i.details->>'transaction_id')::uuid AND ledger_reconciliation_required) THEN RAISE EXCEPTION 'Reconcile the original ledger snapshot first'; END IF;
 UPDATE public.hfm_migration_issues SET resolved_at=now() WHERE id=i.id;
 INSERT INTO public.hfm_audit(actor_id,target_id,action,after_data,reason) VALUES(auth.uid(),i.user_id,'migration_review',to_jsonb(i),p_reason);
END $$;
CREATE FUNCTION public.hfm_reconcile_ledger(p_transaction uuid,p_asset text,p_units numeric,p_reason text,p_applied boolean DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.transactions%ROWTYPE;
BEGIN
 PERFORM public.require_admin();
 IF p_asset NOT IN ('USDT','USD','BTC') OR p_units IS NULL OR p_units<=0 OR p_units='NaN'::numeric OR p_units='Infinity'::numeric OR length(btrim(coalesce(p_reason,'')))<10 THEN RAISE EXCEPTION 'Provide the original ledger asset, units and supporting audit evidence'; END IF;
 SELECT * INTO STRICT t FROM public.transactions WHERE id=p_transaction FOR UPDATE;
 IF t.type NOT IN ('deposit','nowpayments_deposit','withdrawal') OR NOT t.ledger_reconciliation_required THEN RAISE EXCEPTION 'Only unresolved historical funding snapshots can be reconciled'; END IF;
 IF t.balance_processed_at IS NULL AND p_applied IS NULL THEN RAISE EXCEPTION 'Confirm whether the current wallet includes this historical effect'; END IF;
 p_applied:=coalesce(p_applied,t.ledger_applied);
 IF (t.balance_effect->>'ledger_asset' IS NOT NULL AND t.balance_effect->>'ledger_asset' IS DISTINCT FROM p_asset)
 OR (t.balance_effect->>'ledger_amount' IS NOT NULL AND (t.balance_effect->>'ledger_amount')::numeric IS DISTINCT FROM p_units) THEN RAISE EXCEPTION 'Existing original ledger units cannot be changed'; END IF;
 PERFORM set_config('hfm.reconcile','yes',true);
 UPDATE public.transactions SET balance_effect=coalesce(balance_effect,'{}')||jsonb_build_object('ledger_asset',p_asset,'ledger_amount',p_units),
 ledger_applied=p_applied,ledger_reconciliation_required=false,
 balance_processed_at=CASE WHEN p_applied THEN coalesce(balance_processed_at,now()) ELSE balance_processed_at END,
 balance_reversed_at=CASE WHEN p_applied THEN NULL WHEN balance_processed_at IS NOT NULL THEN coalesce(balance_reversed_at,now()) ELSE NULL END WHERE id=t.id;
 PERFORM set_config('hfm.reconcile','',true);
 INSERT INTO public.hfm_audit(actor_id,target_id,action,before_data,after_data,reason) VALUES(auth.uid(),t.user_id,'reconcile_ledger',to_jsonb(t),jsonb_build_object('transaction_id',t.id,'ledger_asset',p_asset,'ledger_amount',p_units,'currently_applied',p_applied),p_reason);
END $$;
REVOKE ALL ON FUNCTION public.hfm_resolve_migration_issue(bigint,text),public.hfm_reconcile_ledger(uuid,text,numeric,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hfm_resolve_migration_issue(bigint,text),public.hfm_reconcile_ledger(uuid,text,numeric,text,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

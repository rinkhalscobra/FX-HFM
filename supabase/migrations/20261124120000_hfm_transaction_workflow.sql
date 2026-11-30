BEGIN;
ALTER TABLE public.transactions DISABLE TRIGGER USER;
ALTER TABLE public.transactions ADD COLUMN workflow_status text,
 ADD COLUMN ledger_applied boolean NOT NULL DEFAULT false,
 ADD COLUMN ledger_reconciliation_required boolean NOT NULL DEFAULT false;
UPDATE public.transactions SET workflow_status=CASE status WHEN 'completed' THEN 'approved' WHEN 'failed' THEN 'rejected' ELSE 'pending' END,
 ledger_applied=(balance_processed_at IS NOT NULL AND balance_reversed_at IS NULL);
UPDATE public.transactions SET ledger_reconciliation_required=true WHERE type IN ('deposit','nowpayments_deposit','withdrawal')
 AND ((balance_processed_at IS NOT NULL AND (balance_effect->>'ledger_amount' IS NULL OR balance_effect->>'ledger_asset' IS NULL))
 OR (balance_processed_at IS NULL AND (status IN ('completed','failed') OR type='withdrawal'))
 OR (ledger_applied IS DISTINCT FROM (CASE WHEN type='withdrawal' THEN status<>'failed' ELSE status='completed' END)));
-- Sandbox receipts describe the separate demo ledger, never live wallet money.
UPDATE public.transactions SET ledger_applied=false,ledger_reconciliation_required=false,
 balance_effect=coalesce(balance_effect,'{}')||jsonb_build_object('source','sandbox') WHERE description LIKE 'Sandbox payment deposit%';
ALTER TABLE public.transactions ALTER COLUMN workflow_status SET DEFAULT 'pending', ALTER COLUMN workflow_status SET NOT NULL;
ALTER TABLE public.transactions ADD CONSTRAINT hfm_transaction_status CHECK(workflow_status IN ('pending','processing','approved','rejected'));
INSERT INTO public.hfm_migration_issues(user_id,issue,details)
SELECT user_id,'transaction_ledger_snapshot_missing',jsonb_build_object('transaction_id',id,'type',type)
FROM public.transactions WHERE ledger_reconciliation_required;
ALTER TABLE public.transactions ENABLE TRIGGER USER;
CREATE TABLE public.hfm_transaction_journal (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,transaction_id uuid NOT NULL REFERENCES public.transactions(id),
 user_id uuid NOT NULL REFERENCES public.users(id),actor_id uuid,
 old_status text,new_status text NOT NULL,ledger_asset text,delta numeric NOT NULL,
 balance_after numeric,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.hfm_transaction_journal ENABLE ROW LEVEL SECURITY;
CREATE POLICY hfm_journal_read ON public.hfm_transaction_journal FOR SELECT TO authenticated USING(public.hfm_can_read(user_id));
GRANT SELECT ON public.hfm_transaction_journal TO authenticated;
-- Clients submit financial operations through their existing checked RPCs.
-- Direct REST writes cannot forge settlement markers or wallet balances.
REVOKE INSERT,UPDATE,DELETE ON public.transactions,public.balances FROM anon,authenticated;

CREATE OR REPLACE FUNCTION public.apply_wallet_transaction_balance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE asset text; units numeric; previous boolean:=false; desired boolean; delta numeric; available numeric; reserved numeric:=0; wallet public.balances%ROWTYPE; status_before text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Financial records must be rejected and retained for audit'; END IF;
 IF TG_OP='UPDATE' AND current_setting('hfm.reconcile',true)='yes' THEN
  IF (NEW.user_id,NEW.type,NEW.amount,NEW.currency,NEW.status,NEW.workflow_status,NEW.withdrawal_details)
  IS DISTINCT FROM (OLD.user_id,OLD.type,OLD.amount,OLD.currency,OLD.status,OLD.workflow_status,OLD.withdrawal_details) THEN RAISE EXCEPTION 'Reconciliation may only supply the original ledger snapshot'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.user_id,NEW.type,NEW.amount,NEW.currency,NEW.withdrawal_details,NEW.balance_effect,NEW.balance_processed_at,NEW.balance_reversed_at,NEW.ledger_applied,NEW.ledger_reconciliation_required)
   IS DISTINCT FROM (OLD.user_id,OLD.type,OLD.amount,OLD.currency,OLD.withdrawal_details,OLD.balance_effect,OLD.balance_processed_at,OLD.balance_reversed_at,OLD.ledger_applied,OLD.ledger_reconciliation_required) THEN RAISE EXCEPTION 'Financial fields and ledger snapshots are immutable'; END IF;
  IF NEW.workflow_status IS NOT DISTINCT FROM OLD.workflow_status AND NEW.status IS DISTINCT FROM OLD.status THEN
   NEW.workflow_status:=CASE NEW.status WHEN 'completed' THEN 'approved' WHEN 'failed' THEN 'rejected' WHEN 'pending' THEN 'pending' ELSE NULL END;
  END IF;
  previous:=OLD.ledger_applied; status_before:=OLD.workflow_status;
 ELSE
  IF NEW.status='completed' THEN NEW.workflow_status:='approved'; ELSIF NEW.status='failed' THEN NEW.workflow_status:='rejected'; END IF;
 END IF;
 IF NEW.workflow_status IS NULL OR NEW.workflow_status NOT IN ('pending','processing','approved','rejected') THEN RAISE EXCEPTION 'Invalid transaction status'; END IF;
 NEW.status:=CASE NEW.workflow_status WHEN 'approved' THEN 'completed' WHEN 'rejected' THEN 'failed' ELSE 'pending' END;
 IF auth.uid() IS NOT NULL AND auth.role() IS DISTINCT FROM 'service_role' AND (
  (TG_OP='UPDATE' AND NEW.workflow_status IS DISTINCT FROM OLD.workflow_status) OR
  (TG_OP='INSERT' AND NEW.type IN ('deposit','nowpayments_deposit') AND NEW.workflow_status='approved')
 ) THEN
  PERFORM crm_private.assert_session();
  IF NOT EXISTS(SELECT 1 FROM public.users a WHERE a.id=auth.uid() AND a.is_active AND a.crm_role<>'client' AND a.can_manage_transactions)
  OR NOT crm_private.can_access(auth.uid(),NEW.user_id,true) THEN RAISE EXCEPTION 'Transaction management is not permitted'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND NEW.workflow_status IS DISTINCT FROM OLD.workflow_status AND auth.role() IS DISTINCT FROM 'service_role'
 AND coalesce(current_setting('hfm.transaction_mutation',true),'')<>'yes' AND crm_private.actor_role()<>'superior_admin' THEN RAISE EXCEPTION 'Use the authorized transaction workflow'; END IF;
 IF NEW.type NOT IN ('deposit','nowpayments_deposit','withdrawal') THEN
  IF TG_OP='UPDATE' AND NEW.workflow_status IS DISTINCT FROM OLD.workflow_status THEN RAISE EXCEPTION 'Reverse the originating trade or position before changing its settlement'; END IF;
  RETURN NEW;
 END IF;
 IF coalesce(NEW.description,'') LIKE 'Sandbox payment deposit%' OR NEW.balance_effect->>'source'='sandbox' THEN
  IF TG_OP='UPDATE' AND NEW.workflow_status IS DISTINCT FROM OLD.workflow_status THEN RAISE EXCEPTION 'Sandbox receipts settle in the separate demo ledger'; END IF;
  IF TG_OP='INSERT' THEN NEW.balance_effect:=jsonb_build_object('external_balance_change',true,'source','sandbox'); NEW.balance_processed_at:=now(); NEW.ledger_applied:=false; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND OLD.ledger_reconciliation_required THEN
  IF NEW.workflow_status IS DISTINCT FROM OLD.workflow_status THEN RAISE EXCEPTION 'Reconcile the original settlement evidence before changing this historical transaction'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='INSERT' AND (coalesce(NEW.description,'') LIKE 'CRM balance adjustment:%' OR coalesce(NEW.description,'') LIKE 'CRM USD balance adjustment:%' OR coalesce(NEW.description,'') LIKE 'CRM BTC balance adjustment:%') AND NEW.balance_processed_at IS NULL THEN
  NEW.balance_effect:=jsonb_build_object('external_balance_change',true); NEW.balance_processed_at:=now();
  IF NEW.description LIKE 'CRM USD balance adjustment:%' THEN NEW.currency:='USD'; ELSIF NEW.description LIKE 'CRM BTC balance adjustment:%' THEN NEW.currency:='BTC'; END IF;
 END IF;
 desired:=CASE WHEN NEW.type='withdrawal' THEN NEW.workflow_status<>'rejected' ELSE NEW.workflow_status='approved' END;
 asset:=NEW.balance_effect->>'ledger_asset'; units:=nullif(NEW.balance_effect->>'ledger_amount','')::numeric;
 -- Withdrawal RPCs already reserve funds before inserting. Preserve that exact
 -- snapshot; externally applied CRM adjustments also carry their original units.
 IF TG_OP='INSERT' AND NEW.balance_processed_at IS NOT NULL THEN
  NEW.ledger_applied:=(NEW.balance_reversed_at IS NULL);
  IF asset IS NULL OR units IS NULL THEN
   NEW.ledger_reconciliation_required:=true;
   INSERT INTO public.hfm_migration_issues(user_id,issue,details) VALUES(NEW.user_id,'transaction_ledger_snapshot_missing',jsonb_build_object('transaction_id',NEW.id,'type',NEW.type));
  END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND (asset IS NULL OR units IS NULL) AND OLD.balance_processed_at IS NOT NULL THEN
  IF NEW.workflow_status IS DISTINCT FROM OLD.workflow_status THEN RAISE EXCEPTION 'This legacy transaction needs its original ledger snapshot reconciled by a Superior Admin'; END IF;
  RETURN NEW;
 END IF;
 IF NOT desired AND NOT previous THEN RETURN NEW; END IF;
 IF asset IS NULL OR units IS NULL THEN
  asset:=upper(coalesce(NEW.withdrawal_details->>'currency',NEW.currency,'EUR'));
  IF asset='EUR' THEN units:=round(abs(NEW.amount)*public.get_current_eur_usd_rate(),8); asset:='USDT';
  ELSIF asset IN ('USD','BTC','USDT') THEN units:=abs(NEW.amount);
  ELSE RAISE EXCEPTION 'Unsupported wallet asset'; END IF;
  NEW.balance_effect:=jsonb_build_object('ledger_asset',asset,'ledger_amount',units);
 END IF;
 IF asset NOT IN ('USD','BTC','USDT') OR units IS NULL OR units<0 OR units='NaN'::numeric OR units='Infinity'::numeric THEN RAISE EXCEPTION 'Invalid ledger snapshot'; END IF;
 delta:=(desired::integer-previous::integer)*units*CASE WHEN NEW.type='withdrawal' THEN -1 ELSE 1 END;
 SELECT * INTO STRICT wallet FROM public.balances WHERE user_id=NEW.user_id FOR UPDATE;
 available:=CASE asset WHEN 'USD' THEN wallet.usd_balance WHEN 'BTC' THEN wallet.btc_balance ELSE wallet.usdt_balance END;
 IF delta<0 AND asset='USDT' THEN
  SELECT coalesce((SELECT sum(margin) FROM public.futures_positions WHERE user_id=NEW.user_id AND is_open),0)
   +coalesce((SELECT sum(reserved_margin) FROM public.futures_orders WHERE user_id=NEW.user_id AND status='open'),0) INTO reserved;
 END IF;
 IF delta<0 AND available+delta<reserved THEN RAISE EXCEPTION 'Insufficient available balance to reverse or reapply this transaction'; END IF;
 UPDATE public.balances SET
 usd_balance=usd_balance+CASE WHEN asset='USD' THEN delta ELSE 0 END,
 btc_balance=btc_balance+CASE WHEN asset='BTC' THEN delta ELSE 0 END,
 usdt_balance=usdt_balance+CASE WHEN asset='USDT' THEN delta ELSE 0 END,updated_at=now() WHERE user_id=NEW.user_id;
 NEW.ledger_applied:=desired;
 IF desired THEN NEW.balance_processed_at:=coalesce(NEW.balance_processed_at,now()); NEW.balance_reversed_at:=NULL;
 ELSIF previous THEN NEW.balance_reversed_at:=now(); END IF;
 INSERT INTO public.hfm_transaction_journal(transaction_id,user_id,actor_id,old_status,new_status,ledger_asset,delta,balance_after,reason)
 VALUES(NEW.id,NEW.user_id,auth.uid(),status_before,NEW.workflow_status,asset,delta,available+delta,
 coalesce(nullif(current_setting('hfm.transaction_reason',true),''),'Payment settlement'));
 RETURN NEW;
END $$;
-- Journal references are checked after the transaction row itself is inserted.
ALTER TABLE public.hfm_transaction_journal DROP CONSTRAINT hfm_transaction_journal_transaction_id_fkey;
ALTER TABLE public.hfm_transaction_journal ADD FOREIGN KEY(transaction_id) REFERENCES public.transactions(id) DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION public.hfm_set_transaction_status(p_transaction uuid,p_status text,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.transactions%ROWTYPE; result jsonb;
BEGIN
 PERFORM crm_private.assert_session();
 SELECT * INTO STRICT t FROM public.transactions WHERE id=p_transaction FOR UPDATE;
 IF NOT crm_private.can_access(auth.uid(),t.user_id,true) OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active AND can_manage_transactions AND crm_role<>'client') THEN RAISE EXCEPTION 'Transaction management is not permitted'; END IF;
 IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'A reason is required'; END IF;
 IF p_status NOT IN ('pending','processing','approved','rejected') THEN RAISE EXCEPTION 'Invalid status'; END IF;
 PERFORM set_config('hfm.transaction_mutation','yes',true); PERFORM set_config('hfm.transaction_reason',p_reason,true);
 -- Set the legacy column explicitly too, so existing UPDATE OF status payment
 -- and affiliate triggers observe the same approval in this transaction.
 UPDATE public.transactions SET workflow_status=p_status,status=CASE p_status WHEN 'approved' THEN 'completed' WHEN 'rejected' THEN 'failed' ELSE 'pending' END WHERE id=t.id RETURNING to_jsonb(transactions) INTO result;
 PERFORM set_config('hfm.transaction_mutation','',true); PERFORM set_config('hfm.transaction_reason','',true);
 INSERT INTO public.hfm_audit(actor_id,target_id,action,before_data,after_data,reason) VALUES(auth.uid(),t.user_id,'transaction_status',to_jsonb(t),result,p_reason);
 RETURN result;
END $$;
CREATE FUNCTION public.hfm_client_records(p_client uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM crm_private.assert_session();
 IF NOT crm_private.can_access(auth.uid(),p_client,false) OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_client AND crm_role='client') THEN RAISE EXCEPTION 'Client is outside your assignments'; END IF;
 RETURN jsonb_build_object('balance',(SELECT to_jsonb(b) FROM public.balances b WHERE user_id=p_client),
 'transactions',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC) FROM public.transactions t WHERE t.user_id=p_client),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.hfm_set_transaction_status(uuid,text,text),public.hfm_client_records(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hfm_set_transaction_status(uuid,text,text),public.hfm_client_records(uuid) TO authenticated;
COMMIT;

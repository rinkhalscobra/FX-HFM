import { translate, useLocale, getLocale } from '../lib/localization';
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, Clock, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import AppSelect from './AppSelect';

interface ManualDepositRequestProps {
  onSubmitted?: () => void;
  defaultCurrency?: 'EUR' | 'USD';
}

interface PendingRequest {
  id: string;
  amount: number;
  currency: 'EUR' | 'USD';
  status: string;
  createdAt: string;
}

export default function ManualDepositRequest({ onSubmitted, defaultCurrency = 'EUR' }: ManualDepositRequestProps) {
  useLocale();
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<'EUR' | 'USD'>(defaultCurrency);
  const [request, setRequest] = useState<PendingRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = request?.id;

  useEffect(() => {
    if (!requestId) return;

    const channel = supabase
      .channel(`manual-deposit-${requestId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'transactions',
          filter: `id=eq.${requestId}`,
        },
        (payload) => {
          const updated = payload.new as { status?: string };
          const nextStatus = updated.status;
          if (nextStatus) {
            setRequest((current) => current ? { ...current, status: nextStatus } : current);
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [requestId]);

  const submitRequest = async () => {
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 10) {
      setError(translate("The minimum deposit is {{v1}}10", { v1: currency === 'EUR' ? '€' : '$' }));
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('create-manual-deposit', {
        body: { amount: numericAmount, currency },
      });
      if (invokeError) {
        const context = (invokeError as { context?: Response }).context;
        const responseBody = context ? await context.json().catch(() => null) : null;
        throw new Error(responseBody?.error || invokeError.message);
      }
      if (!data?.success) throw new Error(data?.error || 'Unable to submit deposit request');

      setRequest({
        id: String(data.transaction_id),
        amount: Number(data.amount),
        currency,
        status: String(data.status),
        createdAt: String(data.created_at),
      });
      onSubmitted?.();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to submit deposit request');
    } finally {
      setLoading(false);
    }
  };

  const status = request?.status.toLowerCase();

  return (
    <div className="space-y-5">
      {!request ? (
        <>
          <div>
            <label className="mb-2 block text-sm text-slate-400">{translate("Deposit currency")}</label>
            <AppSelect value={currency} onChange={event => setCurrency(event.target.value as 'EUR' | 'USD')} className="w-full">
              <option value="EUR">{translate("Euro (EUR)")}</option>
              <option value="USD">{translate("US Dollar (USD)")}</option>
            </AppSelect>
          </div>
          <div>
            <label className="block text-sm text-slate-400 mb-2">{translate("Requested deposit amount")}</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">{translate(currency === 'EUR' ? '€' : '$')}</span>
              <input
                type="number"
                min="10"
                max="1000000"
                step="1"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder={translate("Enter amount")}
                className="w-full app-input pl-8 pr-20 py-3 rounded-xl"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">{translate(currency)}</span>
            </div>
          </div>

          <button
            onClick={submitRequest}
            disabled={loading || !amount}
            className="w-full app-action-primary disabled:opacity-60 text-white py-3 rounded-xl font-semibold flex items-center justify-center gap-2"
          >
            {loading ? <RefreshCw size={18} className="animate-spin" /> : <Clock size={18} />}
            {translate(loading ? 'Submitting...' : 'Submit Deposit Request')}
          </button>
        </>
      ) : (
        <div className={`border rounded-xl p-5 ${
          status === 'completed'
            ? 'bg-emerald-500/10 border-emerald-500/30'
            : status === 'failed'
              ? 'bg-red-500/10 border-red-500/30'
              : 'bg-amber-500/10 border-amber-500/30'
        }`}>
          <div className="flex items-center gap-3 mb-3">
            {status === 'completed' ? (
              <CheckCircle className="text-emerald-400" size={22} />
            ) : status === 'failed' ? (
              <AlertTriangle className="text-red-400" size={22} />
            ) : (
              <Clock className="text-amber-400" size={22} />
            )}
            <div>
              <p className="text-white font-semibold">
                {translate(new Intl.NumberFormat(getLocale(), { style: 'currency', currency: request.currency }).format(request.amount))}
              </p>
              <p className="text-sm text-slate-400 capitalize">{translate("Status: ")}{translate(request.status)}</p>
            </div>
          </div>
          <p className="text-xs text-slate-500 break-all">{translate("Reference: ")}{request.id}</p>
          <button
            onClick={() => {
              setRequest(null);
              setAmount('');
              setError(null);
            }}
            className="w-full mt-4 app-action-soft text-white py-2 rounded-xl"
          >
            {translate("Submit another request ")}</button>
        </div>
      )}

      {error && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 flex items-center gap-3 text-red-400">
          <AlertTriangle size={20} className="flex-shrink-0" />
          <span>{translate(error)}</span>
        </div>
      )}

      <p className="text-xs text-slate-500 text-center">
        {translate("Submit this after arranging your ")}{translate(currency)} {translate(" bank transfer. Your balance is credited only after CRM review. ")}</p>
    </div>
  );
}

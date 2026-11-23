import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { clearSelectedCrmCompanyId, getSelectedCrmCompanyId, resolveActiveCrmCompany, setSelectedCrmCompanyId, type CrmCompany } from '../lib/crmCompany';
import { useAuth } from './useAuth';

export function useCrmCompanyScope(enabled = true) {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id;
  const [companies, setCompanies] = useState<CrmCompany[]>([]);
  const [companyId, setCompanyIdState] = useState('');
  const [isPlatformNetwork, setIsPlatformNetwork] = useState(false);
  const [loading, setLoading] = useState(enabled);
  const [ready, setReady] = useState(!enabled);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled || authLoading || !userId) return;
    const request = ++generation.current;
    setLoading(true);
    setReady(false);
    try {
      const [list, context] = await Promise.all([supabase.rpc('crm_admin_list_companies'), supabase.rpc('crm_admin_network_context')]);
      if (request !== generation.current) return;
      if (list.error || context.error) throw new Error(list.error?.message || context.error?.message);
      const network = context.data as { is_platform?: boolean; company_id?: string | null } | null;
      const selection = resolveActiveCrmCompany(Array.isArray(list.data) ? list.data : [], getSelectedCrmCompanyId(), network || {});
      setCompanies(selection.companies);
      setIsPlatformNetwork(network?.is_platform === true);
      setCompanyIdState(selection.companyId);
      if (selection.companyId) setSelectedCrmCompanyId(selection.companyId);
      else clearSelectedCrmCompanyId();
      setError(null);
      setReady(true);
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof Error ? cause.message : 'Company access could not be loaded.');
    } finally { if (request === generation.current) setLoading(false); }
  }, [authLoading, enabled, userId]);
  useEffect(() => {
    setCompanyIdState('');
    setCompanies([]);
    setReady(!enabled);
    void refresh();
    return () => { generation.current += 1; };
  }, [refresh, enabled]);
  const setCompanyId = useCallback((next: string) => {
    if (!companies.some(company => company.id === next)) return;
    setCompanyIdState(next);
    setSelectedCrmCompanyId(next);
  }, [companies]);
  return { companies, companyId, setCompanyId, isPlatformNetwork, loading, ready, error, refresh };
}

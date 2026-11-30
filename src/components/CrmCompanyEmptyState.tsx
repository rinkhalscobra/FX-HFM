import { translate, useLocale } from '../lib/localization';
import { useNavigate } from 'react-router-dom';
import { Building2, RefreshCw } from 'lucide-react';

export default function CrmCompanyEmptyState({ title, loading, error, isPlatform, onRetry }: { title: string; loading: boolean; error: string | null; isPlatform: boolean; onRetry: () => void }) {
  useLocale();
  const navigate = useNavigate();
  return <main className="min-h-screen app-page-bg px-6 py-6 text-slate-200">
    <header className="mb-6 flex items-center justify-between border-b border-slate-700/30 pb-5"><h1 className="text-xl font-medium">{translate(title)}</h1><button type="button" onClick={() => navigate('/admin/clients')} className="ref-button ref-button-quiet">{translate("Client accounts")}</button></header>
    <section className="app-surface-primary mx-auto max-w-xl rounded-lg border p-8 text-center" aria-live="polite">
      <Building2 className="mx-auto mb-4 text-slate-400" size={30} />
      <h2 className="mb-2 text-lg font-medium">{translate(loading ? 'Loading companies...' : error ? 'Company access could not be loaded' : 'No active company configured')}</h2>
      <p className="mb-5 text-sm text-slate-400">{translate(error || (loading ? 'Checking the companies available to this account.' : isPlatform ? 'Create a company before adding offices, staff, clients or leads.' : 'No active company is available to this account. Contact your platform administrator.'))}</p>
      <div className="flex justify-center gap-3">{!loading && !error && isPlatform && <button type="button" onClick={() => navigate('/admin/ip-access#company-setup')} className="ref-button ref-button-primary">{translate("Set up a company")}</button>}<button type="button" onClick={onRetry} disabled={loading} className="ref-button ref-button-quiet"><RefreshCw size={15} />{translate("Retry")}</button></div>
    </section>
  </main>;
}

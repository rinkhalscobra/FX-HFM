const selectedCompanyKey = 'atlas-crm-company-id';

export const getSelectedCrmCompanyId = (): string | null => {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage.getItem(selectedCompanyKey); } catch { return null; }
};

export const setSelectedCrmCompanyId = (companyId: string): void => {
  try { window.localStorage.setItem(selectedCompanyKey, companyId); } catch { /* Selection still works in this tab. */ }
  window.dispatchEvent(new CustomEvent('crm-company-change', { detail: companyId }));
};

export const clearSelectedCrmCompanyId = (): void => {
  try { window.localStorage.removeItem(selectedCompanyKey); } catch { /* Selection still clears in this tab. */ }
  window.dispatchEvent(new CustomEvent('crm-company-change', { detail: '' }));
};

export interface CrmCompany {
  id: string;
  name: string;
  code: string;
  client_registration_code: string;
  status: 'active' | 'inactive';
  registration_key: string;
  registration_slug: string;
  registration_path: string;
  user_count: number;
  lead_count: number;
  office_count: number;
}

export function resolveActiveCrmCompany(companies: CrmCompany[], savedId: string | null, network: { is_platform?: boolean; company_id?: string | null }) {
  const available = companies.filter(company => company.status === 'active'
    && (network.is_platform || company.id === network.company_id));
  return { companies: available, companyId: available.find(company => company.id === savedId)?.id || available[0]?.id || '' };
}

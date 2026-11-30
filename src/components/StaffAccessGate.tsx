import { translate, useLocale } from '../lib/localization';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAccountAccess } from '../hooks/useAccountAccess';

export default function StaffAccessGate({ children, superiorOnly = false }: { children: ReactNode; superiorOnly?: boolean }) {
  useLocale();
 const { access, loading } = useAccountAccess();
 if (loading) return <div className="app-page-bg p-8">{translate("Verifying staff access…")}</div>;
 if (!access || access.role === 'client' || (superiorOnly && access.role !== 'superior_admin')) {
  return <div className="app-page-bg p-8" role="alert"><p>{translate(superiorOnly ? 'Superior Admin access required.' : 'Staff access required.')}</p><Link to="/dashboard">{translate("Return to dashboard")}</Link></div>;
 }
 return children;
}

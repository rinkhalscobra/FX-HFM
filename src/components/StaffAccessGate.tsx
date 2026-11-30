import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAccountAccess } from '../hooks/useAccountAccess';

export default function StaffAccessGate({ children, superiorOnly = false }: { children: ReactNode; superiorOnly?: boolean }) {
 const { access, loading } = useAccountAccess();
 if (loading) return <div className="app-page-bg p-8">Verifying staff access…</div>;
 if (!access || access.role === 'client' || (superiorOnly && access.role !== 'superior_admin')) {
  return <div className="app-page-bg p-8" role="alert"><p>{superiorOnly ? 'Superior Admin access required.' : 'Staff access required.'}</p><Link to="/dashboard">Return to dashboard</Link></div>;
 }
 return children;
}

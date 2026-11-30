import type { ReactNode } from 'react';
import StaffAccessGate from './StaffAccessGate';
// Retain imports used by older routes; IP addresses confer no account authority.
export default function AdminIpGate({children}: {children: ReactNode}) {
 return <StaffAccessGate superiorOnly>{children}</StaffAccessGate>;
}

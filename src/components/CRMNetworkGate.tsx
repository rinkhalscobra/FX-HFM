import type { ReactNode } from 'react';
import StaffAccessGate from './StaffAccessGate';
export default function CRMNetworkGate({children}: {children: ReactNode}) {
 return <StaffAccessGate>{children}</StaffAccessGate>;
}

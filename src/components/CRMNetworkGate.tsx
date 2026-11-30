import { translate, useLocale } from '../lib/localization';
import type { ReactNode } from 'react';
import StaffAccessGate from './StaffAccessGate';
export default function CRMNetworkGate({children}: {children: ReactNode}) {
  useLocale();
 return <StaffAccessGate>{translate(children)}</StaffAccessGate>;
}

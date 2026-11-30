import { translate, useLocale } from '../lib/localization';
import type { ReactNode } from 'react';
import StaffAccessGate from './StaffAccessGate';
// Retain imports used by older routes; IP addresses confer no account authority.
export default function AdminIpGate({children}: {children: ReactNode}) {
  useLocale();
 return <StaffAccessGate superiorOnly>{translate(children)}</StaffAccessGate>;
}

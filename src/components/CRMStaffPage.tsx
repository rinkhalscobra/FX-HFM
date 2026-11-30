import HierarchyWorkspace from './HierarchyWorkspace';
import type { AccountRole } from '../lib/permissions';
// Read current scope from the server instead of trusting a role prop.
export default function CRMStaffPage(_props: { role?: AccountRole }) {
 return <HierarchyWorkspace />;
}

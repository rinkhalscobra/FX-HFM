import HierarchyWorkspace from './HierarchyWorkspace';
// The old isAdmin prop no longer supplies authority.
export default function AdminCRMPage(_props: { isAdmin?: boolean }) {
 return <HierarchyWorkspace />;
}

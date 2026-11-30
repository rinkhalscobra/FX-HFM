import { useAccountAccess } from "../hooks/useAccountAccess";

export default function CaseNumberLabel() {
  const { access } = useAccountAccess();
  if (!access || access.role !== "client") return null;
  return (
    <span className="dashboard-client-id" aria-live="polite">
      Case: {access.case_number || "Awaiting assignment"}
    </span>
  );
}

import { translate, useLocale } from '../lib/localization';
import { useAccountAccess } from "../hooks/useAccountAccess";

export default function CaseNumberLabel() {
  useLocale();
  const { access } = useAccountAccess();
  if (!access || access.role !== "client") return null;
  return (
    <span className="dashboard-client-id" aria-live="polite">
      {translate("Case: ")}{access.case_number || translate("Awaiting assignment")}
    </span>
  );
}

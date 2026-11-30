export const roles = [
  "superior_admin",
  "office_admin",
  "supervisor",
  "agent",
  "client",
] as const;
export type AccountRole = (typeof roles)[number];
export type ResetMode = "direct" | "approval" | "denied";
export const roleLabels: Record<AccountRole, string> = {
  superior_admin: "Superior Admin",
  office_admin: "Office Admin",
  supervisor: "Supervisor",
  agent: "Agent",
  client: "Client",
};
export interface Account {
  id: string;
  email: string;
  first_name?: string;
  last_name?: string;
  role: AccountRole;
  office_id: string | null;
  supervisor_id: string | null;
  assigned_agent_id: string | null;
  agent_case_code: string | null;
  case_number: string | null;
  is_active: boolean;
  password_reset_mode: ResetMode;
  can_manage_transactions: boolean;
}
export interface AccessContext {
  id: string;
  role: AccountRole;
  office_id: string | null;
  case_number: string | null;
  agent_case_code: string | null;
  password_reset_mode: ResetMode;
  can_manage_transactions: boolean;
}
// Presentation only. The database independently applies these checks to every
// operation using current records, never a role or office from the browser.
export function canManage(
  actor: AccessContext,
  target: Account,
  accounts: Account[],
): boolean {
  if (actor.id === target.id) return false;
  if (actor.role === "superior_admin") return true;
  if (!actor.office_id || actor.office_id !== target.office_id) return false;
  if (actor.role === "office_admin")
    return ["supervisor", "agent", "client"].includes(target.role);
  if (actor.role === "supervisor")
    return (
      (target.role === "agent" && target.supervisor_id === actor.id) ||
      (target.role === "client" &&
        accounts.some(
          (a) =>
            a.id === target.assigned_agent_id &&
            a.supervisor_id === actor.id &&
            a.office_id === actor.office_id,
        ))
    );
  return (
    actor.role === "agent" &&
    target.role === "client" &&
    target.assigned_agent_id === actor.id
  );
}
export const isOfficeManager = (role: AccountRole) =>
  role === "superior_admin" || role === "office_admin";

import { translate, useLocale, getLocale } from '../lib/localization';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, useParams } from "react-router-dom";
import { RefreshCw, ShieldCheck, Users, ArrowLeft } from "lucide-react";
import BrandLogo from "./BrandLogo";
import LanguageSwitcher from './LanguageSwitcher';
import { useAccountAccess } from "../hooks/useAccountAccess";
import { useAuth } from "../hooks/useAuth";
import { supabase } from "../lib/supabaseClient";
import {
  canManage,
  isOfficeManager,
  roleLabels,
  roles,
  type Account,
  type AccountRole,
  type ResetMode,
} from "../lib/permissions";
import { openClientDashboard } from "../lib/clientAccess";
import "./HierarchyWorkspace.css";

type Office = { id: string; name: string; company_id: string; status: string };
type Company = { id: string; name: string };
type CredentialRequest = {
  id: string;
  requester_id: string;
  target_id: string;
  kind: "password" | "email";
  new_email: string | null;
  reason: string;
  status: string;
  expires_at: string;
};
type FundingTransaction = {
  id: string;
  type: string;
  amount: number;
  currency: string;
  workflow_status: string;
  created_at: string;
  balance_processed_at?: string;
  ledger_reconciliation_required?: boolean;
  balance_effect: {
    ledger_asset?: string;
    ledger_amount?: number;
    source?: string;
  } | null;
};
const isFunding = (tx: FundingTransaction) =>
  ["deposit", "nowpayments_deposit", "withdrawal"].includes(tx.type) &&
  tx.balance_effect?.source !== "sandbox";
const Field = ({ label, children }: { label: string; children: ReactNode }) => { useLocale(); return (
  <label className="hfm-field">
    <span>{translate(label)}</span>
    {translate(children)}
  </label>
); };

export default function HierarchyWorkspace() {
  useLocale();
  const {
    access,
    loading: accessLoading,
    error: accessError,
  } = useAccountAccess();
  const { signOut } = useAuth();
  const { accountId } = useParams();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [offices, setOffices] = useState<Office[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [requests, setRequests] = useState<CredentialRequest[]>([]);
  const [issues, setIssues] = useState<
    { id: number; user_id: string; issue: string }[]
  >([]);
  const [selectedId, setSelectedId] = useState(accountId || "");
  const [query, setQuery] = useState("");
  const [officeFilter, setOfficeFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [transactions, setTransactions] = useState<FundingTransaction[]>([]);
  const [balance, setBalance] = useState<Record<string, number> | null>(null);
  const [draft, setDraft] = useState<Partial<Account>>({});
  const [reason, setReason] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const currentScope = useRef("");
  currentScope.current = JSON.stringify([
    access?.id,
    access?.role,
    access?.office_id,
  ]);
  const currentSelected = useRef(selectedId);
  currentSelected.current = selectedId;

  const refresh = useCallback(async () => {
    if (!access || access.role === "client") return;
    const scope = JSON.stringify([access.id, access.role, access.office_id]);
    const [
      { data, error: workspaceError },
      { data: approvals, error: requestsError },
    ] = await Promise.all([
      supabase.rpc("hfm_workspace"),
      supabase
        .from("hfm_credential_requests")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200),
    ]);
    if (scope !== currentScope.current) return;
    if (workspaceError || requestsError) {
      setAccounts([]);
      setRequests([]);
      setError(
        workspaceError?.message ||
          requestsError?.message ||
          "Could not refresh access",
      );
      return;
    }
    setAccounts(data.accounts || []);
    setOffices(data.offices || []);
    setCompanies(data.companies || []);
    setRequests(approvals || []);
    if (access.role === "superior_admin") {
      const result = await supabase
        .from("hfm_migration_issues")
        .select("id,user_id,issue")
        .is("resolved_at", null)
        .limit(100);
      if (result.error) setError(result.error.message);
      else setIssues(result.data || []);
    }
  }, [access?.id, access?.role, access?.office_id]);
  useEffect(() => {
    void refresh();
    const channel = supabase
      .channel(`hierarchy-${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "users" },
        () => void refresh(),
      )
      .subscribe();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 10000);
    return () => {
      void supabase.removeChannel(channel);
      window.clearInterval(timer);
    };
  }, [refresh]);
  const selected = accounts.find((a) => a.id === selectedId);
  const editable = !!(
    access &&
    selected &&
    canManage(access, selected, accounts)
  );
  const manager = !!access && isOfficeManager(access.role);
  useEffect(() => {
    setDraft(selected || {});
    setReason("");
  }, [JSON.stringify(selected)]);
  const loadRecords = useCallback(async () => {
    if (!selected || selected.role !== "client") {
      setTransactions([]);
      setBalance(null);
      return;
    }
    const { data, error: recordsError } = await supabase.rpc(
      "hfm_client_records",
      { p_client: selected.id },
    );
    if (currentSelected.current !== selected.id) return;
    if (recordsError) {
      setTransactions([]);
      setBalance(null);
      setError(recordsError.message);
      return;
    }
    setTransactions(data.transactions || []);
    setBalance(data.balance);
  }, [selected?.id, selected?.role]);
  useEffect(() => {
    setTransactions([]);
    setBalance(null);
    void loadRecords();
  }, [loadRecords]);
  const run = async (work: () => Promise<void>, success: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      setNotice(success);
      await refresh();
      await loadRecords();
    } catch (failure) {
      setError(
        failure && typeof failure === "object" && "message" in failure
          ? String(failure.message)
          : "The operation failed",
      );
    } finally {
      setBusy(false);
    }
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const result = await supabase.rpc(name, args);
    if (result.error) throw result.error;
    return result.data;
  };
  const edge = async (body: Record<string, unknown>) => {
    const result = await supabase.functions.invoke("hfm-accounts", { body });
    if (result.error) {
      const detail = await result.error.context?.json?.().catch(() => null);
      throw new Error(detail?.error || result.error.message);
    }
    if (result.data?.error) throw new Error(result.data.error);
    return result.data;
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    const keys: (keyof Account)[] = [
      "role",
      "office_id",
      "supervisor_id",
      "assigned_agent_id",
      "agent_case_code",
      "is_active",
      "password_reset_mode",
      "can_manage_transactions",
    ];
    const patch = Object.fromEntries(
      keys
        .filter((key) => draft[key] !== selected[key])
        .map((key) => [key, draft[key]]),
    );
    void run(async () => {
      await rpc("hfm_update_account", {
        p_target: selected.id,
        p_patch: patch,
        p_reason: reason,
      });
    }, "Account updated");
  };
  const visible = useMemo(
    () =>
      accounts.filter(
        (a) =>
          (!officeFilter || a.office_id === officeFilter) &&
          `${a.email} ${a.first_name || ""} ${a.case_number || ""} ${a.agent_case_code || ""}`
            .toLowerCase()
            .includes(query.toLowerCase()),
      ),
    [accounts, query, officeFilter],
  );
  const allowedRoles =
    access?.role === "superior_admin"
      ? roles
      : access?.role === "office_admin"
        ? (["supervisor", "agent", "client"] as AccountRole[])
        : (["client"] as AccountRole[]);

  if (accessLoading)
    return <div className="hfm-workspace">{translate("Verifying account access…")}</div>;
  if (!access || access.role === "client")
    return (
      <div className="hfm-workspace" role="alert">
        <p>{translate(accessError || "Staff access is required.")}</p>
        <Link to="/dashboard">{translate("Return to dashboard")}</Link>
      </div>
    );
  return (
    <div className="hfm-workspace">
      <header className="hfm-workspace-header">
        <BrandLogo className="w-24 h-auto" />
        <div>
          <h1>{translate("Account management")}</h1>
          <p>
            {translate(roleLabels[access.role])} ·{" "}
            {offices.find((o) => o.id === access.office_id)?.name ||
              translate("All offices")}
          </p>
        </div>
        <LanguageSwitcher compact />
        <Link to="/dashboard">
          <ArrowLeft size={16} />
          {translate("Dashboard ")}</Link>
        <button onClick={() => void signOut()}>{translate("Sign out")}</button>
      </header>
      <main>
        <div className="hfm-toolbar">
          <h2>
            <Users size={20} /> {translate(" Offices and assignments ")}</h2>
          <button
            disabled={busy}
            onClick={() => void run(refresh, "Workspace refreshed")}
          >
            <RefreshCw size={16} />
            {translate("Refresh ")}</button>
          <button onClick={() => setShowCreate(!showCreate)}>
            {translate(showCreate ? "Close form" : "Create account")}
          </button>
        </div>
        <p className="hfm-hierarchy">
          {translate("Superior Admin → Office Admin → Supervisor → Agent → Client ")}</p>
        {(error || notice) && (
          <p
            className={error ? "hfm-error" : "hfm-success"}
            role={error ? "alert" : "status"}
          >
            {translate(error || notice)}
          </p>
        )}
        {showCreate && (
          <form
            className="hfm-panel hfm-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const fields = Object.fromEntries(new FormData(form));
              void run(async () => {
                await edge({ action: "create_user", ...fields });
                form.reset();
                setShowCreate(false);
              }, "Account created");
            }}
          >
            <h3 className="hfm-wide">{translate("Create an account")}</h3>
            <Field label={translate("Email")}>
              <input name="email" type="email" required autoComplete="off" />
            </Field>
            <Field label={translate("Initial password")}>
              <input
                name="password"
                type="password"
                minLength={12}
                maxLength={128}
                required
                autoComplete="new-password"
              />
            </Field>
            <Field label={translate("First name")}>
              <input name="first_name" required />
            </Field>
            <Field label={translate("Last name")}>
              <input name="last_name" required />
            </Field>
            <Field label={translate("Role")}>
              <select name="role">
                {allowedRoles.map((role) => (
                  <option key={role} value={role}>
                    {translate(roleLabels[role])}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={translate("Office")}>
              <select name="office_id" required>
                <option value="">{translate("Choose office")}</option>
                {offices
                  .filter((o) => o.status === "active")
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={translate("Supervisor for an agent; agent for a client")}>
              <select name="parent_id">
                <option value="">
                  {translate("No parent (administrators / supervisors) ")}</option>
                {accounts
                  .filter(
                    (a) =>
                      a.is_active && ["agent", "supervisor"].includes(a.role),
                  )
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {translate(roleLabels[a.role])} · {a.email}
                    </option>
                  ))}
              </select>
            </Field>
            <p>
              {translate("New staff use email and password. New clients use their assigned agent’s case number as well. ")}</p>
            <button disabled={busy}>{translate("Create account")}</button>
          </form>
        )}
        {access.role === "superior_admin" && (
          <details className="hfm-panel">
            <summary>
              {translate("Offices and migration review (")}{issues.length} {translate(" unresolved) ")}</summary>
            <div className="hfm-office-list">
              {offices.map((o) => (
                <p key={o.id}>
                  {o.name} ·{" "}
                  {accounts.find(
                    (a) => a.office_id === o.id && a.role === "office_admin",
                  )?.email || translate("Office Admin appointment required")}
                </p>
              ))}
            </div>
            <form
              className="hfm-grid"
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const f = Object.fromEntries(new FormData(form));
                void run(async () => {
                  await rpc("hfm_save_office", {
                    p_id: null,
                    p_name: f.name,
                    p_code: f.code,
                    p_company: f.company,
                    p_reason: f.reason,
                  });
                  form.reset();
                }, "Office created");
              }}
            >
              <Field label={translate("Office name")}>
                <input name="name" required />
              </Field>
              <Field label={translate("Office code")}>
                <input name="code" required />
              </Field>
              <Field label={translate("Company")}>
                <select name="company" required>
                  <option value="">{translate("Choose company")}</option>
                  {companies.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={translate("Audit reason")}>
                <input name="reason" required minLength={3} />
              </Field>
              <button disabled={busy}>{translate("Add office")}</button>
            </form>
            {issues.map((issue) => (
              <div className="hfm-review-row" key={issue.id}>
                <button onClick={() => setSelectedId(issue.user_id)}>
                  {accounts.find((a) => a.id === issue.user_id)?.email ||
                    issue.user_id}
                </button>
                <span>{translate(issue.issue.replace(/_/g, " "))}</span>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await rpc("hfm_resolve_migration_issue", {
                        p_issue: issue.id,
                        p_reason:
                          "Reviewed and reconciled in account workspace",
                      });
                    }, "Review recorded")
                  }
                >
                  {translate("Mark reviewed ")}</button>
              </div>
            ))}
          </details>
        )}
        <div className="hfm-layout">
          <section className="hfm-panel hfm-account-list" aria-label={translate("Accounts")}>
            <Field label={translate("Search accounts")}>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={translate("Email, name or case number")}
              />
            </Field>
            <Field label={translate("Office")}>
              <select
                value={officeFilter}
                onChange={(e) => setOfficeFilter(e.target.value)}
              >
                <option value="">{translate("All permitted offices")}</option>
                {offices.map((o) => (
                  <option value={o.id} key={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            <p>{visible.length} {translate(" accounts in your scope")}</p>
            {visible.map((a) => (
              <button
                className={
                  a.id === selectedId ? "hfm-account selected" : "hfm-account"
                }
                key={a.id}
                onClick={() => setSelectedId(a.id)}
              >
                <strong>
                  {a.first_name
                    ? `${a.first_name} ${a.last_name || ""}`
                    : a.email}
                </strong>
                {a.first_name && <span>{a.email}</span>}
                <small>
                  {translate(roleLabels[a.role])} ·{" "}
                  {offices.find((o) => o.id === a.office_id)?.name ||
                    translate("Office unassigned")}
                  {translate(!a.is_active ? " · Inactive" : "")}
                </small>
              </button>
            ))}
          </section>
          <section className="hfm-panel" aria-label={translate("Selected account")}>
            {selected ? (
              <>
                <h2>{selected.email}</h2>
                <p className="hfm-id">{selected.id}</p>
                <form onSubmit={save} className="hfm-grid">
                  <Field label={translate("Role")}>
                    <select
                      disabled={!editable || !manager}
                      value={draft.role || selected.role}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          role: e.target.value as AccountRole,
                          supervisor_id: null,
                          assigned_agent_id: null,
                          password_reset_mode: isOfficeManager(
                            e.target.value as AccountRole,
                          )
                            ? "direct"
                            : "approval",
                          can_manage_transactions: isOfficeManager(
                            e.target.value as AccountRole,
                          ),
                        })
                      }
                    >
                      {[...new Set([selected.role, ...allowedRoles])].map(
                        (role) => (
                          <option value={role} key={role}>
                            {translate(roleLabels[role])}
                          </option>
                        ),
                      )}
                    </select>
                  </Field>
                  <Field label={translate("Office")}>
                    <select
                      disabled={!editable || access.role !== "superior_admin"}
                      value={draft.office_id || ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          office_id: e.target.value || null,
                          supervisor_id: null,
                          assigned_agent_id: null,
                        })
                      }
                    >
                      <option value="">{translate("Office unassigned")}</option>
                      {offices.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {draft.role === "agent" && (
                    <>
                      <Field label={translate("Supervisor")}>
                        <select
                          disabled={!editable || !manager}
                          value={draft.supervisor_id || ""}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              supervisor_id: e.target.value || null,
                            })
                          }
                        >
                          <option value="">{translate("Unassigned")}</option>
                          {accounts
                            .filter(
                              (a) =>
                                a.role === "supervisor" &&
                                a.office_id === draft.office_id &&
                                a.is_active,
                            )
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.email}
                              </option>
                            ))}
                        </select>
                      </Field>
                      <Field label={translate("Case code (capitalization is preserved)")}>
                        <input
                          disabled={!editable}
                          value={draft.agent_case_code || ""}
                          minLength={3}
                          maxLength={64}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              agent_case_code: e.target.value,
                            })
                          }
                        />
                      </Field>
                    </>
                  )}
                  {draft.role === "client" && (
                    <>
                      <Field label={translate("Assigned agent")}>
                        <select
                          disabled={
                            !editable ||
                            ![
                              "superior_admin",
                              "office_admin",
                              "supervisor",
                            ].includes(access.role)
                          }
                          value={draft.assigned_agent_id || ""}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              assigned_agent_id: e.target.value || null,
                            })
                          }
                        >
                          <option value="">{translate("Unassigned")}</option>
                          {accounts
                            .filter(
                              (a) =>
                                a.role === "agent" &&
                                a.office_id === draft.office_id &&
                                a.is_active &&
                                (access.role !== "supervisor" ||
                                  a.supervisor_id === access.id),
                            )
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.email}
                              </option>
                            ))}
                        </select>
                      </Field>
                      <Field label={translate("Current case number")}>
                        <input
                          readOnly
                          value={selected.case_number || "Unassigned"}
                        />
                      </Field>
                    </>
                  )}
                  <Field label={translate("Account status")}>
                    <select
                      disabled={!editable}
                      value={draft.is_active ? "active" : "inactive"}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          is_active: e.target.value === "active",
                        })
                      }
                    >
                      <option value="active">{translate("Active")}</option>
                      <option value="inactive">{translate("Inactive")}</option>
                    </select>
                  </Field>
                  {selected.role !== "client" && (
                    <>
                      <Field label={translate("Credential-change mode")}>
                        <select
                          disabled={!editable || !manager}
                          value={draft.password_reset_mode}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              password_reset_mode: e.target.value as ResetMode,
                            })
                          }
                        >
                          <option value="direct">{translate("Direct")}</option>
                          <option value="approval">{translate("Requires approval")}</option>
                          <option value="denied">{translate("Denied")}</option>
                        </select>
                      </Field>
                      <Field label={translate("Transaction management")}>
                        <select
                          disabled={!editable || !manager}
                          value={draft.can_manage_transactions ? "yes" : "no"}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              can_manage_transactions: e.target.value === "yes",
                            })
                          }
                        >
                          <option value="no">{translate("Denied")}</option>
                          <option value="yes">
                            {translate("Allowed within assignments ")}</option>
                        </select>
                      </Field>
                    </>
                  )}
                  {editable && (
                    <>
                      <Field label={translate("Audit reason")}>
                        <input
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          required
                          minLength={3}
                        />
                      </Field>
                      <button disabled={busy}>{translate("Save account")}</button>
                    </>
                  )}
                </form>
                {editable && selected.role === "client" && (
                  <button
                    disabled={busy || !selected.is_active}
                    onClick={() =>
                      void run(
                        () => openClientDashboard(selected.id),
                        "Client dashboard opened",
                      )
                    }
                  >
                    {translate("Open client dashboard ")}</button>
                )}
                {editable && access.password_reset_mode !== "denied" && (
                  <form
                    className="hfm-grid hfm-section"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = event.currentTarget;
                      const f = Object.fromEntries(new FormData(form));
                      void run(
                        async () => {
                          await rpc("hfm_request_credentials", {
                            p_target: selected.id,
                            p_kind: f.kind,
                            p_email: f.email || null,
                            p_reason: f.reason,
                          });
                          form.reset();
                        },
                        access.password_reset_mode === "direct"
                          ? "Credential change authorized; complete it below"
                          : "Credential request submitted for approval",
                      );
                    }}
                  >
                    <h3 className="hfm-wide">
                      <ShieldCheck size={18} /> {translate(" Credentials ·")}{" "}
                      {translate(access.password_reset_mode)}
                    </h3>
                    <Field label={translate("Change")}>
                      <select name="kind">
                        <option value="password">{translate("Password")}</option>
                        <option value="email">{translate("Email")}</option>
                      </select>
                    </Field>
                    <Field label={translate("New email (email changes only)")}>
                      <input name="email" type="email" />
                    </Field>
                    <Field label={translate("Reason")}>
                      <input name="reason" required minLength={3} />
                    </Field>
                    <button disabled={busy}>{translate("Request credential change")}</button>
                    <p>
                      {translate("No password is stored in an approval request. Enter it after authorization. ")}</p>
                  </form>
                )}
                {balance && (
                  <div className="hfm-section">
                    <h3>{translate("Wallet ledgers")}</h3>
                    <p>
                      {translate("Trading ledger: ")}{Number(balance.usdt_balance).toFixed(2)}{" "}
                      {translate("USD equivalent · USD cash:")}{" "}
                      {Number(balance.usd_balance).toFixed(2)} {translate(" · BTC:")}{" "}
                      {Number(balance.btc_balance)}
                    </p>
                  </div>
                )}
                {selected.role === "client" && (
                  <div className="hfm-section">
                    <h3>{translate("Transactions")}</h3>
                    <p>
                      {translate("Funding statuses can be corrected after approval. Each change records its balance effect. ")}</p>
                    <div className="hfm-transactions">
                      {transactions.map((tx) => (
                        <form
                          className="hfm-transaction"
                          key={tx.id}
                          onSubmit={(event) => {
                            event.preventDefault();
                            const f = Object.fromEntries(
                              new FormData(event.currentTarget),
                            );
                            void run(async () => {
                              await rpc("hfm_set_transaction_status", {
                                p_transaction: tx.id,
                                p_status: f.status,
                                p_reason: f.reason,
                              });
                            }, "Transaction status updated");
                          }}
                        >
                          <strong>
                            {translate(tx.type.replace(/_/g, " "))} · {tx.amount}{" "}
                            {translate(tx.currency)}
                          </strong>
                          <small>
                            {new Date(tx.created_at).toLocaleString(getLocale())}
                          </small>
                          <select
                            aria-label={translate("Status for transaction {{v1}}", { v1: tx.id })}
                            name="status"
                            defaultValue={tx.workflow_status}
                            key={`${tx.id}-${tx.workflow_status}`}
                            disabled={
                              !editable ||
                              !access.can_manage_transactions ||
                              !isFunding(tx) ||
                              !!tx.ledger_reconciliation_required
                            }
                          >
                            {[
                              "pending",
                              "processing",
                              "approved",
                              "rejected",
                            ].map((s) => (
                              <option key={s} value={s}>
                                {translate(s[0].toUpperCase() + s.slice(1))}
                              </option>
                            ))}
                          </select>
                          {editable &&
                            access.can_manage_transactions &&
                            isFunding(tx) &&
                            !tx.ledger_reconciliation_required && (
                              <>
                                <input
                                  aria-label={translate("Transaction change reason")}
                                  name="reason"
                                  required
                                  minLength={3}
                                  placeholder={translate("Reason for change")}
                                />
                                <button disabled={busy}>{translate("Update status")}</button>
                              </>
                            )}
                        </form>
                      ))}
                      {!transactions.length && <p>{translate("No transactions.")}</p>}
                    </div>
                    {access.role === "superior_admin" &&
                      transactions
                        .filter(
                          (tx) =>
                            isFunding(tx) && tx.ledger_reconciliation_required,
                        )
                        .map((tx) => (
                          <details key={tx.id} className="hfm-section">
                            <summary>
                              {translate("Reconcile historical ledger: ")}{tx.id}
                            </summary>
                            <p>
                              {translate("Use the original settlement evidence. Recording a snapshot keeps the current balance unchanged. ")}</p>
                            <form
                              className="hfm-grid"
                              onSubmit={(event) => {
                                event.preventDefault();
                                const f = Object.fromEntries(
                                  new FormData(event.currentTarget),
                                );
                                void run(async () => {
                                  await rpc("hfm_reconcile_ledger", {
                                    p_transaction: tx.id,
                                    p_asset: f.asset,
                                    p_units: Number(f.units),
                                    p_reason: f.reason,
                                    p_applied: f.applied === "yes",
                                  });
                                }, "Original ledger snapshot recorded");
                              }}
                            >
                              <Field label={translate("Original ledger")}>
                                <select name="asset">
                                  <option value="USDT">
                                    {translate("Trading USD equivalent ")}</option>
                                  <option value="USD">{translate("USD cash")}</option>
                                  <option value="BTC">{translate("BTC")}</option>
                                </select>
                              </Field>
                              <Field label={translate("Original ledger units")}>
                                <input
                                  name="units"
                                  type="number"
                                  min="0.00000001"
                                  step="any"
                                  required
                                />
                              </Field>
                              <Field label={translate("Supporting evidence and reason")}>
                                <input name="reason" required minLength={10} />
                              </Field>
                              <Field label={translate("Does the current wallet include this effect?")}>
                                <select name="applied" required defaultValue="">
                                  <option value="">
                                    {translate("Confirm from settlement evidence ")}</option>
                                  <option value="yes">
                                    {translate("Yes, the credit or debit is reflected ")}</option>
                                  <option value="no">
                                    {translate("No, it is not currently reflected ")}</option>
                                </select>
                              </Field>
                              <button disabled={busy}>
                                {translate("Record original snapshot ")}</button>
                            </form>
                          </details>
                        ))}
                  </div>
                )}
              </>
            ) : (
              <p>
                {translate("Select an account to view its records and permitted actions. ")}</p>
            )}
          </section>
        </div>
        <section className="hfm-panel hfm-section">
          <h2>{translate("Credential requests")}</h2>
          {requests.map((r) => (
            <div className="hfm-review-row" key={r.id}>
              <div>
                <strong>
                  {accounts.find((a) => a.id === r.target_id)?.email ||
                    r.target_id}
                </strong>
                <p>
                  {translate(r.kind)} · {translate(r.status)}
                  {translate(r.new_email ? ` · ${r.new_email}` : "")}
                </p>
                <small>{translate(r.reason)}</small>
              </div>
              {r.status === "pending" &&
                r.requester_id !== access.id &&
                manager && (
                  <>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await rpc("hfm_review_credentials", {
                            p_request: r.id,
                            p_approve: true,
                            p_reason: "Verified account and approved request",
                          });
                        }, "Request approved")
                      }
                    >
                      {translate("Approve ")}</button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await rpc("hfm_review_credentials", {
                            p_request: r.id,
                            p_approve: false,
                            p_reason: "Credential request declined",
                          });
                        }, "Request rejected")
                      }
                    >
                      {translate("Reject ")}</button>
                  </>
                )}
              {r.status === "approved" &&
                r.requester_id === access.id &&
                new Date(r.expires_at) > new Date() && (
                  <form
                    className="hfm-inline"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void run(async () => {
                        await edge({
                          action: "execute_credentials",
                          request_id: r.id,
                          password: passwords[r.id],
                        });
                        setPasswords((p) => ({ ...p, [r.id]: "" }));
                      }, "Credentials changed; previous sessions revoked");
                    }}
                  >
                    {r.kind === "password" && (
                      <input
                        aria-label={translate("New password")}
                        type="password"
                        autoComplete="new-password"
                        minLength={12}
                        maxLength={128}
                        required
                        value={passwords[r.id] || ""}
                        onChange={(e) =>
                          setPasswords({ ...passwords, [r.id]: e.target.value })
                        }
                      />
                    )}
                    <button disabled={busy}>{translate("Apply ")}{translate(r.kind)} {translate(" change")}</button>
                  </form>
                )}
            </div>
          ))}
          {!requests.length && <p>{translate("No credential requests in your scope.")}</p>}
        </section>
      </main>
    </div>
  );
}

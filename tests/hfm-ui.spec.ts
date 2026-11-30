import { test, expect, type Page } from "@playwright/test";
import { readFileSync, existsSync } from "node:fs";

// Every remote request is intercepted; these tests never use a real account or
// mutate the connected Supabase project. Database enforcement has separate tests.
const env = [".env", ".env.local"]
  .filter(existsSync)
  .map((p) => readFileSync(p, "utf8"))
  .join("\n");
const url = [...env.matchAll(/^VITE_SUPABASE_URL\s*=\s*["']?([^\s"']+)/gm)].at(
  -1,
)?.[1];
if (!url) throw new Error("VITE_SUPABASE_URL is required to start the app");
const host = new URL(url).origin;
const id = (n: number) =>
  `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const office = "20000000-0000-0000-0000-000000000001";
const base = {
  office_id: office,
  supervisor_id: null,
  assigned_agent_id: null,
  agent_case_code: null,
  case_number: null,
  is_active: true,
  password_reset_mode: "approval",
  can_manage_transactions: false,
};
const accounts = [
  {
    ...base,
    id: id(1),
    role: "superior_admin",
    office_id: null,
    email: "superior@example.test",
    password_reset_mode: "direct",
    can_manage_transactions: true,
  },
  {
    ...base,
    id: id(2),
    role: "office_admin",
    email: "office@example.test",
    password_reset_mode: "direct",
    can_manage_transactions: true,
  },
  { ...base, id: id(3), role: "supervisor", email: "supervisor@example.test" },
  {
    ...base,
    id: id(4),
    role: "agent",
    email: "agent@example.test",
    supervisor_id: id(3),
    agent_case_code: "Case-AbC",
  },
  {
    ...base,
    id: id(5),
    role: "client",
    email: "client@example.test",
    assigned_agent_id: id(4),
    case_number: "Case-AbC",
  },
];

async function mock(page: Page, role: string) {
  await page.routeWebSocket("**/*", (socket) => socket.close());
  const actor = accounts.find((a) => a.role === role)!;
  const user = {
    id: actor.id,
    email: actor.email,
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: {},
    aud: "authenticated",
    created_at: new Date().toISOString(),
  };
  const accessToken = `e30.${Buffer.from(JSON.stringify({ sub: user.id, session_id: user.id, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.fake`;
  await page.addInitScript(
    ({ key, session }) => {
      localStorage.setItem(key, JSON.stringify(session));
      localStorage.setItem("atlas:appearance", "light");
      sessionStorage.setItem("marketLoadingShown", "true");
    },
    {
      key: `sb-${new URL(host).hostname.split(".")[0]}-auth-token`,
      session: {
        access_token: accessToken,
        refresh_token: "fake-refresh",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        expires_in: 3600,
        token_type: "bearer",
        user,
      },
    },
  );
  let caseNumber = "Case-AbC";
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (!request.url().startsWith(host)) {
      if (request.url().startsWith("http://127.0.0.1:5180"))
        return route.continue();
      return route.fulfill({ json: [] });
    }
    const path = new URL(request.url()).pathname;
    let data: unknown = [];
    if (path.endsWith("/hfm_context"))
      data = {
        ...actor,
        case_number: role === "client" ? caseNumber : actor.case_number,
      };
    else if (path.endsWith("/hfm_workspace"))
      data = {
        accounts:
          role === "supervisor"
            ? accounts.slice(2)
            : role === "agent"
              ? accounts.slice(3)
              : accounts.slice(role === "superior_admin" ? 0 : 1),
        offices: [
          {
            id: office,
            name: "Berlin",
            company_id: "company",
            status: "active",
          },
        ],
        companies: [{ id: "company", name: "HFM" }],
      };
    else if (path.endsWith("/hfm_client_records"))
      data = {
        balance: { usdt_balance: 100, usd_balance: 20, btc_balance: 0 },
        transactions: [
          {
            id: id(40),
            type: "deposit",
            amount: 20,
            currency: "USD",
            workflow_status: "approved",
            created_at: new Date().toISOString(),
          },
        ],
      };
    else if (path.endsWith("/crm_my_role")) data = role;
    else if (path.endsWith("/get_my_client_onboarding"))
      data = {
        profile: { client_id: "CL-TEST" },
        trade_account: { base_currency: "EUR" },
      };
    else if (path.endsWith("/users"))
      data = {
        kyc_status: "verified",
        referral_code: "REF",
        referral_count: 0,
        is_admin: role === "superior_admin",
      };
    else if (path.endsWith("/balances"))
      data = { usdt_balance: 100, usd_balance: 20, btc_balance: 0 };
    else if (path.endsWith("/robot_states"))
      data = [{ id: actor.id, is_active: false, allocated_balance: 0 }];
    else if (path.endsWith("/auth/v1/user")) data = user;
    else if (path.endsWith("/hfm_set_transaction_status")) data = {};
    await route.fulfill({ json: data });
  });
  return {
    setCase: (value: string) => {
      caseNumber = value;
    },
  };
}

test("Office Admin sees only office controls and the four funding statuses", async ({
  page,
}) => {
  await mock(page, "office_admin");
  await page.goto("/crm");
  await expect(
    page.getByRole("heading", { name: "Account management" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /client@example.test/ }).click();
  await expect(
    page.getByRole("combobox", { name: "Office", exact: true }).last(),
  ).toBeDisabled();
  await expect(
    page.getByRole("combobox", { name: "Role", exact: true }),
  ).toHaveValue("client");
  await expect(
    page.getByRole("combobox", { name: /Status for transaction/ }),
  ).toBeEnabled();
  await expect(
    page
      .getByRole("combobox", { name: /Status for transaction/ })
      .locator("option"),
  ).toHaveText(["Pending", "Processing", "Approved", "Rejected"]);
  await expect(
    page.getByText("Offices and migration review", { exact: false }),
  ).toHaveCount(0);
  await page.screenshot({
    path: "test-results/hfm-office-admin.png",
    fullPage: true,
  });
});
test("Supervisor cannot appoint roles, transfer offices or reassign agents to supervisors", async ({
  page,
}) => {
  await mock(page, "supervisor");
  await page.goto("/crm");
  await page.getByRole("button", { name: /agent@example.test/ }).click();
  await expect(
    page.getByRole("combobox", { name: "Role", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("combobox", { name: "Supervisor", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("combobox", { name: "Office", exact: true }).last(),
  ).toBeDisabled();
  await expect(
    page.getByLabel("Case code (capitalization is preserved)"),
  ).toHaveValue("Case-AbC");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { name: "Account management" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/hfm-supervisor-mobile.png",
    fullPage: true,
  });
});
test("Clients cannot open a CRM route", async ({ page }) => {
  await mock(page, "client");
  await page.goto("/crm");
  await expect(page.getByRole("alert")).toContainText(
    "Staff access is required",
  );
  await expect(
    page.getByRole("button", { name: "Create account", exact: true }),
  ).toHaveCount(0);
});
test("an open client dashboard refreshes the exact case number without replacing its Auth session", async ({
  page,
}) => {
  const backend = await mock(page, "client");
  await page.goto("/dashboard");
  await expect(page.getByText("Case: Case-AbC", { exact: true })).toBeVisible();
  backend.setCase("New-AbC");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Case: New-AbC", { exact: true })).toBeVisible();
  expect(page.url()).toContain("/dashboard");
});

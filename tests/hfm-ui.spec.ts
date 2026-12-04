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
      localStorage.setItem("i18nextLng", "en");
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

const languageExpectations = [
  { code: 'de', welcome: 'Willkommen,', statistics: 'Statistik', account: 'Konto auswählen', profile: 'Profil' },
  { code: 'fr', welcome: 'Bienvenue,', statistics: 'Statistiques', account: 'Sélectionner un compte', profile: 'Profil' },
  { code: 'es', welcome: 'Bienvenido,', statistics: 'Estadísticas', account: 'Seleccionar cuenta', profile: 'Perfil' },
  { code: 'it', welcome: 'Benvenuto,', statistics: 'Statistiche', account: 'Seleziona conto', profile: 'Profilo' },
  { code: 'en', welcome: 'Welcome,', statistics: 'Statistics', account: 'Select account', profile: 'Profile' },
];

test('Twelve Data stays paused across market navigation, timers, focus and manual refresh', async ({ page }) => {
  await mock(page, 'client');
  const providerRequests: string[] = [];
  page.on('request', request => {
    if (/twelvedata\.com|\/functions\/v1\/(?:cfd-market-data|twelve-crypto-market-data)/i.test(request.url())) {
      providerRequests.push(request.url());
    }
  });
  await page.clock.install();
  await page.goto('/dashboard');
  await expect(page.locator('.dashboard-welcome h1')).toBeVisible();
  for (const market of ['CFD', 'Futures', 'Swap']) {
    await page.locator(`.workspace-nav-item[aria-label="${market}"]`).click();
    await expect(page.getByText('Market data paused', { exact: false }).first()).toBeVisible();
    await page.clock.fastForward('05:00');
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('online'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const retry = page.getByRole('button', { name: /Retry quote|Refresh/, exact: false }).first();
    if (await retry.isVisible()) await retry.click();
  }
  expect(providerRequests).toEqual([]);
});

async function selectLanguage(page: Page, language: string) {
  await page.locator('.workspace-language [role="combobox"]').first().click();
  await page.getByRole('option', { name: language.toUpperCase(), exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', language);
}

for (const failure of ['network', 'missing', 'server', 'credentials'] as const) {
  test(`staff sign-in handles ${failure} failures without creating a session`, async ({ page }) => {
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(() => {
      localStorage.setItem('i18nextLng', 'en');
      sessionStorage.setItem('marketLoadingShown', 'true');
    });
    let authRequests = 0;
    await page.route('**/*', route => {
      const request = route.request();
      if (request.url().startsWith('http://127.0.0.1:5180')) return route.continue();
      if (request.url() === `${host}/functions/v1/hfm-auth`) {
        authRequests++;
        expect(request.postDataJSON()).toMatchObject({ action: 'sign_in', login_kind: 'staff' });
        if (failure === 'network') return route.abort('failed');
        const status = failure === 'missing' ? 404 : failure === 'server' ? 503 : 401;
        return route.fulfill({ status, json: failure === 'credentials'
          ? { error: 'Invalid sign-in credentials' }
          : { code: 'NOT_FOUND', message: 'Requested function was not found' } });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto('/signin');
    await page.locator('form select').selectOption('staff');
    await page.locator('input[type="email"]').fill('staff@example.test');
    await page.locator('input[type="password"]').fill('InvalidPassword');
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByText(failure === 'credentials'
      ? 'Invalid sign-in credentials'
      : 'The authentication service is unavailable. Please try again later or contact support.', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/signin$/);
    await expect(page.locator('form button[type="submit"]')).toBeEnabled();
    expect(authRequests).toBe(1);
    const storedSession = await page.evaluate(key => localStorage.getItem(key), `sb-${new URL(host).hostname.split('.')[0]}-auth-token`);
    expect(storedSession).toBeNull();
  });
}

test('all five languages update the dashboard, navigation, filters and open menus', async ({ page }) => {
  await mock(page, 'client');
  await page.goto('/dashboard');
  const start = page.locator('input[type="date"]').first();
  await start.fill('2026-10-15');
  for (const language of languageExpectations) {
    await selectLanguage(page, language.code);
    await expect(page.locator('.dashboard-welcome h1')).toContainText(language.welcome);
    await expect(page.locator('.dashboard-statistics h2, .dashboard-statistics h3').first()).toHaveText(language.statistics);
    await expect(page.locator('.dashboard-filters label').first()).toContainText(language.account);
    await expect(page.locator('.workspace-nav-item').nth(9)).toHaveAttribute('aria-label', language.profile);
    const locale = { en: 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT' }[language.code]!;
    await expect(page.locator('.dashboard-stat-card.is-profit strong')).toHaveText(new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(0));
    await expect(start).toHaveValue('2026-10-15');
    await expect(page.locator('.dashboard-client-id').last()).toContainText('Case-AbC');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('i18nextLng'))).toBe(language.code);
  }
  await selectLanguage(page, 'de');
  await page.screenshot({ path: 'test-results/language-dashboard-de.png', fullPage: true });
  await page.locator('.workspace-nav-item').nth(4).click();
  await expect(page.locator('main h1')).toHaveText('Wallet');
  await expect(page.locator('main')).toContainText('Gesamter Portfolio-Wert');
  await page.screenshot({ path: 'test-results/language-wallet-de.png', fullPage: true });
});

test('CRM language changes preserve selection and form values', async ({ page }) => {
  await mock(page, 'office_admin');
  await page.goto('/crm');
  await page.getByRole('button', { name: /client@example.test/ }).click();
  const email = page.locator('input[type="email"]').first();
  const draft = await email.inputValue();
  await selectLanguage(page, 'de');
  await expect(page.locator('h1')).toHaveText('Kontoverwaltung');
  await expect(email).toHaveValue(draft);
  await expect(page.getByRole('combobox', { name: /Status.*Transaktion/ }).locator('option')).toHaveText(['Ausstehend', 'Wird bearbeitet', 'Genehmigt', 'Abgelehnt']);
  await expect(page.getByText('client@example.test', { exact: true }).first()).toBeVisible();
});

test('public pages and authentication keep the selected language across reloads', async ({ page }) => {
  test.setTimeout(60_000);
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:5180') ? route.continue() : route.fulfill({ json: [] }));
  await page.addInitScript(() => { sessionStorage.setItem('marketLoadingShown', 'true'); });
  await page.goto('/');
  await selectLanguage(page, 'fr');
  await expect(page.locator('header')).toContainText('Produits');
  await expect(page.locator('main h1')).not.toContainText('Trade');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('header')).toContainText('Produits');
  await page.goto('/products/spot');
  await expect(page.locator('main h1')).toHaveText('Accès direct aux actifs numériques.');
  await page.goto('/signin');
  await expect(page.locator('h1')).toHaveText('Bon retour');
  const email = page.locator('input[type="email"]');
  await email.fill('language-test@example.test');
  await page.locator('.workspace-language [role="combobox"]').click();
  await page.getByRole('option', { name: 'Deutsch', exact: true }).click();
  await expect(page.locator('h1')).toHaveText('Willkommen zurück');
  await expect(email).toHaveValue('language-test@example.test');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await page.route(`${host}/functions/v1/hfm-auth`, route => route.fulfill({ status: 401, json: { error: 'Invalid sign-in credentials' } }));
  await page.locator('input[type="password"]').fill('InvalidPassword');
  await page.getByLabel('Fallnummer', { exact: false }).fill('Case-AbC');
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByText('Ungültige Anmeldedaten', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem('i18nextLng', 'es');
    window.dispatchEvent(new StorageEvent('storage', { key: 'i18nextLng', newValue: 'es', storageArea: localStorage }));
  });
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(email).toHaveValue('language-test@example.test');
  await page.evaluate(() => localStorage.setItem('i18nextLng', 'fr-FR'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('h1')).toHaveText('Bon retour');
});

async function untranslatedInterface(page: Page) {
  const german = JSON.parse(readFileSync('src/locales/de/interface.json', 'utf8'));
  return page.evaluate((catalog: Record<string, string>) => {
    const misses = new Set<string>();
    const inspect = (text: string) => {
      const key = text.trim();
      if (catalog[key] && catalog[key] !== key && /[a-zA-Z]{2}/.test(key)) misses.add(key);
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest('style,script,pre,code,[translate="no"]')) continue;
      inspect(node.textContent || '');
    }
    for (const element of document.querySelectorAll('[aria-label],[placeholder],[alt],[title]')) {
      if (element.closest('pre,code,[translate="no"]')) continue;
      for (const name of ['aria-label','placeholder','alt','title']) inspect(element.getAttribute(name) || '');
    }
    return [...misses];
  }, german);
}

test('public routes contain no untranslated registered interface copy', async ({ page }) => {
  test.setTimeout(120_000);
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:5180') ? route.continue() : route.fulfill({ json: [] }));
  await page.addInitScript(() => {
    localStorage.setItem('i18nextLng','de');
    sessionStorage.setItem('marketLoadingShown','true');
  });
  const misses: Record<string,string[]> = {};
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  for (const path of ['/', '/products', '/products/spot', '/products/futures', '/products/cfds', '/products/staking', '/platform', '/markets', '/fees', '/learn', '/learn/trading-basics', '/learn/risk-management', '/learn/order-types', '/security', '/company', '/support', '/legal/privacy', '/legal/terms', '/legal/risk-disclosure', '/signin', '/forgot-password']) {
    await page.evaluate(async path => {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, path);
    await expect(page.locator('html')).toHaveAttribute('lang','de');
    await expect(page.locator('h1').first()).toBeVisible();
    const remaining = await untranslatedInterface(page);
    if (remaining.length) misses[path] = remaining;
  }
  expect(misses).toEqual({});
});

test('workspace sections contain no untranslated registered interface copy', async ({ page }) => {
  test.setTimeout(90_000);
  await mock(page, 'client');
  await page.goto('/dashboard');
  await selectLanguage(page, 'de');
  const misses: Record<string,string[]> = {};
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    await page.locator('.workspace-nav-item').nth(index).click();
    await expect(page.locator('.workspace-page-title')).toBeVisible();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const remaining = await untranslatedInterface(page);
    if (remaining.length) misses[String(index)] = remaining;
  }
  expect(misses).toEqual({});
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

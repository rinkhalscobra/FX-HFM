# HFM account hierarchy and deployment

The canonical hierarchy is **Superior Admin → Office Admin → Supervisor → Agent → Client**. The database evaluates current roles and relationships for every request. Browser controls are a presentation of those rules, not an authorization source.

| Role | Account scope | Assignment authority |
| --- | --- | --- |
| Superior Admin | All offices and accounts | Appoints Office Admins, changes roles and permissions, transfers accounts, assigns supervisors/agents/clients |
| Office Admin | Their office's supervisors, agents and clients | Assigns agents to supervisors and clients to agents in that office; cannot appoint another Office Admin or transfer offices |
| Supervisor | Directly assigned agents and those agents' clients | Assigns clients within their assigned agent group; cannot assign agents to supervisors |
| Agent | Directly assigned clients | Manages those clients; cannot transfer their ownership |
| Client | Their own account and records | None |

There is at most one Office Admin per office, enforced by a unique index. Vacant offices are displayed as requiring appointment. Staff cannot use the management workflow on their own account or elevate themselves. Superior Admins can manage other Superior Admins; self-service credentials remain available separately.

## Source of truth and preserved data

Five additive migrations, `20261124100000` through `20261124140000`, add canonical fields to `public.users`, session attestations, credential requests, audit records, transaction workflow state, and reconciliation tools. They preserve user UUIDs, Auth identities, wallet balances, existing financial records, and legacy assignment tables.

The follow-up migration `20261130120000_rebind_legacy_policy_functions.sql` reconnects existing RLS policy calls to the public session-checked RPC wrappers. PostgreSQL preserves function OIDs across renames, so policies otherwise keep calling the revoked private `hfm_legacy_<oid>` implementations and table reads fail with `42501`. The repair preserves policy commands, roles, permissive/restrictive settings and expressions, while keeping private execution revoked. If the five original migrations are already applied, run only this follow-up migration; it can also be reapplied safely.

Legacy role mapping:

| Existing account | Canonical role |
| --- | --- |
| Platform administrator (`is_admin`, no company) | Superior Admin |
| Company administrator; workflow manager | Office Admin candidate |
| Desk manager; retention manager | Supervisor |
| Agent; retention | Agent |
| Client | Client |

Only one Office Admin candidate is retained per office, preferring an existing administrator and then UUID order. Other candidates become Supervisors and receive a migration-review issue. A missing office is inferred only when its company has exactly one office. Existing assignments are imported only when the parent role and office agree; conflicting assignments remain in the legacy tables and are reported for review. Nothing is silently moved across offices or deleted.

Legacy hierarchy mutation RPCs lose browser execution privileges. Existing exposed security-definer RPCs receive a session gate, retaining signatures, defaults, overloads and original function dependencies. Restrictive RLS policies prevent older permissive policies from widening account access. These restrictions include user-owned records, linked leads, support messages, private KYC files, and historical assignment records. Direct REST writes to balances and transactions are revoked; financial operations use checked RPCs.

The old company/IP role model no longer grants account authority. The new workspace serves `/crm` and the existing `/admin` account routes. The old user-management Edge endpoint delegates to the new handler. Legacy lead imports/exports require a verified Superior Admin; phone-country lead routing no longer creates Auth accounts automatically or moves existing accounts. Imported leads are retained for explicit registration/assignment.

## Deployment

The frontend, database migrations, and hosted Edge Functions must be released together. Verify the target project's deployment state using the checklist below.

1. Back up the database, including the Auth schema. Rehearse on a staging copy containing the current migration history. Check staff mapping, office vacancies, and historical settlement evidence before a production release.
2. Identify an existing platform administrator. If none has `is_admin=true` with `company_id IS NULL`, the first migration deliberately aborts rather than choosing a global administrator. In the same migration connection, set `hfm.bootstrap_superior_id` to an explicitly selected **existing administrator UUID**, then run the migration. For example, run `SET hfm.bootstrap_superior_id = '<selected-admin-uuid>';` before the migration SQL. This setting is connection-local; a separate SQL Editor connection does not configure a CLI migration connection.
3. Use a maintenance window: apply all five migrations in order, followed by `20261130120000_rebind_legacy_policy_functions.sql`, deploy the functions below, and release the frontend together. Old frontend code must not continue creating registrations or changing roles during the transition. Use the project's normal migration runner (`supabase db push` after checking its dry run) or the equivalent SQL deployment process.
4. Deploy `hfm-auth`, `hfm-accounts`, `admin-user-management`, `crm-client-access`, `admin-kyc-document`, `admin-leads`, and `affiliate-leads`. The latter two bundle the changed shared lead-registration helper. Apply the checked-in `supabase/config.toml` function settings. Keep the service-role key server-side; the handlers require `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.
5. Sign in as the Superior Admin using **Staff** sign-in. Review the migration issues in Account management, appoint vacant Office Admins, and repair any unassigned accounts. Reviewed issues remain retained with resolution timestamps and audit reasons.
6. Validate actual hosted Auth sign-in, email confirmation/recovery, staff provisioning, password/email changes, dashboard handoffs, and Realtime delivery on staging. Test two simultaneous connections changing the same funding transaction. Embedded database tests serialize statements and do not replace that hosted concurrency check.

Reverting the frontend alone is not a database rollback. Keep a restorable deployment snapshot and reconcile any activity written after release before considering a rollback. Do not remove the canonical columns or recreate Auth users to undo an assignment change.

### Sign-in reports an unavailable Edge Function

The frontend requires the hosted `hfm-auth` function for both sign-in and registration. A missing function returns HTTP 404 with `NOT_FOUND`; its failed browser CORS preflight can surface as `Failed to send a request to the Edge Function`. Changing passwords or bypassing the function with direct Auth sign-in does not repair this deployment issue and would skip the client case-number/session checks.

After verifying that the hierarchy migrations above are applied, sign in to the Supabase CLI with an account that has Edge Function deployment access to the target project, then deploy the two new endpoints from this repository:

```powershell
npx supabase login
npx supabase functions deploy hfm-auth hfm-accounts --remote=fvejfplhmjcmgkhblryt --use-api --no-verify-jwt
```

The handlers enforce authentication internally; public OPTIONS and password exchange require gateway JWT verification to be disabled, as recorded in `supabase/config.toml`. A CLI HTTP 403 means the current account or token lacks project access or the required permissions. A deployment token needs `edge_functions_write`; listing functions also needs `edge_functions_read`.

Verify that OPTIONS requests to both `/functions/v1/hfm-auth` and `/functions/v1/hfm-accounts` return 200 with the CORS headers from the handlers. An invalid action sent to `hfm-auth` should return its JSON 400 response, rather than a gateway 404. Then verify Staff sign-in and Client sign-in with an exact case number using existing accounts. No service-role key belongs in frontend environment variables.

## Case numbers and sign-in

Staff sign in with email/password. Clients sign in with email/password/**case number**. Case numbers belong to agents, are unique, preserve capitalization, and are matched exactly after trimming surrounding whitespace. An active agent in an active office is required for registration and new client sign-in.

Registration links can use `/register?case=<URL-encoded-agent-code>`. Legacy company codes no longer select an owner. Anonymous registration metadata cannot appoint staff or select an arbitrary office. Staff provisioning uses an email-bound, expiring, single-use server-issued intent.

`hfm_update_account` changes an agent's code and updates all directly linked clients' `case_number` values in the same transaction. Auth IDs and passwords remain unchanged. The new code is used by the next sign-in immediately; old codes stop working. Existing authorized dashboards retain their Auth session and refresh the case number through Realtime on `users`, with focus/periodic refresh as a fallback.

The `hfm-auth` password exchange attests a client Auth session only after checking the live code and assignment. A raw Supabase password or email-link session without attestation cannot access protected account data or legacy RPCs. Existing client sessions are grandfathered once by migration to preserve open dashboards. Recovery changes a password and then returns the user to normal case-number sign-in.

Staff dashboard access uses a one-time, short-lived handoff. It verifies the selected Auth UUID and rechecks current assignments before attesting the client session. It never deletes, merges, or recreates identities. Handoff sessions lose data access if the originating staff member becomes inactive or loses that client assignment.

## Credential modes and approvals

`password_reset_mode` applies to **staff changing another account's credentials**, including both password and email changes:

| Mode | Behavior |
| --- | --- |
| `direct` | An in-scope request is authorized immediately |
| `approval` | Superior Admin or Office Admin with authority over both requester and target must approve |
| `denied` | Cannot request or execute credential changes |

Superior Admins and Office Admins default to `direct`; Supervisors and Agents default to `approval`. Only Superior/Office Admins can configure lower accounts' modes within their management scope. Self-service password recovery does not grant authority over other accounts.

Approval requests contain no password. The requester supplies a new password only when executing an approved request. A one-use lease checks live hierarchy, active status, mode, approver and expiry. The Auth update includes that lease in metadata; a database trigger rechecks it within the Auth transaction, so changed authorization rolls back the credential update. This follows the transactional credential/metadata update in the [Supabase Auth admin handler](https://github.com/supabase/auth/blob/master/internal/api/admin.go). Successful changes update the existing Auth UUID, synchronize email, revoke the target's sessions, and write a secret-free audit record.

If the provider succeeds but final audit/session cleanup fails, the request stays `executing` and the endpoint reports an administrator-reconciliation error. Do not blindly retry it. Verify the Auth audit and current identity first, finish the recorded lease using the service-only `hfm_finish_credentials` RPC with the verified outcome, and confirm the target's sessions were revoked. No plaintext password is retained for recovery.

## Transaction correction

Funding transactions use `workflow_status`: **Pending, Processing, Approved, Rejected**. Legacy `status` remains synchronized (`pending`, `completed`, `failed`) for existing integrations. Authorized staff need `can_manage_transactions` and current authority over the target client. Superior/Office Admins receive that permission by default and can configure it for lower staff within scope.

| Funding type | Pending / Processing | Approved | Rejected |
| --- | --- | --- | --- |
| Deposit | No credit | Credit original ledger units | No credit; reverse any applied credit |
| Withdrawal | Funds reserved | Reservation retained | Refund any applied reservation |

All four states can be revisited after approval. Changes lock the transaction and wallet rows, use the original ledger asset/units, and record audit reasons and exact balance deltas. Repeated approval cannot credit twice. Reversals/reapplications fail atomically when funds are unavailable or committed as position/order margin. Financial amounts, ownership and settlement snapshots are immutable through status editing; accounting records cannot be deleted.

Historical records with missing settlement markers, missing original conversion units, or inconsistent state are flagged for reconciliation. Migration does not change their balances or guess historical FX. A Superior Admin supplies the original asset/units, evidence, and whether that effect is currently reflected in the wallet. Recording this snapshot leaves the current wallet balance unchanged; subsequent status transitions apply the correct delta.

Trade, staking and robot settlements remain controlled by their originating workflows and cannot be independently reversed through a funding status edit. Sandbox receipts belong to the separate demo ledger and never credit or reverse the live wallet. This restriction prevents a status edit from changing cash while leaving a live position, stake, or demo payment inconsistent.

## Verification

The public site, account workspace, authentication forms and CRM share the same English, German, French, Spanish and Italian selector. Language preference is stored under `i18nextLng`; regional language codes resolve to their supported base language. Switching languages preserves forms and account selection. Interface copy is translated at render time, while IDs, case numbers, user content, financial values and API enum values retain their original meaning.

The bundled catalogs live in `src/locales/<language>/translation.json` (existing named keys) and `interface.json` (English source phrases). Use `translate()` from `src/lib/localization.ts` for interface text and `useLocale()` in components that render it. Dates and numbers use the selected locale independently of the account currency. Run `npm run test:localization` to check catalog coverage and interpolation; the browser suite also verifies language switching, persistence and translated routes.

```sh
npm run test:permissions
deno test --no-lock --node-modules-dir=none tests/hfm-edge.test.ts
npm run test:permissions:ui
npm run build
```

Without a local Deno installation, use `npm exec --yes --package deno -- deno test --no-lock --node-modules-dir=none tests/hfm-edge.test.ts`. On non-Windows CI, install Playwright Chromium (`npx playwright install chromium`); Windows UI tests use the installed Edge browser.

Database tests run the actual five migration files and the policy repair in embedded PostgreSQL against a legacy fixture with deliberately permissive policies, overlapping managers, cross-office assignments, existing sessions, historical funding, overloaded RPCs and missing settlement evidence. They reproduce the legacy policy `42501` failure before applying the repair and verify scoped reads and revoked private execution afterward. They cover authorization failures as well as successful registration, provisioning, approvals and financial corrections. Edge tests exercise handlers with isolated Auth/service mocks. Browser tests intercept all remote HTTP/WebSocket requests and use fake accounts; they never mutate a connected Supabase project.

The production build passes. The whole-project TypeScript check still reports existing unrelated errors elsewhere in the application; checks of the changed hierarchy/authentication files and the changed Edge entry points are clean. Hosted migration application, Auth delivery and true multi-connection concurrency remain deployment validation steps.

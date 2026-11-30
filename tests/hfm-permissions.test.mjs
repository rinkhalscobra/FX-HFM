import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const office = (n) => `20000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
let db;
async function actor(n, session = id(n)) {
  await db.exec(
    `RESET ROLE; SELECT set_config('request.jwt.claim.sub','${id(n)}',false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claims','{"session_id":"${session}"}',false); SET ROLE authenticated;`,
  );
}
async function root() {
  await db.exec(
    `RESET ROLE; SELECT set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','service_role',false),set_config('request.jwt.claims','{}',false)`,
  );
}
async function scalar(sql, values) {
  return (await db.query(sql, values)).rows[0]?.value;
}
async function denied(sql, values) {
  await assert.rejects(() => db.query(sql, values));
}

test("HFM database hierarchy and workflows", async (t) => {
  db = new PGlite();
  await db.exec(
    readFileSync(new URL("./hfm-fixture.sql", import.meta.url), "utf8"),
  );
  for (const file of readdirSync("supabase/migrations")
    .filter((x) => x.startsWith("20261124"))
    .sort()) {
    try {
      await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8"));
    } catch (e) {
      await db.close();
      throw new Error(
        `${file}: ${e.message} at ${e.position || e.internalPosition || "?"} ${e.where || ""}`,
      );
    }
  }
  await t.test("legacy policy dependencies reproduce 42501 after RPC retirement", async () => {
    await actor(6);
    for (const table of ["users", "balances", "transactions"]) {
      await assert.rejects(() => db.query(`SELECT * FROM ${table}`), (error) => {
        assert.equal(error.code, "42501");
        assert.match(error.message, /permission denied for function hfm_legacy_\d+/);
        return true;
      });
    }
    await root();
  });
  const policyRepair = readFileSync(
    "supabase/migrations/20261130120000_rebind_legacy_policy_functions.sql", "utf8",
  );
  await db.exec(policyRepair);
  await t.test("policy repair restores scoped reads and keeps private implementations revoked", async () => {
    await actor(11);
    assert.equal(await scalar("SELECT count(*)::int value FROM users"), 1);
    assert.equal(await scalar("SELECT count(*)::int value FROM balances"), 1);
    assert.equal(await scalar("SELECT count(*)::int value FROM transactions"), 4);
    await actor(6);
    assert.equal(await scalar("SELECT count(*)::int value FROM transactions"), 0);
    await actor(1);
    assert.equal(await scalar("SELECT count(*)::int value FROM transactions"), 4);
    await root();
    assert.equal(await scalar(`SELECT count(*)::int value FROM pg_depend dep
      JOIN pg_proc fn ON fn.oid=dep.refobjid
      JOIN pg_namespace ns ON ns.oid=fn.pronamespace
      WHERE dep.classid='pg_policy'::regclass AND dep.refclassid='pg_proc'::regclass
        AND ns.nspname='crm_private' AND fn.proname ~ '^hfm_legacy_[0-9]+$'`), 0);
    assert.equal(await scalar(`SELECT count(*)::int value FROM pg_proc fn
      JOIN pg_namespace ns ON ns.oid=fn.pronamespace
      WHERE ns.nspname='crm_private' AND fn.proname ~ '^hfm_legacy_[0-9]+$'
        AND (has_function_privilege('authenticated',fn.oid,'EXECUTE')
          OR has_function_privilege('anon',fn.oid,'EXECUTE'))`), 0);
    const policy = (await db.query(`SELECT polcmd,polpermissive,
      pg_get_expr(polqual,polrelid) AS using_expression,
      pg_get_expr(polwithcheck,polrelid) AS check_expression
      FROM pg_policy WHERE polname='Admins can manage all transactions'`)).rows[0];
    assert.equal(policy.polcmd, "*");
    assert.equal(policy.polpermissive, true);
    assert.match(policy.using_expression, /check_admin_role\(/);
    assert.match(policy.check_expression, /check_admin_role\(/);
    // Reapplying the repair must leave all policies and permissions intact.
    await db.exec(policyRepair);
  });
  await t.test(
    "migration preserves identities, balances and quarantines conflicting legacy links",
    async () => {
      assert.equal(
        await scalar("SELECT count(*)::int value FROM auth.users"),
        12,
      );
      assert.equal(
        await scalar("SELECT sum(usd_balance)::int value FROM balances"),
        1200,
      );
      assert.equal(
        await scalar(`SELECT crm_role value FROM users WHERE id='${id(1)}'`),
        "superior_admin",
      );
      assert.equal(
        await scalar(`SELECT crm_role value FROM users WHERE id='${id(2)}'`),
        "office_admin",
      );
      assert.equal(
        await scalar(`SELECT crm_role value FROM users WHERE id='${id(8)}'`),
        "supervisor",
      );
      assert.equal(
        await scalar(
          `SELECT assigned_agent_id value FROM users WHERE id='${id(10)}'`,
        ),
        null,
      );
      assert.equal(
        await scalar(
          `SELECT count(*)::int value FROM crm_client_agent_assignments`,
        ),
        3,
      );
    },
  );
  await t.test(
    "restrictive RLS overrides permissive legacy policies",
    async () => {
      await actor(4);
      assert.deepEqual(
        (await db.query("SELECT id FROM users ORDER BY id")).rows.map(
          (x) => x.id,
        ),
        [id(4), id(6)],
      );
      assert.equal(await scalar("SELECT count(*)::int value FROM balances"), 2);
      assert.equal(
        await scalar("SELECT count(*)::int value FROM storage.objects"),
        2,
      );
      assert.equal(await scalar("SELECT count(*)::int value FROM messages"), 2);
      assert.equal(
        await scalar("SELECT count(*)::int value FROM crm_leads"),
        2,
      );
      await denied("UPDATE users SET crm_role='superior_admin' WHERE id=$1", [
        id(4),
      ]);
      await denied("UPDATE balances SET usd_balance=100000 WHERE user_id=$1", [
        id(4),
      ]);
      await denied("SELECT * FROM legacy_records_for_user($1)", [id(7)]);
      assert.equal(
        (await db.query("SELECT * FROM legacy_default($1::uuid)", [id(6)]))
          .rows[0].total,
        2,
      );
      assert.equal(await scalar("SELECT legacy_default(4) value"), 4);
      await denied("SELECT * FROM legacy_default($1::uuid)", [id(7)]);
      await actor(3);
      assert.deepEqual(
        (await db.query("SELECT id FROM users ORDER BY id")).rows.map(
          (x) => x.id,
        ),
        [id(3), id(4), id(6)],
      );
      await actor(6);
      assert.equal(await scalar("SELECT count(*)::int value FROM users"), 1);
      await actor(2);
      assert.equal(
        await scalar(`SELECT public.hfm_can_read('${id(9)}') value`),
        false,
      );
    },
  );
  await t.test(
    "only Superior moves offices or appoints Office Admins; no peer/self elevation",
    async () => {
      await actor(2);
      await denied("SELECT hfm_update_account($1,$2,$3)", [
        id(4),
        { office_id: office(2) },
        "transfer",
      ]);
      await denied("SELECT hfm_update_account($1,$2,$3)", [
        id(8),
        { role: "office_admin" },
        "appoint",
      ]);
      await denied("SELECT hfm_update_account($1,$2,$3)", [
        id(2),
        { role: "superior_admin" },
        "escalate",
      ]);
      await actor(1);
      await denied("SELECT hfm_update_account($1,$2,$3)", [
        id(8),
        { role: "office_admin" },
        "duplicate office admin",
      ]);
      await actor(3);
      await denied("SELECT hfm_update_account($1,$2,$3)", [
        id(4),
        { supervisor_id: id(8) },
        "reassign",
      ]);
      await actor(2);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(5),
        { supervisor_id: id(3) },
        "assign supervisor",
      ]);
      await actor(3);
      assert.equal(
        await scalar(`SELECT public.hfm_can_read('${id(7)}') value`),
        true,
      );
    },
  );
  await t.test(
    "case codes preserve case, update linked profiles immediately and keep Auth identities",
    async () => {
      await actor(2);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(4),
        { agent_case_code: "Case-AbC" },
        "change case code",
      ]);
      await actor(6);
      assert.equal(
        await scalar("SELECT hfm_context()->>'case_number' value"),
        "Case-AbC",
      );
      await root();
      assert.equal(
        await scalar(
          `SELECT count(*)::int value FROM auth.users WHERE id='${id(6)}'`,
        ),
        1,
      );
      await db.query("INSERT INTO auth.sessions VALUES($1,$2)", [
        id(20),
        id(6),
      ]);
      await actor(6, id(20));
      assert.equal(await scalar("SELECT count(*)::int value FROM balances"), 0);
      assert.equal(
        await scalar("SELECT count(*)::int value FROM storage.objects"),
        0,
      );
      assert.equal(await scalar("SELECT count(*)::int value FROM messages"), 0);
      await denied("SELECT * FROM legacy_self_records()");
      await root();
      await denied("SELECT hfm_attest_client_session($1,$2,$3)", [
        id(6),
        id(20),
        "case-abc",
      ]);
      await db.query("SELECT hfm_attest_client_session($1,$2,$3)", [
        id(6),
        id(20),
        "Case-AbC",
      ]);
      await actor(6, id(20));
      assert.equal(await scalar("SELECT count(*)::int value FROM balances"), 1);
      await actor(2);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(4),
        { agent_case_code: "NewCode" },
        "rotate case code",
      ]);
      await root();
      await denied("SELECT hfm_attest_client_session($1,$2,$3)", [
        id(6),
        id(20),
        "Case-AbC",
      ]);
    },
  );
  await t.test(
    "client registration binds the matching active agent and office",
    async () => {
      await root();
      await db.exec(
        "CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()",
      );
      await db.query(
        "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)",
        [id(30), "new@example.test", { crm_registration_code: "NewCode" }],
      );
      // Repeated onboarding cannot reroute the account using its original metadata.
      await db.query("SELECT crm_private.ensure_client_onboarding($1)", [
        id(30),
      ]);
      assert.equal(
        await scalar(
          `SELECT assigned_agent_id value FROM users WHERE id='${id(30)}'`,
        ),
        id(4),
      );
      assert.equal(
        await scalar(`SELECT office_id value FROM users WHERE id='${id(30)}'`),
        office(1),
      );
      await denied(
        "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)",
        [id(31), "wrong@example.test", { crm_registration_code: "newcode" }],
      );
      assert.equal(
        await scalar(
          `SELECT count(*)::int value FROM auth.users WHERE id='${id(31)}'`,
        ),
        0,
      );
    },
  );
  await t.test(
    "staff provisioning cannot spoof metadata and office-admin appointments stay unique",
    async () => {
      await root();
      await denied("SELECT hfm_prepare_provision($1,$2,$3,$4,$5)", [
        id(3),
        "agent@example.test",
        "agent",
        office(1),
        id(3),
      ]);
      await denied("SELECT hfm_prepare_provision($1,$2,$3,$4,$5)", [
        id(2),
        "admin@example.test",
        "office_admin",
        office(1),
        null,
      ]);
      await db.query(
        "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)",
        [
          id(32),
          "spoof@example.test",
          {
            crm_role: "superior_admin",
            crm_registration_code: "NewCode",
            office_id: office(2),
          },
        ],
      );
      // An anonymous metadata role is ignored: valid case registration is a client.
      assert.equal(
        await scalar(`SELECT crm_role value FROM users WHERE id='${id(32)}'`),
        "client",
      );
      assert.equal(
        await scalar(`SELECT office_id value FROM users WHERE id='${id(32)}'`),
        office(1),
      );
      const ticket = await scalar(
        "SELECT hfm_prepare_provision($1,$2,$3,$4,$5) value",
        [
          id(1),
          "duplicate-admin@example.test",
          "office_admin",
          office(1),
          null,
        ],
      );
      await denied(
        "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)",
        [
          id(36),
          "duplicate-admin@example.test",
          { hfm_provision_token: ticket },
        ],
      );
      assert.equal(
        await scalar(
          `SELECT count(*)::int value FROM auth.users WHERE id='${id(36)}'`,
        ),
        0,
      );
    },
  );
  await t.test(
    "service-issued provisioning intent is email-bound, single use and applied atomically",
    async () => {
      await root();
      const ticket = await scalar(
        "SELECT hfm_prepare_provision($1,$2,$3,$4,$5) value",
        [id(2), "staff@example.test", "agent", office(1), id(3)],
      );
      await denied(
        "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)",
        [id(33), "wrong-email@example.test", { hfm_provision_token: ticket }],
      );
      await db.exec("SELECT set_config('request.jwt.claim.role','',false)");
      await db.query(
        "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)",
        [id(34), "staff@example.test", { hfm_provision_token: ticket }],
      );
      assert.equal(
        await scalar(`SELECT crm_role value FROM users WHERE id='${id(34)}'`),
        "agent",
      );
      assert.equal(
        await scalar(
          `SELECT supervisor_id value FROM users WHERE id='${id(34)}'`,
        ),
        id(3),
      );
      await root();
      await denied(
        "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)",
        [id(35), "staff@example.test", { hfm_provision_token: ticket }],
      );
    },
  );
  await t.test(
    "approval/direct/denied credential modes enforce live hierarchy and one-use leases",
    async () => {
      await actor(4);
      const req = await scalar(
        `SELECT hfm_request_credentials('${id(6)}','password',NULL,'client request') value`,
      );
      await root();
      await denied("SELECT hfm_lease_credentials($1,$2)", [id(4), req]);
      await actor(4);
      await denied("SELECT hfm_review_credentials($1,true,$2)", [
        req,
        "self approval",
      ]);
      await actor(2);
      await db.query("SELECT hfm_review_credentials($1,true,$2)", [
        req,
        "approved after verification",
      ]);
      await root();
      const lease = await scalar("SELECT hfm_lease_credentials($1,$2) value", [
        id(4),
        req,
      ]);
      await denied("SELECT hfm_lease_credentials($1,$2)", [id(4), req]);
      await db.transaction(async (tx) => {
        await tx.query(
          "UPDATE auth.users SET encrypted_password=$1 WHERE id=$2",
          ["new-hash", id(6)],
        );
        await tx.query(
          "UPDATE auth.users SET raw_user_meta_data=raw_user_meta_data||$1 WHERE id=$2",
          [{ hfm_credential_lease: lease.lease_id }, id(6)],
        );
      });
      await db.query("SELECT hfm_finish_credentials($1,true)", [
        lease.lease_id,
      ]);
      await denied("SELECT hfm_lease_credentials($1,$2)", [id(4), req]);
      await actor(2);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(4),
        { password_reset_mode: "denied" },
        "disable resets",
      ]);
      await actor(4);
      await denied(
        `SELECT hfm_request_credentials('${id(6)}','password',NULL,'denied reset')`,
      );
    },
  );
  await t.test(
    "credential requests and client handoffs lose authorization after reassignment",
    async () => {
      await actor(2);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(4),
        { password_reset_mode: "direct" },
        "enable direct resets",
      ]);
      await actor(4);
      const req = await scalar(
        `SELECT hfm_request_credentials('${id(6)}','email','changed@example.test','email correction') value`,
      );
      const handoff = await scalar(
        `SELECT hfm_create_handoff('${id(6)}') value`,
      );
      await root();
      const permit = await scalar("SELECT hfm_lease_credentials($1,$2) value", [
        id(4),
        req,
      ]);
      await actor(2);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(6),
        { assigned_agent_id: id(5) },
        "reassign client",
      ]);
      await actor(4);
      assert.equal(
        await scalar(
          `SELECT count(*)::int value FROM hfm_credential_requests WHERE id='${req}'`,
        ),
        0,
      );
      await root();
      await assert.rejects(() =>
        db.transaction(async (tx) => {
          await tx.query("UPDATE auth.users SET email=$1 WHERE id=$2", [
            "changed@example.test",
            id(6),
          ]);
          await tx.query(
            "UPDATE auth.users SET raw_user_meta_data=raw_user_meta_data||$1 WHERE id=$2",
            [{ hfm_credential_lease: permit.lease_id }, id(6)],
          );
        }),
      );
      assert.equal(
        await scalar(`SELECT email value FROM auth.users WHERE id='${id(6)}'`),
        "user6@example.test",
      );
      assert.equal(
        await scalar(`SELECT email value FROM users WHERE id='${id(6)}'`),
        "user6@example.test",
      );
      await db.query("SELECT hfm_finish_credentials($1,false)", [
        permit.lease_id,
      ]);
      await denied("SELECT hfm_lease_credentials($1,$2)", [id(4), req]);
      await db.query("INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)", [
        id(21),
        id(6),
      ]);
      await denied("SELECT hfm_attest_client_session($1,$2,NULL,$3)", [
        id(6),
        id(21),
        handoff,
      ]);
    },
  );
  await t.test(
    "funding can cycle all four states without duplicate effects; original FX is preserved",
    async () => {
      await root();
      await db.query(
        "INSERT INTO transactions(id,user_id,type,amount,currency,status) VALUES($1,$2,'deposit',10,'EUR','pending')",
        [id(40), id(7)],
      );
      await actor(2);
      const change = (status) =>
        db.query("SELECT hfm_set_transaction_status($1,$2,$3)", [
          id(40),
          status,
          "settlement correction",
        ]);
      await change("processing");
      await change("approved");
      await change("approved");
      assert.equal(
        await scalar(
          `SELECT usdt_balance::int value FROM balances WHERE user_id='${id(7)}'`,
        ),
        112,
      );
      await change("rejected");
      assert.equal(
        await scalar(
          `SELECT usdt_balance::int value FROM balances WHERE user_id='${id(7)}'`,
        ),
        100,
      );
      await change("approved");
      await change("pending");
      await change("processing");
      await change("approved");
      assert.equal(
        await scalar(
          `SELECT usdt_balance::int value FROM balances WHERE user_id='${id(7)}'`,
        ),
        112,
      );
      await root();
      await db.exec(
        "CREATE OR REPLACE FUNCTION public.get_current_eur_usd_rate() RETURNS numeric LANGUAGE sql AS $$ SELECT 2::numeric $$",
      );
      await actor(2);
      await change("rejected");
      await change("approved");
      assert.equal(
        await scalar(
          `SELECT usdt_balance::int value FROM balances WHERE user_id='${id(7)}'`,
        ),
        112,
      );
      await actor(9);
      await denied("SELECT hfm_set_transaction_status($1,$2,$3)", [
        id(40),
        "rejected",
        "cross office",
      ]);
    },
  );
  await t.test(
    "withdrawal rejection refunds once and reopening reserves again; spent balances roll back",
    async () => {
      await root();
      await db.query(
        "INSERT INTO transactions(id,user_id,type,amount,currency,status) VALUES($1,$2,'withdrawal',20,'USD','pending')",
        [id(41), id(7)],
      );
      await actor(2);
      const change = (status) =>
        db.query("SELECT hfm_set_transaction_status($1,$2,$3)", [
          id(41),
          status,
          "withdrawal correction",
        ]);
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(7)}'`,
        ),
        80,
      );
      await change("approved");
      await change("rejected");
      await change("rejected");
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(7)}'`,
        ),
        100,
      );
      await change("processing");
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(7)}'`,
        ),
        80,
      );
      await root();
      await db.query(`UPDATE balances SET usdt_balance=0 WHERE user_id=$1`, [
        id(7),
      ]);
      await actor(2);
      await denied("SELECT hfm_set_transaction_status($1,$2,$3)", [
        id(40),
        "rejected",
        "already spent",
      ]);
      assert.equal(
        await scalar(
          `SELECT workflow_status value FROM transactions WHERE id='${id(40)}'`,
        ),
        "approved",
      );
    },
  );
  await t.test(
    "missing legacy snapshots require audited reconciliation and never change balances during migration",
    async () => {
      await actor(1);
      await denied("SELECT hfm_set_transaction_status($1,$2,$3)", [
        id(51),
        "rejected",
        "historical correction",
      ]);
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(11)}'`,
        ),
        100,
      );
      await db.query("SELECT hfm_reconcile_ledger($1,$2,$3,$4)", [
        id(51),
        "USD",
        5,
        "Original funding statement verifies five USD",
      ]);
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(11)}'`,
        ),
        100,
      );
      await db.query("SELECT hfm_set_transaction_status($1,$2,$3)", [
        id(51),
        "rejected",
        "historical correction",
      ]);
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(11)}'`,
        ),
        95,
      );
      await denied("SELECT hfm_set_transaction_status($1,$2,$3)", [
        id(52),
        "rejected",
        "pre-marker history",
      ]);
      await denied("SELECT hfm_reconcile_ledger($1,$2,$3,$4)", [
        id(52),
        "USD",
        7,
        "Original receipt confirms the seven USD credit",
      ]);
      await db.query("SELECT hfm_reconcile_ledger($1,$2,$3,$4,$5)", [
        id(52),
        "USD",
        7,
        "Original receipt confirms the seven USD credit",
        true,
      ]);
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(11)}'`,
        ),
        95,
      );
      await db.query("SELECT hfm_set_transaction_status($1,$2,$3)", [
        id(52),
        "rejected",
        "reverse legacy receipt",
      ]);
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(11)}'`,
        ),
        88,
      );
      await denied("SELECT hfm_set_transaction_status($1,$2,$3)", [
        id(53),
        "rejected",
        "sandbox is not live money",
      ]);
      await root();
      await db.query(
        "INSERT INTO transactions(user_id,type,amount,currency,status,description) VALUES($1,'deposit',10,'USD','completed','Sandbox payment deposit - new')",
        [id(11)],
      );
      assert.equal(
        await scalar(
          `SELECT usd_balance::int value FROM balances WHERE user_id='${id(11)}'`,
        ),
        88,
      );
    },
  );
  await t.test(
    "Superior can transfer and reassign a client atomically and appoint a vacant Office Admin without changing Auth UUIDs",
    async () => {
      await actor(1);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(12),
        { office_id: office(2), assigned_agent_id: id(9) },
        "Transfer to Paris agent",
      ]);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(8),
        { office_id: office(2), role: "office_admin" },
        "Appoint Paris Office Admin",
      ]);
      await actor(2);
      assert.equal(
        await scalar(`SELECT hfm_can_read('${id(12)}') value`),
        false,
      );
      await actor(8);
      assert.equal(
        await scalar(`SELECT hfm_can_manage('${id(12)}') value`),
        true,
      );
      await root();
      assert.equal(
        await scalar(
          `SELECT assigned_agent_id value FROM users WHERE id='${id(12)}'`,
        ),
        id(9),
      );
      assert.equal(
        await scalar(
          `SELECT case_number value FROM users WHERE id='${id(12)}'`,
        ),
        await scalar(
          `SELECT agent_case_code value FROM users WHERE id='${id(9)}'`,
        ),
      );
      assert.equal(
        await scalar(
          `SELECT count(*)::int value FROM auth.users WHERE id IN ('${id(8)}','${id(12)}')`,
        ),
        2,
      );
      await denied("SELECT crm_service_actor_context($1,$2,$3)", [
        id(2),
        "",
        "10000000-0000-0000-0000-000000000002",
      ]);
      assert.equal(
        (
          await scalar("SELECT crm_service_actor_context($1,$2,$3) value", [
            id(1),
            "",
            "10000000-0000-0000-0000-000000000002",
          ])
        ).access_scope,
        "platform",
      );
    },
  );
  await t.test(
    "deactivation, direct security-field writes and forged mutation flags cannot bypass hierarchy",
    async () => {
      await actor(2);
      await db.query("SELECT hfm_update_account($1,$2,$3)", [
        id(4),
        { is_active: false },
        "deactivate agent",
      ]);
      await actor(4);
      await denied("SELECT hfm_workspace()");
      await actor(7);
      await db.exec("SELECT set_config('hfm.account_mutation','yes',false)");
      await denied("UPDATE users SET crm_role='superior_admin' WHERE id=$1", [
        id(7),
      ]);
      await db.exec("SELECT set_config('hfm.account_mutation','',false)");
      await actor(2);
      await denied("UPDATE users SET email='bypass@example.test' WHERE id=$1", [
        id(7),
      ]);
    },
  );
  await db.close();
});

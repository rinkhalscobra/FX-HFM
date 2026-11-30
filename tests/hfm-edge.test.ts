import { handleAuth } from "../supabase/functions/_shared/hfm-auth-handler.ts";
import { handleAccounts } from "../supabase/functions/_shared/hfm-account-handler.ts";
import type { clients } from "../supabase/functions/_shared/hfm-http.ts";

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(
      `Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
    );
}
const token = `e30.${btoa(JSON.stringify({ session_id: "session-1" }))}.signature`;
const request = (body: Record<string, unknown>) =>
  new Request("https://example.test", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
function mock(role = "client", active = true, caseCode = "Case-AbC") {
  const calls: { name: string; args: unknown }[] = [];
  const identity = { id: "existing-auth-id", email: "client@example.test" };
  const result = {
    data: {
      user: identity,
      session: { access_token: token, refresh_token: "refresh" },
    },
    error: null,
  };
  const anonymous = {
    auth: {
      signInWithPassword: async (args: unknown) => {
        calls.push({ name: "password_login", args });
        return result;
      },
      signUp: async (args: unknown) => {
        calls.push({ name: "sign_up", args });
        return result;
      },
    },
  };
  const admin = {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { crm_role: role, is_active: active },
            error: null,
          }),
        }),
      }),
    }),
    auth: {
      admin: {
        signOut: async (...args: unknown[]) => {
          calls.push({ name: "revoke", args });
          return { error: null };
        },
      },
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return {
        data: null,
        error:
          name === "hfm_attest_client_session" &&
          role === "client" &&
          args.p_case !== caseCode
            ? { message: "Wrong case" }
            : null,
      };
    },
  };
  return {
    calls,
    factory: (() => ({
      anonymous,
      admin,
      actor: {},
    })) as unknown as typeof clients,
  };
}

Deno.test(
  "clients require exact case number and rejected sessions are revoked",
  async () => {
    const m = mock();
    const response = await handleAuth(
      request({
        action: "sign_in",
        email: "client@example.test",
        password: "password",
        case_number: "case-abc",
        login_kind: "client",
      }),
      m.factory,
    );
    equal(response.status, 401);
    equal(m.calls.at(-1)?.name, "revoke");
    equal((await response.json()).data, undefined);
  },
);
Deno.test(
  "valid client login preserves Auth identity and capitalization",
  async () => {
    const m = mock();
    const response = await handleAuth(
      request({
        action: "sign_in",
        email: "client@example.test",
        password: "password",
        case_number: "Case-AbC",
        login_kind: "client",
      }),
      m.factory,
    );
    equal(response.status, 200);
    equal((await response.json()).data.user.id, "existing-auth-id");
    equal(m.calls.find((c) => c.name === "hfm_attest_client_session")?.args, {
      p_user: "existing-auth-id",
      p_session: "session-1",
      p_case: "Case-AbC",
    });
  },
);
Deno.test(
  "staff use email/password and the staff toggle cannot bypass client case checks",
  async () => {
    const staff = mock("office_admin");
    equal(
      (
        await handleAuth(
          request({
            action: "sign_in",
            email: "staff@example.test",
            password: "password",
            login_kind: "staff",
          }),
          staff.factory,
        )
      ).status,
      200,
    );
    const client = mock();
    equal(
      (
        await handleAuth(
          request({
            action: "sign_in",
            email: "client@example.test",
            password: "password",
            login_kind: "staff",
          }),
          client.factory,
        )
      ).status,
      401,
    );
    const inactive = mock("agent", false);
    equal(
      (
        await handleAuth(
          request({
            action: "sign_in",
            email: "staff@example.test",
            password: "password",
            login_kind: "staff",
          }),
          inactive.factory,
        )
      ).status,
      401,
    );
  },
);
Deno.test(
  "signup forwards the exact agent code and ignores browser-supplied privileges",
  async () => {
    const m = mock();
    equal(
      (
        await handleAuth(
          request({
            action: "sign_up",
            email: "client@example.test",
            password: "password",
            case_number: "Case-AbC",
            role: "superior_admin",
            office_id: "other-office",
          }),
          m.factory,
        )
      ).status,
      200,
    );
    const args = m.calls.find((c) => c.name === "sign_up")?.args as {
      options: { data: Record<string, unknown> };
    };
    equal(args.options.data.crm_registration_code, "Case-AbC");
    equal(args.options.data.role, undefined);
    equal(args.options.data.office_id, undefined);
  },
);
Deno.test(
  "credential execution requires a live permit and updates the existing Auth UUID",
  async () => {
    const calls: unknown[] = [];
    let permitted = false;
    const factory = (() => ({
      actor: {
        rpc: async () => ({
          data: { id: "actor-id", role: "office_admin" },
          error: null,
        }),
      },
      admin: {
        rpc: async (name: string, args: unknown) => {
          calls.push({ name, args });
          return name === "hfm_lease_credentials"
            ? {
                data: permitted
                  ? {
                      lease_id: "lease",
                      target_id: "existing-auth-id",
                      kind: "password",
                    }
                  : null,
                error: permitted ? null : { message: "Denied" },
              }
            : { data: null, error: null };
        },
        auth: {
          admin: {
            updateUserById: async (id: string, attributes: unknown) => {
              calls.push({ name: "update_auth", id, attributes });
              return { error: null };
            },
          },
        },
      },
    })) as unknown as typeof clients;
    const body = {
      action: "execute_credentials",
      request_id: "request",
      password: "strong-password-123",
    };
    equal((await handleAccounts(request(body), factory)).status, 403);
    equal(calls.length, 1);
    permitted = true;
    equal((await handleAccounts(request(body), factory)).status, 200);
    equal(calls.at(-2), {
      name: "update_auth",
      id: "existing-auth-id",
      attributes: {
        password: body.password,
        user_metadata: { hfm_credential_lease: "lease" },
      },
    });
    equal(calls.at(-1), {
      name: "hfm_finish_credentials",
      args: { p_lease: "lease", p_success: true },
    });
  },
);

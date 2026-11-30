import { clients, cors, json, payload } from "./hfm-http.ts";

export async function handleAccounts(
  request: Request,
  factory: typeof clients = clients,
): Promise<Response> {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: cors });
  if (request.method !== "POST")
    return json({ error: "Method not allowed" }, 405);
  try {
    const { admin, actor } = factory(request);
    // The user-scoped RPC validates a live Auth session, activity, and canonical role.
    const { data: context, error: contextError } =
      await actor.rpc("hfm_context");
    if (contextError || !context || context.role === "client")
      return json({ error: "Active staff access required" }, 403);
    const body = await payload(request);
    if (body.action === "create_user") {
      const password = String(body.password || "");
      const email = String(body.email || "")
        .trim()
        .toLowerCase();
      if (
        password.length < 12 ||
        password.length > 128 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      )
        return json(
          { error: "Use a valid email and a password of 12–128 characters" },
          400,
        );
      const { data: ticket, error } = await admin.rpc("hfm_prepare_provision", {
        p_actor: context.id,
        p_email: email,
        p_role: body.role,
        p_office: body.office_id || null,
        p_parent: body.parent_id || null,
      });
      if (error) return json({ error: error.message }, 403);
      const { data: created, error: creationError } =
        await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: {
            hfm_provision_token: ticket,
            first_name: String(body.first_name || "").slice(0, 100),
            last_name: String(body.last_name || "").slice(0, 100),
            onboarding_source: "staff_provisioning",
          },
        });
      if (creationError || !created.user)
        return json(
          { error: creationError?.message || "Account creation failed" },
          400,
        );
      return json({ success: true, user_id: created.user.id });
    }
    if (body.action === "execute_credentials") {
      const { data: permit, error } = await admin.rpc("hfm_lease_credentials", {
        p_actor: context.id,
        p_request: body.request_id,
      });
      if (error) return json({ error: error.message }, 403);
      const password = String(body.password || "");
      if (
        permit.kind === "password" &&
        (password.length < 12 || password.length > 128)
      ) {
        await admin.rpc("hfm_finish_credentials", {
          p_lease: permit.lease_id,
          p_success: false,
        });
        return json({ error: "Password must contain 12–128 characters" }, 400);
      }
      const { error: changeError } = await admin.auth.admin.updateUserById(
        permit.target_id,
        {
          ...(permit.kind === "password"
            ? { password }
            : { email: permit.new_email, email_confirm: true }),
          user_metadata: { hfm_credential_lease: permit.lease_id },
        },
      );
      const { error: finishError } = await admin.rpc("hfm_finish_credentials", {
        p_lease: permit.lease_id,
        p_success: !changeError,
      });
      if (finishError)
        return json(
          {
            error:
              "The credential operation requires administrator reconciliation. Do not retry it automatically.",
          },
          500,
        );
      if (changeError) return json({ error: changeError.message }, 400);
      return json({ success: true });
    }
    // Retired actions cannot delete accounts, bypass reset approvals, or revive the
    // old company-wide authorization path through this compatibility endpoint.
    return json(
      { error: "Use the hierarchy workspace for account management" },
      400,
    );
  } catch {
    return json({ error: "Account management could not be completed" }, 400);
  }
}

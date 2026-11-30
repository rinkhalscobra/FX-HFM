import { clients, cors, json, payload, sessionId } from "./hfm-http.ts";

export async function handleAuth(
  request: Request,
  factory: typeof clients = clients,
): Promise<Response> {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: cors });
  if (request.method !== "POST")
    return json({ error: "Method not allowed" }, 405);
  try {
    const { admin, anonymous, actor } = factory(request);
    const body = await payload(request);
    if (body.action === "complete_handoff") {
      const token =
        request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
      const { data, error } = await actor.auth.getUser(token);
      if (error || !data.user) return json({ error: "Invalid session" }, 401);
      const { error: gateError } = await admin.rpc(
        "hfm_attest_client_session",
        {
          p_user: data.user.id,
          p_session: sessionId(token),
          p_case: null,
          p_handoff: body.handoff,
        },
      );
      if (gateError)
        return json(
          { error: "The client handoff is expired or no longer authorized" },
          403,
        );
      return json({ success: true });
    }
    if (!["sign_in", "sign_up"].includes(body.action))
      return json({ error: "Invalid action" }, 400);
    const email = String(body.email || "")
      .trim()
      .toLowerCase();
    const password = String(body.password || "");
    const caseNumber = String(body.case_number || "").trim();
    if (!email || !password || password.length > 128 || caseNumber.length > 64)
      return json({ error: "Invalid sign-in credentials" }, 400);
    const result =
      body.action === "sign_up"
        ? await anonymous.auth.signUp({
            email,
            password,
            options: {
              data: {
                first_name: String(body.first_name || "").slice(0, 100),
                last_name: String(body.last_name || "").slice(0, 100),
                country: String(body.country || "").slice(0, 100),
                phone_number: String(body.phone_number || "").slice(0, 80),
                referral_code: body.referral_code || null,
                onboarding_source: "website_signup",
                crm_registration_code: caseNumber,
              },
            },
          })
        : await anonymous.auth.signInWithPassword({ email, password });
    if (result.error)
      return json(
        {
          error:
            body.action === "sign_in"
              ? "Invalid sign-in credentials"
              : result.error.message,
        },
        400,
      );
    const { user, session } = result.data;
    if (!session || !user)
      return json({ data: result.data, confirmation_required: true });
    const { data: profile, error: profileError } = await admin
      .from("users")
      .select("crm_role,is_active")
      .eq("id", user.id)
      .single();
    const kind = body.login_kind || "client";
    if (
      profileError ||
      !profile?.is_active ||
      (body.action === "sign_in" &&
        (kind === "client") !== (profile.crm_role === "client"))
    ) {
      await admin.auth.admin.signOut(session.access_token, "local");
      return json({ error: "Invalid sign-in credentials" }, 401);
    }
    const { error: gateError } = await admin.rpc("hfm_attest_client_session", {
      p_user: user.id,
      p_session: sessionId(session.access_token),
      p_case: caseNumber,
    });
    if (gateError) {
      await admin.auth.admin.signOut(session.access_token, "local");
      return json({ error: "Invalid sign-in credentials" }, 401);
    }
    return json({ data: result.data, role: profile.crm_role });
  } catch {
    return json({ error: "Authentication could not be completed" }, 400);
  }
}

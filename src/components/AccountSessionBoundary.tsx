import type { ReactNode } from "react";
import { useAccountAccess } from "../hooks/useAccountAccess";
import { useAuth } from "../hooks/useAuth";

export default function AccountSessionBoundary({
  children,
}: {
  children: ReactNode;
}) {
  const { access, loading, refresh } = useAccountAccess();
  const { signOut } = useAuth();
  if (loading)
    return (
      <div className="app-page-bg min-h-screen flex items-center justify-center">
        Verifying account access…
      </div>
    );
  if (!access)
    return (
      <main className="app-page-bg min-h-screen flex items-center justify-center p-6">
        <section className="app-auth-card p-8 max-w-md rounded-xl">
          <h1 className="text-xl mb-4">Account verification required</h1>
          <p>
            Your session is no longer authorized. Sign in again with your
            account credentials, or contact your office.
          </p>
          <div className="flex gap-5 mt-6">
            <button onClick={() => void refresh()}>Retry</button>
            <button
              onClick={async () => {
                await signOut();
                window.location.assign("/signin");
              }}
            >
              Return to sign in
            </button>
          </div>
        </section>
      </main>
    );
  return children;
}

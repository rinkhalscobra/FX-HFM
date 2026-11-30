import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "./useAuth";
import type { AccessContext } from "../lib/permissions";

export function useAccountAccess() {
  const { user } = useAuth();
  const [access, setAccess] = useState<AccessContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const currentUser = useRef(user?.id);
  currentUser.current = user?.id;
  const refresh = useCallback(async () => {
    if (!user) {
      setAccess(null);
      setLoading(false);
      return;
    }
    const { data, error: failure } = await supabase.rpc("hfm_context");
    if (currentUser.current !== user.id) return;
    setAccess(failure ? null : (data as AccessContext));
    setError(failure?.message || "");
    setLoading(false);
  }, [user?.id]);
  useEffect(() => {
    setAccess(null);
    setLoading(true);
    void refresh();
    if (!user) return;
    const channel = supabase
      .channel(`access-${user.id}-${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "users",
          filter: `id=eq.${user.id}`,
        },
        () => void refresh(),
      )
      .subscribe();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15000);
    window.addEventListener("focus", refresh);
    return () => {
      void supabase.removeChannel(channel);
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [user?.id, refresh]);
  return { access, loading, error, refresh };
}

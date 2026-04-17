import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

export type AuthUser = {
  id: number;
  email: string;
  status: "active" | "pending" | "rejected";
  isOwner?: boolean;
};
export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

type AuthContextValue = {
  user: AuthUser | null;
  status: AuthStatus;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  setUser: (user: AuthUser | null) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const queryClient = useQueryClient();
  // Track the previously-known user identity so we can wipe react-query cache
  // whenever the active user changes (login, logout, session expiry, switch).
  const lastUserIdRef = useRef<number | null>(null);

  const refresh = async () => {
    try {
      const res = await fetch("/api/auth/me", { credentials: "same-origin" });
      if (res.ok) {
        const data = (await res.json()) as AuthUser;
        setUser(data);
        setStatus(data.status === "active" ? "authenticated" : "unauthenticated");
      } else {
        setUser(null);
        setStatus("unauthenticated");
      }
    } catch {
      setUser(null);
      setStatus("unauthenticated");
    }
  };

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    setUser(null);
    setStatus("unauthenticated");
    queryClient.clear();
  };

  useEffect(() => {
    void refresh();
  }, []);

  // Whenever the authenticated identity changes (login → logout via session
  // expiry, user A → user B in the same browser, etc.), purge cached server
  // data so the previous user's conversations/settings/messages can't bleed
  // into the new view. We skip the initial null → null and null → user transitions
  // since there's nothing to clear on first load.
  useEffect(() => {
    const currentId = user?.id ?? null;
    const prevId = lastUserIdRef.current;
    if (prevId !== null && prevId !== currentId) {
      queryClient.clear();
    }
    lastUserIdRef.current = currentId;
  }, [user?.id, queryClient]);

  return (
    <AuthContext.Provider value={{ user, status, refresh, logout, setUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

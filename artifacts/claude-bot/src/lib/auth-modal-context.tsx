import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/lib/auth-context";

type AuthModalState = {
  open: boolean;
  intro?: string;
};

type AuthModalContextValue = {
  state: AuthModalState;
  /**
   * Ensure the user is signed in, then run `action`. If they're already
   * signed in, runs immediately. Otherwise opens the auth modal and runs
   * `action` after a successful sign-in.
   */
  requireAuth: (action: () => void, opts?: { intro?: string }) => void;
  close: () => void;
  /** Modal calls this internally on successful sign-in. */
  notifyAuthenticated: () => void;
};

const AuthModalContext = createContext<AuthModalContextValue | null>(null);

export function AuthModalProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const [state, setState] = useState<AuthModalState>({ open: false });
  const pendingActionRef = useRef<(() => void) | null>(null);

  const requireAuth = useCallback(
    (action: () => void, opts?: { intro?: string }) => {
      if (status === "authenticated") {
        action();
        return;
      }
      pendingActionRef.current = action;
      setState({ open: true, intro: opts?.intro });
    },
    [status],
  );

  const close = useCallback(() => {
    pendingActionRef.current = null;
    setState({ open: false });
  }, []);

  const notifyAuthenticated = useCallback(() => {
    setState({ open: false });
  }, []);

  // When auth flips to authenticated (e.g. after the modal's form succeeds),
  // run the pending action — once.
  useEffect(() => {
    if (status === "authenticated" && pendingActionRef.current) {
      const action = pendingActionRef.current;
      pendingActionRef.current = null;
      action();
    }
  }, [status]);

  return (
    <AuthModalContext.Provider value={{ state, requireAuth, close, notifyAuthenticated }}>
      {children}
    </AuthModalContext.Provider>
  );
}

export function useAuthModal() {
  const ctx = useContext(AuthModalContext);
  if (!ctx) throw new Error("useAuthModal must be used inside <AuthModalProvider>");
  return ctx;
}

import { useState, type FormEvent } from "react";
import { Sparkles, Loader2 } from "lucide-react";
import { useAuth, type AuthUser } from "@/lib/auth-context";

type Mode = "login" | "signup";

interface AuthFormProps {
  /** Called after a successful sign-in (not for "pending approval"). */
  onSuccess?: () => void;
  /** Optional intro line under the title, e.g. "Sign in to send your message". */
  intro?: string;
  /** Hide the outer card chrome (used inside a modal that already supplies it). */
  bare?: boolean;
}

export function AuthForm({ onSuccess, intro, bare = false }: AuthFormProps) {
  const { refresh, setUser } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setPendingApproval(false);

    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      if (res.status === 202) {
        setPendingApproval(true);
        return;
      }

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data?.error ?? `Failed (${res.status})`);
        return;
      }

      setUser(data as AuthUser);
      await refresh();
      onSuccess?.();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const inner = (
    <>
      <div className="flex items-center gap-3 mb-6">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center relative overflow-hidden"
          style={{
            background: "linear-gradient(135deg, #7c3aed, #a855f7)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.25), 0 6px 18px rgba(124,58,237,0.45)",
          }}
        >
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(80% 60% at 30% 20%, rgba(255,255,255,0.4), transparent 60%)",
            }}
          />
          <Sparkles className="w-5 h-5 text-white relative" />
        </div>
        <div>
          <h1 className="text-white font-semibold text-lg tracking-tight">Pit AI</h1>
          <p className="text-xs text-white/45">
            {intro ?? (mode === "login" ? "Sign in to continue" : "Create your account")}
          </p>
        </div>
      </div>

      {pendingApproval ? (
        <div
          className="text-sm text-white/85 leading-relaxed rounded-xl p-4"
          style={{
            background: "rgba(168,85,247,0.06)",
            border: "1px solid rgba(168,85,247,0.22)",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
          }}
        >
          <p className="mb-3">
            ⏳ Your signup has been received and is awaiting owner approval.
          </p>
          <p className="text-white/55 text-xs">
            You'll be able to sign in once your account is approved.
          </p>
          <button
            onClick={() => {
              setPendingApproval(false);
              setMode("login");
            }}
            className="mt-5 text-violet-300 text-sm hover:text-violet-200 hover:underline"
          >
            ← Back to sign in
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs text-white/55 mb-1.5">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
              autoComplete="email"
              className="w-full px-3 py-2.5 rounded-lg text-sm text-white outline-none transition-shadow"
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.09)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
              }}
              onFocus={(e) => {
                e.currentTarget.style.borderColor = "rgba(168,85,247,0.45)";
                e.currentTarget.style.boxShadow =
                  "inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 3px rgba(168,85,247,0.15)";
              }}
              onBlur={(e) => {
                e.currentTarget.style.borderColor = "rgba(255,255,255,0.09)";
                e.currentTarget.style.boxShadow = "inset 0 1px 0 rgba(255,255,255,0.04)";
              }}
              data-testid="input-email"
            />
          </div>
          <div>
            <label className="block text-xs text-white/55 mb-1.5">
              Password {mode === "signup" && <span className="text-white/35">(min 8 chars)</span>}
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              className="w-full px-3 py-2.5 rounded-lg text-sm text-white outline-none transition-shadow"
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.09)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
              }}
              onFocus={(e) => {
                e.currentTarget.style.borderColor = "rgba(168,85,247,0.45)";
                e.currentTarget.style.boxShadow =
                  "inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 3px rgba(168,85,247,0.15)";
              }}
              onBlur={(e) => {
                e.currentTarget.style.borderColor = "rgba(255,255,255,0.09)";
                e.currentTarget.style.boxShadow = "inset 0 1px 0 rgba(255,255,255,0.04)";
              }}
              data-testid="input-password"
            />
          </div>

          {error && (
            <div
              className="text-xs text-red-300 px-3 py-2 rounded-lg"
              style={{
                background: "rgba(239,68,68,0.10)",
                border: "1px solid rgba(239,68,68,0.25)",
              }}
              data-testid="text-auth-error"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            data-testid={`button-${mode}`}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-white transition-all disabled:opacity-50 hover:brightness-110 active:scale-[0.99]"
            style={{
              background: "linear-gradient(135deg, #7c3aed, #a855f7)",
              border: "1px solid rgba(168,85,247,0.45)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.18), 0 8px 24px rgba(124,58,237,0.35)",
            }}
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === "login" ? "Sign in" : "Create account"}
          </button>

          <div className="text-center text-xs text-white/40 pt-1">
            {mode === "login" ? (
              <>
                Don't have an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("signup");
                    setError(null);
                  }}
                  className="text-violet-400 hover:underline"
                  data-testid="link-switch-signup"
                >
                  Sign up
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                  }}
                  className="text-violet-400 hover:underline"
                  data-testid="link-switch-login"
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </form>
      )}
    </>
  );

  if (bare) return inner;

  return (
    <div
      className="relative w-full max-w-md rounded-2xl p-8 overflow-hidden"
      style={{
        background: "rgba(20, 20, 30, 0.55)",
        border: "1px solid rgba(168,85,247,0.22)",
        backdropFilter: "blur(28px)",
        WebkitBackdropFilter: "blur(28px)",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,0.06), 0 30px 80px rgba(124,58,237,0.22)",
      }}
    >
      {inner}
    </div>
  );
}

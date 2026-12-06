import { useState, useRef, useEffect, useId, type FormEvent } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Sparkles, Loader2, Eye, EyeOff, AlertCircle, CheckCircle2, ArrowLeft } from "lucide-react";
import { useAuth, type AuthUser } from "@/lib/auth-context";

type Mode = "login" | "signup";

interface AuthFormProps {
  onSuccess?: () => void;
  intro?: string;
  bare?: boolean;
}

export function InputField({
  label,
  type,
  value,
  onChange,
  disabled,
  autoComplete,
  testId,
  error,
  hint,
}: {
  label: string;
  type: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  autoComplete?: string;
  testId?: string;
  error?: boolean;
  hint?: string;
}) {
  const [focused, setFocused] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const isPw = type === "password";
  const inputType = isPw ? (showPw ? "text" : "password") : type;

  const inputId = useId();

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={inputId} className="block text-xs font-medium text-white/50 tracking-wide uppercase">{label}</label>
        {hint && <span className="text-[10px] text-white/30">{hint}</span>}
      </div>
      <div className="relative group">
        <input
          type={inputType}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          autoComplete={autoComplete}
          id={inputId}
          data-testid={testId}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="w-full px-4 py-3 rounded-xl text-sm text-white outline-none transition-all duration-200 disabled:opacity-50 placeholder-white/20"
          style={{
            background: error
              ? "rgba(239,68,68,0.07)"
              : focused
              ? "rgba(110,231,168,0.07)"
              : "rgba(255,255,255,0.04)",
            border: error
              ? "1px solid rgba(239,68,68,0.45)"
              : focused
              ? "1px solid rgba(110,231,168,0.55)"
              : "1px solid rgba(255,255,255,0.08)",
            boxShadow: error
              ? "0 0 0 3px rgba(239,68,68,0.10), inset 0 1px 0 rgba(255,255,255,0.03)"
              : focused
              ? "0 0 0 3px rgba(110,231,168,0.13), inset 0 1px 0 rgba(255,255,255,0.05)"
              : "inset 0 1px 0 rgba(255,255,255,0.03)",
            paddingRight: isPw ? "3rem" : undefined,
          }}
        />
        {isPw && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setShowPw((s) => !s)}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-white/30 hover:text-white/70 transition-colors rounded-lg"
            aria-label={showPw ? "Hide password" : "Show password"}
          >
            {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        )}
      </div>
    </div>
  );
}

export function AuthForm({ onSuccess, intro, bare = false }: AuthFormProps) {
  const { refresh, setUser } = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setError(null);
  }, [mode]);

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

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setPassword("");
  };

  const inner = (
    <div className="flex flex-col">
      {/* Brand */}
      <div className="flex items-center gap-3 mb-7">
        <div
          className="relative w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 overflow-hidden"
          style={{
            background: "linear-gradient(135deg, #6d28d9 0%, #a855f7 100%)",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22), 0 8px 24px rgba(109,40,217,0.55)",
          }}
        >
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background: "radial-gradient(75% 55% at 30% 22%, rgba(255,255,255,0.45), transparent 65%)",
            }}
          />
          <Sparkles className="w-5 h-5 text-white relative drop-shadow-sm" />
        </div>
        <div>
          <div className="text-white font-semibold text-[17px] tracking-tight leading-tight">Pit AI</div>
          <div className="text-xs text-white/40 leading-tight mt-0.5">
            {intro ?? (mode === "login" ? "Sign in to continue" : "Create your account")}
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {pendingApproval ? (
          <motion.div
            key="pending"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22 }}
            className="rounded-2xl p-5"
            style={{
              background: "rgba(110,231,168,0.06)",
              border: "1px solid rgba(110,231,168,0.20)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
            }}
          >
            <div className="flex gap-3 items-start mb-3">
              <CheckCircle2 className="w-5 h-5 text-[var(--kg-accent)] flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-white/90 leading-snug">Account request received</p>
                <p className="text-xs text-white/50 mt-1 leading-relaxed">
                  Your signup is awaiting owner approval. You'll be able to sign in once it's approved.
                </p>
              </div>
            </div>
            <button
              onClick={() => { setPendingApproval(false); setMode("login"); }}
              className="flex items-center gap-1.5 text-xs text-[var(--kg-accent)] hover:underline transition-colors mt-2"
            >
              <ArrowLeft className="w-3 h-3" />
              Back to sign in
            </button>
          </motion.div>
        ) : (
          <motion.form
            key={mode}
            onSubmit={submit}
            initial={{ opacity: 0, x: mode === "login" ? -12 : 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: mode === "login" ? 12 : -12 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="space-y-4"
          >
            <InputField
              label="Email"
              type="email"
              value={email}
              onChange={setEmail}
              disabled={submitting}
              autoComplete="email"
              testId="input-email"
              error={!!error}
            />
            <InputField
              label="Password"
              type="password"
              value={password}
              onChange={setPassword}
              disabled={submitting}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              testId="input-password"
              error={!!error}
              hint={mode === "signup" ? "min 8 chars" : undefined}
            />

            {/* Error */}
            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -4, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: "auto" }}
                  exit={{ opacity: 0, y: -4, height: 0 }}
                  transition={{ duration: 0.18 }}
                  className="overflow-hidden"
                >
                  <div
                    className="flex items-center gap-2 text-xs text-red-300 px-3.5 py-2.5 rounded-xl"
                    style={{
                      background: "rgba(239,68,68,0.09)",
                      border: "1px solid rgba(239,68,68,0.28)",
                    }}
                    data-testid="text-auth-error"
                  >
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                    {error}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Forgot password row */}
            {mode === "login" && (
              <div className="flex justify-end -mt-1">
                <button
                  type="button"
                  className="text-[11px] text-white/45 hover:text-[var(--kg-accent)] transition-colors"
                >
                  Forgot password?
                </button>
              </div>
            )}

            {/* Submit */}
            <button
              type="submit"
              disabled={submitting}
              data-testid={`button-${mode}`}
              className="relative w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg text-sm font-semibold text-[var(--kg-accent-ink)] transition-all duration-200 disabled:opacity-60 hover:brightness-105 active:translate-y-px overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kg-accent)]"
              style={{
                background: "var(--kg-accent)",
                border: "1px solid var(--kg-accent-line)",
                boxShadow: "0 8px 24px -12px rgba(110,231,168,0.55)",
              }}
            >
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0"
                style={{
                  background: "radial-gradient(50% 70% at 50% 0%, rgba(255,255,255,0.28), transparent 80%)",
                }}
              />
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : null}
              <span>{mode === "login" ? "Sign in" : "Create account"}</span>
            </button>

            {/* Divider */}
            <div className="flex items-center gap-3 py-1">
              <div className="flex-1 h-px" style={{ background: "rgba(255,255,255,0.07)" }} />
              <span className="text-[11px] text-white/25 tracking-wider">OR</span>
              <div className="flex-1 h-px" style={{ background: "rgba(255,255,255,0.07)" }} />
            </div>

            {/* Switch mode */}
            <p className="text-center text-[13px] text-white/40">
              {mode === "login" ? (
                <>
                  Don't have an account?{" "}
                  <button
                    type="button"
                    onClick={() => switchMode("signup")}
                    className="text-[var(--kg-accent)] font-medium hover:underline transition-colors underline-offset-2"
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
                    onClick={() => switchMode("login")}
                    className="text-[var(--kg-accent)] font-medium hover:underline transition-colors underline-offset-2"
                    data-testid="link-switch-login"
                  >
                    Sign in
                  </button>
                </>
              )}
            </p>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );

  if (bare) return inner;

  return (
    <div className="relative w-full max-w-sm mx-auto">
      {/* Ambient glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-8 rounded-3xl"
        style={{
          background: "radial-gradient(ellipse 80% 60% at 50% 50%, rgba(109,40,217,0.22), transparent 70%)",
          filter: "blur(24px)",
        }}
      />
      {/* Card */}
      <div
        className="relative rounded-2xl p-7"
        style={{
          background: "rgba(14,14,22,0.72)",
          border: "1px solid rgba(110,231,168,0.18)",
          backdropFilter: "blur(32px)",
          WebkitBackdropFilter: "blur(32px)",
          boxShadow:
            "inset 0 1px 0 rgba(255,255,255,0.07), 0 32px 80px rgba(0,0,0,0.55), 0 0 0 1px rgba(0,0,0,0.25)",
        }}
      >
        {/* Top shimmer line */}
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 left-6 right-6 h-px"
          style={{
            background:
              "linear-gradient(90deg, transparent, rgba(110,231,168,0.6) 40%, rgba(110,231,168,0.6) 60%, transparent)",
          }}
        />
        {inner}
      </div>
    </div>
  );
}

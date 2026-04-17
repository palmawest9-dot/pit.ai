import { useEffect } from "react";
import { useLocation } from "wouter";
import { AuthForm } from "@/components/auth-form";
import { useAuth } from "@/lib/auth-context";

/**
 * Standalone login page. The app doesn't gate access on this page anymore
 * (auth is per-action via the AuthModal), but `/login` and `/signup` still
 * route here as a convenience for direct links. After successful sign-in
 * we bounce back to the chat.
 */
export default function LoginPage() {
  const { status } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (status === "authenticated") setLocation("/");
  }, [status, setLocation]);

  return (
    <div
      className="flex h-dvh w-full items-center justify-center px-4 relative overflow-hidden"
      style={{ background: "hsl(240 15% 5%)" }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 60% 45% at 50% 40%, rgba(168,85,247,0.18), rgba(124,58,237,0.05) 45%, transparent 75%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-20 left-1/2 -translate-x-1/2 w-[520px] h-[260px] rounded-full"
        style={{
          background:
            "radial-gradient(50% 50% at 50% 50%, rgba(56,189,248,0.10), transparent 70%)",
          filter: "blur(40px)",
        }}
      />
      <AuthForm onSuccess={() => setLocation("/")} />
    </div>
  );
}

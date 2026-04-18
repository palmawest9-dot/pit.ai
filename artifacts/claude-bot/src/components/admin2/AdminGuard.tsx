import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Loader2, ShieldAlert } from "lucide-react";
import type { AdminMe } from "@/lib/admin-api";

interface Props {
  children: (me: AdminMe) => React.ReactNode;
}

export function AdminGuard({ children }: Props) {
  const [, setLocation] = useLocation();
  const [me, setMe] = useState<AdminMe | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "unauthenticated" | "forbidden">("loading");

  useEffect(() => {
    fetch("/api/admin2/me", { credentials: "same-origin" })
      .then(async (res) => {
        if (res.status === 401) { setStatus("unauthenticated"); return; }
        if (!res.ok) { setStatus("forbidden"); return; }
        const data: AdminMe = await res.json();
        setMe(data);
        setStatus("ok");
      })
      .catch(() => setStatus("unauthenticated"));
  }, []);

  useEffect(() => {
    if (status === "unauthenticated") setLocation("/login");
  }, [status, setLocation]);

  if (status === "loading" || status === "unauthenticated") {
    return (
      <div className="flex h-dvh w-full items-center justify-center" style={{ background: "hsl(240 15% 5%)" }}>
        <Loader2 className="w-6 h-6 animate-spin text-white/40" />
      </div>
    );
  }

  if (status === "forbidden") {
    return (
      <div className="flex h-dvh w-full items-center justify-center px-4" style={{ background: "hsl(240 15% 5%)" }}>
        <div className="text-center max-w-sm">
          <ShieldAlert className="w-10 h-10 text-red-400 mx-auto mb-3" />
          <h1 className="text-white font-semibold text-lg mb-1">Access Denied</h1>
          <p className="text-sm text-white/50 mb-5">You don't have admin access to this area.</p>
          <button
            onClick={() => setLocation("/")}
            className="text-sm text-violet-300 hover:text-violet-200 hover:underline"
          >
            ← Back to Pit AI
          </button>
        </div>
      </div>
    );
  }

  return <>{children(me!)}</>;
}

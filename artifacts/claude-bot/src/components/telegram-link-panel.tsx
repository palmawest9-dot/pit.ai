import { useEffect, useState } from "react";
import { Send, Loader2, Check, Copy } from "lucide-react";

type StatusResponse =
  | { linked: true; telegramUsername: string | null; telegramChatId: string; linkedAt?: string }
  | { linked: false };

type GenerateResponse =
  | { linked: true; telegramUsername: string | null; telegramChatId: string }
  | { linked: false; code: string; expiresAt: string };

export function TelegramLinkPanel({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchStatus = async () => {
    try {
      const res = await fetch("/api/link/status", { credentials: "same-origin" });
      if (res.ok) {
        const data = (await res.json()) as StatusResponse;
        setStatus(data);
        if (data.linked) setCode(null);
      }
    } catch {
      /* ignore */
    }
  };

  const generate = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/link/generate", {
        method: "POST",
        credentials: "same-origin",
      });
      if (res.ok) {
        const data = (await res.json()) as GenerateResponse;
        if (data.linked) {
          setStatus({
            linked: true,
            telegramUsername: data.telegramUsername,
            telegramChatId: data.telegramChatId,
          });
        } else {
          setCode(data.code);
          setExpiresAt(data.expiresAt);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchStatus();
  }, []);

  // Poll every 5 s while we have an active code waiting to be linked.
  useEffect(() => {
    if (status?.linked || !code) return;
    const id = setInterval(() => {
      setNow(Date.now());
      void fetchStatus();
    }, 5000);
    return () => clearInterval(id);
  }, [status?.linked, code]);

  // Tick every second to update the countdown.
  useEffect(() => {
    if (!code) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [code]);

  const remainingMs = expiresAt ? new Date(expiresAt).getTime() - now : 0;
  const expired = code !== null && remainingMs <= 0;
  const remainingMin = Math.max(0, Math.floor(remainingMs / 60000));
  const remainingSec = Math.max(0, Math.floor((remainingMs % 60000) / 1000));

  const handleCopy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="px-3 pb-3 flex flex-col gap-3 relative" data-testid="panel-telegram-link">
      <div
        className="rounded-2xl p-3 flex flex-col gap-3 relative overflow-hidden"
        style={{
          background: "rgba(255,255,255,0.035)",
          border: "1px solid rgba(56,189,248,0.22)",
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
          boxShadow:
            "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(56,189,248,0.14)",
        }}
      >
        {/* Subtle sky halo */}
        <div
          aria-hidden
          className="pointer-events-none absolute -top-16 left-1/2 -translate-x-1/2 w-56 h-32 rounded-full"
          style={{
            background:
              "radial-gradient(50% 50% at 50% 50%, rgba(56,189,248,0.18), transparent 70%)",
            filter: "blur(20px)",
          }}
        />

        <div className="flex items-center justify-between relative">
          <p className="text-xs font-semibold text-white/80 flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5 text-sky-300" /> Telegram link
          </p>
          <button
            onClick={onClose}
            className="text-[10px] text-white/45 hover:text-white/80 transition-colors"
          >
            close
          </button>
        </div>

        {status === null ? (
          <div className="flex justify-center py-3 relative">
            <Loader2 className="w-4 h-4 animate-spin text-white/40" />
          </div>
        ) : status.linked ? (
          <div
            className="rounded-xl p-3 text-xs text-white/85 relative"
            style={{
              background:
                "linear-gradient(135deg, rgba(34,197,94,0.10), rgba(255,255,255,0.02))",
              border: "1px solid rgba(74,222,128,0.28)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.05), 0 4px 14px rgba(34,197,94,0.12)",
            }}
          >
            <div className="flex items-center gap-2 text-emerald-300 mb-1">
              <span
                className="inline-flex w-2 h-2 rounded-full"
                style={{ background: "#4ade80", boxShadow: "0 0 8px #4ade80" }}
              />
              <Check className="w-3.5 h-3.5" />
              <span className="font-semibold tracking-wide">Linked</span>
            </div>
            <p className="text-white/60 leading-snug">
              {status.telegramUsername ? (
                <>@{status.telegramUsername}</>
              ) : (
                <>Chat ID: <code className="text-white/75">{status.telegramChatId}</code></>
              )}
            </p>
          </div>
        ) : code && !expired ? (
          <div
            className="rounded-xl p-3 relative"
            style={{
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.09)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
            }}
          >
            <p className="text-[11px] text-white/55 mb-2 leading-snug">
              Send this to <code className="text-white/80">@PitMate_bot</code> on Telegram:
            </p>
            <div className="flex items-center gap-2 mb-2">
              <code
                data-testid="text-link-code"
                className="flex-1 text-center text-lg font-mono tracking-widest text-white py-2 rounded-lg"
                style={{
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(56,189,248,0.18)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.06)",
                }}
              >
                /link {code}
              </code>
              <button
                onClick={handleCopy}
                className="p-2 rounded-lg text-white/55 hover:text-white/95 transition-colors"
                style={{
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
                }}
                title="Copy"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <p className="text-[10px] text-white/40">
              Expires in {remainingMin}:{String(remainingSec).padStart(2, "0")} · checking…
            </p>
          </div>
        ) : (
          <button
            onClick={generate}
            disabled={loading}
            data-testid="button-generate-link-code"
            className="relative w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium text-white transition-all hover:brightness-110 active:scale-[0.98]"
            style={{
              background:
                "linear-gradient(135deg, rgba(56,189,248,0.55), rgba(124,58,237,0.65))",
              border: "1px solid rgba(56,189,248,0.45)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 20px rgba(56,189,248,0.25)",
            }}
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                {expired ? "Generate new code" : "Generate link code"}
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

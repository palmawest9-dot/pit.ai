import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Play, Loader2, Clock, Hash } from "lucide-react";
import { adminApi, type AdminMe } from "@/lib/admin-api";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export default function TestConsolePage({ me: _me }: { me: AdminMe }) {
  const [selType, setSelType] = useState<"provider" | "chatbot">("chatbot");
  const [selId, setSelId] = useState<string>("");
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{
    ok: boolean; response?: string; latencyMs: number;
    tokens?: { input: number | null; output: number | null; total: number | null };
    error?: string;
  } | null>(null);

  const { data: providers = [], isLoading: loadingProv } = useQuery({
    queryKey: ["admin2", "providers"],
    queryFn: adminApi.providers.list,
  });
  const { data: chatbots = [], isLoading: loadingChat } = useQuery({
    queryKey: ["admin2", "chatbots"],
    queryFn: adminApi.chatbots.list,
  });

  // Read query params to pre-select
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const chatbotId = params.get("chatbotId");
    const providerId = params.get("providerId");
    if (chatbotId) {
      setSelType("chatbot");
      setSelId(chatbotId);
    } else if (providerId) {
      setSelType("provider");
      setSelId(providerId);
    }
  }, []);

  const handleRun = async () => {
    if (!selId) { toast.error("Select a provider or chatbot first"); return; }
    if (!prompt.trim()) { toast.error("Enter a prompt"); return; }
    setRunning(true);
    setResult(null);
    try {
      const body = selType === "provider"
        ? { providerId: Number(selId), prompt }
        : { chatbotId: Number(selId), prompt };
      const r = await adminApi.testConsole(body);
      setResult(r);
      if (!r.ok) toast.error(r.error ?? "Request failed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally { setRunning(false); }
  };

  const loading = loadingProv || loadingChat;

  const options = selType === "provider"
    ? providers.filter(p => p.isActive)
    : chatbots.filter(c => c.isActive);

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <div className="mb-5">
        <h1 className="text-xl font-semibold text-white">Test Console</h1>
        <p className="text-sm text-white/40 mt-0.5">Send a test prompt to any configured provider or chatbot.</p>
      </div>

      <div className="space-y-4">
        {/* Target selector */}
        <div className="rounded-xl p-4 space-y-3" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
          <div className="flex gap-2">
            {(["chatbot", "provider"] as const).map((t) => (
              <button key={t} onClick={() => { setSelType(t); setSelId(""); }}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium capitalize transition-all ${
                  selType === t ? "bg-violet-600/30 text-violet-300 border border-violet-500/30" : "text-white/40 hover:text-white/60 border border-transparent"
                }`}>
                {t}
              </button>
            ))}
          </div>

          {loading ? (
            <Skeleton className="h-10 rounded-lg" />
          ) : (
            <select value={selId} onChange={(e) => setSelId(e.target.value)}
              className="w-full border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-violet-500/50"
              style={{ background: "hsl(240 15% 9%)", colorScheme: "dark" }}>
              <option value="" style={{ background: "hsl(240 15% 9%)", color: "rgba(255,255,255,0.4)" }}>— Select {selType} —</option>
              {options.map(o => (
                <option key={o.id} value={String(o.id)}
                  style={{ background: "hsl(240 15% 9%)", color: "rgba(255,255,255,0.9)" }}>
                  {"label" in o ? o.label : (o as { name: string }).name}
                  {selType === "provider" && "defaultModel" in o && (o as { defaultModel: string }).defaultModel
                    ? ` (${(o as { defaultModel: string }).defaultModel})`
                    : ""}
                </option>
              ))}
            </select>
          )}
          {options.length === 0 && !loading && (
            <p className="text-xs text-white/30">No active {selType}s found.</p>
          )}
        </div>

        {/* Prompt */}
        <div className="rounded-xl p-4 space-y-3" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
          <label className="block text-xs font-medium text-white/50 uppercase tracking-wider">Prompt</label>
          <textarea
            className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 resize-none font-mono"
            rows={5}
            placeholder="Say hello in 3 words."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <div className="flex justify-end">
            <Button size="sm" onClick={handleRun} disabled={running || !selId || !prompt.trim()}>
              {running ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Play className="w-4 h-4 mr-1" />}
              {running ? "Running…" : "Run"}
            </Button>
          </div>
        </div>

        {/* Result */}
        {result && (
          <div className="rounded-xl p-4 space-y-3" style={{
            background: result.ok ? "rgba(34,197,94,0.05)" : "rgba(239,68,68,0.05)",
            border: `1px solid ${result.ok ? "rgba(34,197,94,0.2)" : "rgba(239,68,68,0.2)"}`,
          }}>
            <div className="flex items-center gap-3 flex-wrap">
              <span className={`text-xs font-semibold uppercase px-2 py-0.5 rounded-full ${result.ok ? "text-green-400 bg-green-500/15" : "text-red-400 bg-red-500/15"}`}>
                {result.ok ? "Success" : "Failed"}
              </span>
              <span className="flex items-center gap-1 text-xs text-white/40">
                <Clock className="w-3 h-3" />{result.latencyMs}ms
              </span>
              {result.tokens?.total != null && (
                <span className="flex items-center gap-1 text-xs text-white/40">
                  <Hash className="w-3 h-3" />{result.tokens.total} tokens
                  {result.tokens.input != null && ` (↑${result.tokens.input} ↓${result.tokens.output ?? 0})`}
                </span>
              )}
            </div>

            {result.ok && result.response ? (
              <pre className="text-sm text-white/80 whitespace-pre-wrap font-mono bg-white/[0.03] rounded-lg p-3 overflow-auto max-h-80 border border-white/[0.05]">
                {result.response}
              </pre>
            ) : result.error ? (
              <p className="text-sm text-red-300 font-mono">{result.error}</p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

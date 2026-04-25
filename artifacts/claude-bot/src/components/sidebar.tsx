import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  Plus, MessageSquare, Trash2, Loader2, Sparkles, X, Settings, Check, LogOut, Send, Shield, BarChart3, Brain, LayoutDashboard,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useAuthModal } from "@/lib/auth-modal-context";
import { TelegramLinkPanel } from "@/components/telegram-link-panel";
import { MemoryPanel } from "@/components/memory-panel";
import {
  useListAnthropicConversations,
  useCreateAnthropicConversation,
  useDeleteAnthropicConversation,
  getListAnthropicConversationsQueryKey,
  useGetAnthropicSettings,
  useUpdateAnthropicSettings,
  getGetAnthropicSettingsQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

const MAX_PROMPT = 2000;

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  currentConversationId: number | null;
}

export function Sidebar({ open, onClose, currentConversationId }: SidebarProps) {
  const [location, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const { user, logout, status } = useAuth();
  const { requireAuth } = useAuthModal();
  const isAuthed = status === "authenticated";
  const [draftPrompt, setDraftPrompt] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const { data: conversations, isLoading } = useListAnthropicConversations({
    query: {
      queryKey: getListAnthropicConversationsQueryKey(),
      enabled: isAuthed,
    },
  });

  const { data: settingsData } = useGetAnthropicSettings({
    query: {
      queryKey: getGetAnthropicSettingsQueryKey(),
      enabled: isAuthed,
    },
  });

  const updateSettings = useUpdateAnthropicSettings();
  const createConversation = useCreateAnthropicConversation();
  const deleteConversation = useDeleteAnthropicConversation();

  // Sync draft when settings panel opens
  useEffect(() => {
    if (settingsOpen) {
      setDraftPrompt(settingsData?.systemPrompt ?? "");
      setTimeout(() => textareaRef.current?.focus(), 80);
    }
  }, [settingsOpen, settingsData?.systemPrompt]);

  const hasActivePrompt = (settingsData?.systemPrompt ?? "").trim().length > 0;
  const isDirty = draftPrompt !== (settingsData?.systemPrompt ?? "");

  const handleSave = () => {
    updateSettings.mutate(
      { data: { systemPrompt: draftPrompt.slice(0, MAX_PROMPT) } },
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(getGetAnthropicSettingsQueryKey(), updated);
          toast({ title: "Instructions saved", duration: 2500 });
          setSettingsOpen(false);
        },
        onError: () => {
          toast({ title: "Failed to save", variant: "destructive", duration: 3000 });
        },
      }
    );
  };

  const handleClear = () => {
    setDraftPrompt("");
    updateSettings.mutate(
      { data: { systemPrompt: "" } },
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(getGetAnthropicSettingsQueryKey(), updated);
          toast({ title: "Instructions cleared", duration: 2500 });
          setSettingsOpen(false);
        },
      }
    );
  };

  const handleCreate = () => {
    requireAuth(
      () => {
        createConversation.mutate(
          { data: { title: "New Chat" } },
          {
            onSuccess: (newConv) => {
              queryClient.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
              setLocation(`/c/${newConv.id}`);
              onClose();
            },
          }
        );
      },
      { intro: "Sign in to start a new chat" },
    );
  };

  const handleDelete = (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    deleteConversation.mutate(
      { id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
          if (currentConversationId === id) setLocation("/");
        },
      }
    );
  };

  const handleSelect = (id: number) => {
    setLocation(`/c/${id}`);
    onClose();
  };

  return (
    <aside
      className={cn(
        // Mobile: fixed overlay slides in from the left.
        // Desktop (md+): in-flow flex item that collapses when closed.
        "fixed inset-y-0 left-0 z-40 flex flex-col w-72 pt-safe pl-safe",
        "transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        "md:relative md:inset-auto md:z-auto md:translate-x-0",
        open ? "translate-x-0" : "-translate-x-full",
        open ? "md:w-72 md:min-w-[18rem]" : "md:w-0 md:min-w-0 md:overflow-hidden",
      )}
      style={{
        background: "rgba(12, 12, 20, 0.92)",
        backdropFilter: "blur(28px)",
        WebkitBackdropFilter: "blur(28px)",
        borderRight: open ? "1px solid rgba(168,85,247,0.10)" : "none",
        boxShadow: open ? "inset -1px 0 0 rgba(255,255,255,0.04), 0 30px 60px rgba(0,0,0,0.4)" : "none",
      }}
    >
      {/* Ambient halo */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          background:
            "radial-gradient(60% 35% at 50% 0%, rgba(168,85,247,0.10), transparent 70%)",
        }}
      />

      {/* Logo + Close */}
      <div className="flex items-center justify-between px-4 pt-5 pb-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{ background: "linear-gradient(135deg, #7c3aed, #a855f7)" }}
          >
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <span className="font-semibold text-white tracking-tight text-sm whitespace-nowrap">Pit AI</span>
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-lg text-white/40 hover:text-white/80 hover:bg-white/8 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* New Chat button */}
      <div className="px-3 pb-3 shrink-0 relative">
        <button
          onClick={handleCreate}
          disabled={createConversation.isPending}
          data-testid="button-new-conversation"
          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 text-white whitespace-nowrap hover:brightness-110 active:scale-[0.98]"
          style={{
            background: "linear-gradient(135deg, rgba(124,58,237,0.75), rgba(168,85,247,0.75))",
            border: "1px solid rgba(168,85,247,0.4)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.18), 0 8px 24px rgba(124,58,237,0.28)",
          }}
        >
          {createConversation.isPending
            ? <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            : <Plus className="w-4 h-4 shrink-0" />}
          New chat
        </button>
      </div>

      <div className="mx-3 border-t border-white/5 mb-2 shrink-0" />

      {/* ── Settings panel (inline) ── */}
      {settingsOpen ? (
        <div className="flex flex-col flex-1 min-h-0 px-3 pb-3 relative">
          <div
            className="flex flex-col flex-1 min-h-0 rounded-2xl p-3"
            style={{
              background: "rgba(255,255,255,0.035)",
              border: "1px solid rgba(168,85,247,0.22)",
              backdropFilter: "blur(24px)",
              WebkitBackdropFilter: "blur(24px)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(124,58,237,0.18)",
            }}
          >
          {/* Header */}
          <div className="flex items-center justify-between mb-2 shrink-0">
            <p className="text-xs font-semibold text-white/75 flex items-center gap-1.5">
              <Settings className="w-3.5 h-3.5 text-violet-300" />
              Custom Instructions
            </p>
            <button
              onClick={() => setSettingsOpen(false)}
              className="p-1 rounded-lg text-white/30 hover:text-white/70 hover:bg-white/5 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-[11px] text-white/40 mb-2.5 leading-snug shrink-0">
            Sent silently to every model before it responds.
          </p>

          {/* Textarea */}
          <textarea
            ref={textareaRef}
            value={draftPrompt}
            onChange={(e) => setDraftPrompt(e.target.value.slice(0, MAX_PROMPT))}
            placeholder={`e.g. "Always be concise. Respond in bullet points. Never use emojis."`}
            className="flex-1 w-full bg-transparent text-sm text-white/85 placeholder-white/20 outline-none leading-relaxed resize-none min-h-[140px] transition-shadow"
            style={{
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.09)",
              borderRadius: "12px",
              padding: "10px 12px",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
            }}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = "rgba(168,85,247,0.45)";
              e.currentTarget.style.boxShadow =
                "inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 3px rgba(168,85,247,0.12)";
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = "rgba(255,255,255,0.09)";
              e.currentTarget.style.boxShadow = "inset 0 1px 0 rgba(255,255,255,0.04)";
            }}
          />

          {/* Char count */}
          <p className="text-right text-[10px] text-white/25 mt-1 shrink-0">
            {draftPrompt.length} / {MAX_PROMPT}
          </p>

          {/* Actions */}
          <div className="flex items-center gap-2 mt-2 shrink-0">
            {hasActivePrompt && (
              <button
                onClick={handleClear}
                disabled={updateSettings.isPending}
                className="text-xs text-white/35 hover:text-red-400 transition-colors px-1"
              >
                Clear
              </button>
            )}
            <div className="flex-1" />
            <button
              onClick={() => setSettingsOpen(false)}
              className="px-3 py-1.5 rounded-lg text-xs text-white/55 hover:text-white/85 transition-colors"
              style={{
                background: "rgba(255,255,255,0.05)",
                border: "1px solid rgba(255,255,255,0.08)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
              }}
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={updateSettings.isPending || !isDirty}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-white transition-all disabled:opacity-40 hover:brightness-110 active:scale-[0.98]"
              style={{
                background: "linear-gradient(135deg, #7c3aed, #a855f7)",
                border: "1px solid rgba(168,85,247,0.4)",
                boxShadow:
                  "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(124,58,237,0.3)",
              }}
            >
              {updateSettings.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                "Save"
              )}
            </button>
          </div>
          </div>
        </div>
      ) : (
        <>
          {/* History label */}
          <p className="px-4 pb-1.5 text-[10px] uppercase tracking-widest font-semibold text-white/25 shrink-0 whitespace-nowrap">
            History
          </p>

          {/* Conversation list */}
          <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
            {!isAuthed ? (
              <div className="px-3 py-8 text-center">
                <p className="text-xs text-white/35 mb-3">
                  Sign in to save your chats and pick up where you left off.
                </p>
                <button
                  onClick={() =>
                    requireAuth(() => { /* just opens the modal */ }, {
                      intro: "Sign in or create an account",
                    })
                  }
                  className="text-xs font-medium text-violet-300 hover:text-violet-200 hover:underline"
                  data-testid="button-sidebar-signin"
                >
                  Sign in →
                </button>
              </div>
            ) : isLoading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-5 h-5 animate-spin text-white/30" />
              </div>
            ) : !conversations?.length ? (
              <p className="text-center text-xs text-white/25 py-8 whitespace-nowrap">No conversations yet</p>
            ) : (
              [...(conversations ?? [])].reverse().map((conv) => {
                const isActive = currentConversationId === conv.id;
                return (
                  <div
                    key={conv.id}
                    onClick={() => handleSelect(conv.id)}
                    data-testid={`btn-conversation-${conv.id}`}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && handleSelect(conv.id)}
                    className={cn(
                      "w-full group text-left flex items-center gap-2.5 px-2.5 py-2 rounded-xl transition-all duration-150 relative cursor-pointer overflow-hidden",
                      isActive ? "text-white" : "text-white/70 hover:text-white",
                    )}
                    style={
                      isActive
                        ? {
                            background:
                              "linear-gradient(135deg, rgba(168,85,247,0.18), rgba(124,58,237,0.06))",
                            border: "1px solid rgba(168,85,247,0.40)",
                            boxShadow:
                              "inset 0 1px 0 rgba(255,255,255,0.06), 0 6px 22px rgba(124,58,237,0.22)",
                          }
                        : {
                            background: "rgba(255,255,255,0.025)",
                            border: "1px solid rgba(255,255,255,0.07)",
                            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
                          }
                    }
                    onMouseEnter={(e) => {
                      if (!isActive) {
                        const el = e.currentTarget as HTMLElement;
                        el.style.background = "rgba(255,255,255,0.045)";
                        el.style.borderColor = "rgba(168,85,247,0.22)";
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isActive) {
                        const el = e.currentTarget as HTMLElement;
                        el.style.background = "rgba(255,255,255,0.025)";
                        el.style.borderColor = "rgba(255,255,255,0.07)";
                      }
                    }}
                  >
                    {/* Glyph chip — mirrors the model picker's letter avatar */}
                    <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                      {isActive ? (
                        <span className="relative flex w-2 h-2">
                          <span
                            className="absolute inline-flex h-full w-full rounded-full opacity-75"
                            style={{
                              background: "#a855f7",
                              animation: "ping 1.6s cubic-bezier(0,0,0.2,1) infinite",
                            }}
                          />
                          <span
                            className="relative inline-flex rounded-full h-2 w-2"
                            style={{
                              background: "#a855f7",
                              boxShadow: "0 0 10px #a855f7",
                            }}
                          />
                        </span>
                      ) : (
                        <span
                          className="w-5 h-5 rounded-md flex items-center justify-center"
                          style={{
                            background:
                              "linear-gradient(135deg, rgba(168,85,247,0.18), rgba(124,58,237,0.06))",
                            border: "1px solid rgba(168,85,247,0.22)",
                            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.06)",
                          }}
                        >
                          <MessageSquare className="w-3 h-3 text-violet-200/80" />
                        </span>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <p
                        className="text-[12.5px] font-semibold leading-tight truncate"
                        style={{ letterSpacing: "-0.01em" }}
                      >
                        {conv.title}
                      </p>
                      <p className="text-[10px] text-white/35 mt-0.5">
                        {format(new Date(conv.createdAt), "MMM d")}
                      </p>
                    </div>

                    <button
                      onClick={(e) => handleDelete(e, conv.id)}
                      data-testid={`btn-delete-${conv.id}`}
                      disabled={deleteConversation.isPending}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:text-red-400 text-white/30 transition-all duration-150 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      {/* Telegram link panel (collapsible) */}
      {isAuthed && linkOpen && <TelegramLinkPanel onClose={() => setLinkOpen(false)} />}

      {/* Memory panel (collapsible) */}
      {isAuthed && memoryOpen && <MemoryPanel onClose={() => setMemoryOpen(false)} />}

      {/* Footer — settings + link + logout (only for signed-in users) */}
      {isAuthed && (
      <div
        className="px-3 py-3 pb-safe shrink-0 flex flex-col gap-2"
        style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={() => setSettingsOpen((v) => !v)}
            className={cn(
              "flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs transition-all duration-150 relative",
              settingsOpen
                ? "text-violet-300 bg-violet-500/15"
                : "text-white/35 hover:text-white/70 hover:bg-white/5"
            )}
            data-testid="button-instructions"
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Instructions</span>
            {hasActivePrompt && !settingsOpen && (
              <span
                className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full"
                style={{ background: "#a855f7" }}
              />
            )}
          </button>
          <button
            onClick={() => setLinkOpen((v) => !v)}
            className={cn(
              "flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs transition-all duration-150",
              linkOpen
                ? "text-violet-300 bg-violet-500/15"
                : "text-white/35 hover:text-white/70 hover:bg-white/5"
            )}
            data-testid="button-toggle-telegram-link"
          >
            <Send className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Telegram</span>
          </button>
          <button
            onClick={() => setMemoryOpen((v) => !v)}
            className={cn(
              "flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs transition-all duration-150",
              memoryOpen
                ? "text-pink-300 bg-pink-500/15"
                : "text-white/35 hover:text-white/70 hover:bg-white/5"
            )}
            data-testid="button-toggle-memory"
          >
            <Brain className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Memory</span>
          </button>
          <button
            onClick={() => {
              setLocation("/dashboard");
              onClose();
            }}
            className={cn(
              "flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs transition-all duration-150",
              location === "/dashboard"
                ? "text-pink-300 bg-pink-500/15"
                : "text-white/35 hover:text-white/70 hover:bg-white/5"
            )}
            data-testid="button-dashboard"
            title="My dashboard"
          >
            <LayoutDashboard className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Dashboard</span>
          </button>
          <button
            onClick={() => {
              setLocation("/stats");
              onClose();
            }}
            className={cn(
              "flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs transition-all duration-150",
              location === "/stats"
                ? "text-violet-300 bg-violet-500/15"
                : "text-white/35 hover:text-white/70 hover:bg-white/5"
            )}
            data-testid="button-stats"
            title="Usage stats"
          >
            <BarChart3 className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Stats</span>
          </button>
          {user?.isOwner && (
            <button
              onClick={() => {
                setLocation("/admin");
                onClose();
              }}
              className={cn(
                "flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs transition-all duration-150",
                location === "/admin"
                  ? "text-violet-300 bg-violet-500/15"
                  : "text-white/35 hover:text-white/70 hover:bg-white/5"
              )}
              data-testid="button-admin"
              title="User management"
            >
              <Shield className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">Admin</span>
            </button>
          )}
          <button
            onClick={() => void logout()}
            className="flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs text-white/35 hover:text-red-400 hover:bg-red-500/10 transition-all duration-150"
            data-testid="button-logout"
            title="Sign out"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
          </button>
        </div>
        {user && (
          <p
            className="text-[10px] text-white/30 truncate px-1"
            data-testid="text-user-email"
            title={user.email}
          >
            {user.email}
          </p>
        )}
      </div>
      )}
    </aside>
  );
}

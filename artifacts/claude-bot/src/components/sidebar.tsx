import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  Plus, MessageSquare, Trash2, Loader2, Sparkles, X, Settings, Check, LogOut, Send, Shield, BarChart3, Brain, LayoutDashboard, KeyRound,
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
  useUpdateAnthropicConversation,
  getGetAnthropicConversationQueryKey,
  getGetAnthropicSettingsQueryKey,
} from "@workspace/api-client-react";
import { lastUsedModel } from "@/lib/provider-models";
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
  const wasAuthed = useRef(isAuthed);
  // Navigation closes the phone drawer, where it covers the conversation.
  // On desktop the sidebar is part of the layout, so it stays open.
  const closeDrawer = () => {
    if (window.matchMedia("(max-width: 767px)").matches) onClose();
  };

  // On phones the drawer covers the chat, so signing in from it hands the screen
  // back to the conversation. Desktop keeps the sidebar in the layout.
  useEffect(() => {
    if (isAuthed && !wasAuthed.current && window.matchMedia("(max-width: 767px)").matches) {
      onClose();
    }
    wasAuthed.current = isAuthed;
  }, [isAuthed, onClose]);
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
  const updateConversation = useUpdateAnthropicConversation();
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
        // A new chat keeps the model picked in the previous one.
        const carried = lastUsedModel();
        createConversation.mutate(
          { data: { title: "New Chat" } },
          {
            onSuccess: (newConv) => {
              if (carried) {
                updateConversation.mutate(
                  { id: newConv.id, data: { model: carried } },
                  {
                    onSuccess: () => {
                      queryClient.invalidateQueries({ queryKey: getGetAnthropicConversationQueryKey(newConv.id) });
                    },
                  }
                );
              }
              queryClient.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
              setLocation(`/c/${newConv.id}`);
              closeDrawer();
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
    closeDrawer();
  };

  return (
    <aside
      className={cn(
        // Mobile: fixed overlay slides in from the left.
        // Desktop (md+): in-flow flex item that collapses when closed.
        "fixed inset-y-0 left-0 z-40 flex flex-col w-[272px] pt-safe pl-safe",
        "transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        "md:relative md:inset-auto md:z-auto md:translate-x-0",
        open ? "translate-x-0" : "-translate-x-full",
        open ? "md:w-[272px] md:min-w-[272px]" : "md:w-0 md:min-w-0 md:overflow-hidden",
      )}
      style={{
        background: "var(--kg-bg)",
        borderRight: open ? "1px solid var(--kg-line)" : "none",
      }}
    >
      {/* Brand + rail close */}
      <div className="flex items-center justify-between px-3 pt-4 pb-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[var(--kg-accent-line)]"
            style={{ background: "var(--kg-accent-soft)" }}
          >
            <Sparkles className="h-4 w-4 text-[var(--kg-accent)]" aria-hidden />
          </div>
          <span className="whitespace-nowrap text-[15px] font-semibold tracking-tight text-[var(--kg-text)]">
            Pit <span className="kg-mono text-[10px] font-normal text-[var(--kg-faint)]">/ ai</span>
          </span>
        </div>
        <button
          onClick={onClose}
          aria-label="Close sidebar"
          title="Close sidebar"
          className="kg-focus flex h-9 w-9 items-center justify-center rounded-[10px] text-[var(--kg-faint)] transition-colors hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {/* New chat — a quiet row, not a billboard */}
      <div className="relative shrink-0 px-2 pb-2">
        <button
          onClick={handleCreate}
          disabled={createConversation.isPending}
          data-testid="button-new-conversation"
          className="kg-focus flex min-h-[44px] w-full items-center gap-2.5 whitespace-nowrap rounded-[10px] border border-[var(--kg-line)] px-3 text-[13.5px] font-medium text-[var(--kg-text)] transition-colors hover:border-[var(--kg-line-strong)] hover:bg-[var(--kg-surface-2)] disabled:opacity-50"
        >
          {createConversation.isPending
            ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
            : <Plus className="h-4 w-4 shrink-0 text-[var(--kg-muted)]" aria-hidden />}
          New chat
        </button>
      </div>

      {/* ── Settings panel (inline) ── */}
      {settingsOpen ? (
        <div className="flex flex-col flex-1 min-h-0 px-3 pb-3 relative">
          <div
            className="flex flex-1 min-h-0 flex-col rounded-[var(--kg-radius)] border border-[var(--kg-line)] bg-[var(--kg-surface)] p-3"
          >
          {/* Header */}
          <div className="flex items-center justify-between mb-2 shrink-0">
            <p className="text-xs font-semibold text-white/75 flex items-center gap-1.5">
              <Settings className="w-3.5 h-3.5 text-[var(--kg-muted)]" />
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
              e.currentTarget.style.borderColor = "var(--kg-accent-line)";
              e.currentTarget.style.boxShadow = "0 0 0 3px var(--kg-accent-soft)";
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = "rgba(255,255,255,0.09)";
              e.currentTarget.style.boxShadow = "inset 0 1px 0 rgba(255,255,255,0.04)";
            }}
          />

          {/* Char count */}
          <p className="text-right text-[10px] text-white/45 mt-1 shrink-0">
            {draftPrompt.length} / {MAX_PROMPT}
          </p>

          {/* Actions */}
          <div className="flex items-center gap-2 mt-2 shrink-0">
            {hasActivePrompt && (
              <button
                onClick={handleClear}
                disabled={updateSettings.isPending}
                className="text-xs text-[var(--kg-muted)] hover:text-red-400 transition-colors px-1"
              >
                Clear
              </button>
            )}
            <div className="flex-1" />
            <button
              onClick={() => setSettingsOpen(false)}
              className="px-3 py-1.5 rounded-lg text-xs text-[var(--kg-muted)] hover:text-white transition-colors"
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
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-[var(--kg-accent-ink)] transition-all disabled:opacity-40 hover:bg-[#86f0b8] active:translate-y-px"
              style={{
                background: "var(--kg-accent)",
                border: "1px solid var(--kg-accent)",
                boxShadow: "0 6px 18px rgba(110,231,168,0.18)",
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
          <p className="kg-mono shrink-0 whitespace-nowrap px-4 pb-1.5 pt-1 text-[10px] uppercase tracking-[0.16em] text-[var(--kg-faint)]">
            Chats
          </p>

          {/* Conversation list */}
          <div className="flex-1 overflow-y-auto px-2 pb-4">
            {!isAuthed ? (
              <div className="px-3 py-8 text-center">
                <p className="text-xs leading-relaxed text-[var(--kg-muted)] mb-3">
                  Sign in to save your chats and pick up where you left off.
                </p>
                <button
                  onClick={() =>
                    requireAuth(() => { /* just opens the modal */ }, {
                      intro: "Sign in or create an account",
                    })
                  }
                  className="kg-focus rounded-[6px] text-xs font-medium text-[var(--kg-accent)] hover:underline"
                  data-testid="button-sidebar-signin"
                >
                  Sign in →
                </button>
              </div>
            ) : isLoading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--kg-faint)]" aria-hidden />
              </div>
            ) : !conversations?.length ? (
              <p className="whitespace-nowrap py-8 text-center text-xs text-[var(--kg-faint)]">No conversations yet</p>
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
                      "kg-focus group relative mb-0.5 flex min-h-[38px] w-full cursor-pointer items-center gap-2 overflow-hidden rounded-[10px] px-2 text-left transition-colors duration-150",
                      isActive
                        ? "bg-[var(--kg-surface-2)] text-[var(--kg-text)]"
                        : "text-[var(--kg-muted)] hover:bg-[var(--kg-surface)] hover:text-[var(--kg-text)]",
                    )}
                  >
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center">
                      {isActive ? (
                        <span className="relative flex h-2 w-2" aria-hidden>
                          <span
                            className="absolute inline-flex h-full w-full rounded-full opacity-60"
                            style={{ background: "var(--kg-accent)", animation: "ping 1.8s cubic-bezier(0,0,0.2,1) infinite" }}
                          />
                          <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: "var(--kg-accent)" }} />
                        </span>
                      ) : (
                        <MessageSquare className="h-3.5 w-3.5 text-[var(--kg-faint)]" aria-hidden />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="break-words line-clamp-2 text-[13px] leading-snug" style={{ letterSpacing: "-0.005em" }} title={conv.title}>
                        {conv.title}
                      </p>
                    </div>

                    <span className="shrink-0 text-[10px] tabular-nums text-[var(--kg-faint)] group-hover:hidden">
                      {format(new Date(conv.createdAt), "MMM d")}
                    </span>

                    <button
                      onClick={(e) => handleDelete(e, conv.id)}
                      data-testid={`btn-delete-${conv.id}`}
                      disabled={deleteConversation.isPending}
                      aria-label={`Delete ${conv.title}`}
                      className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--kg-faint)] transition-colors hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-danger)] group-hover:flex"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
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

      {/* Footer — workspace tools above the account row */}
      {isAuthed && (
        <div className="shrink-0 border-t border-[var(--kg-line)] px-2 pb-safe pt-2">
          <div className="grid grid-cols-2 gap-0.5">
            <button
              onClick={() => setSettingsOpen((v) => !v)}
              className={cn(
                "kg-focus relative flex min-h-[40px] items-center gap-2 rounded-[8px] px-2 text-left text-xs transition-colors",
                settingsOpen
                  ? "bg-[var(--kg-accent-soft)] text-[var(--kg-accent)]"
                  : "text-[var(--kg-muted)] hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
              )}
              data-testid="button-instructions"
            >
              <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="whitespace-nowrap">Instructions</span>
              {hasActivePrompt && !settingsOpen && (
                <span
                  className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full"
                  style={{ background: "var(--kg-accent)" }}
                  aria-hidden
                />
              )}
            </button>
            <button
              onClick={() => setLinkOpen((v) => !v)}
              className={cn(
                "kg-focus flex min-h-[40px] items-center gap-2 rounded-[8px] px-2 text-left text-xs transition-colors",
                linkOpen
                  ? "bg-[var(--kg-accent-soft)] text-[var(--kg-accent)]"
                  : "text-[var(--kg-muted)] hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
              )}
              data-testid="button-toggle-telegram-link"
            >
              <Send className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="whitespace-nowrap">Telegram</span>
            </button>
            <button
              onClick={() => setMemoryOpen((v) => !v)}
              className={cn(
                "kg-focus flex min-h-[40px] items-center gap-2 rounded-[8px] px-2 text-left text-xs transition-colors",
                memoryOpen
                  ? "bg-[var(--kg-accent-soft)] text-[var(--kg-accent)]"
                  : "text-[var(--kg-muted)] hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
              )}
              data-testid="button-toggle-memory"
            >
              <Brain className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="whitespace-nowrap">Memory</span>
            </button>
            <button
              onClick={() => {
                setLocation("/dashboard");
                closeDrawer();
              }}
              className={cn(
                "kg-focus flex min-h-[40px] items-center gap-2 rounded-[8px] px-2 text-left text-xs transition-colors",
                location === "/dashboard"
                  ? "bg-[var(--kg-accent-soft)] text-[var(--kg-accent)]"
                  : "text-[var(--kg-muted)] hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
              )}
              data-testid="button-dashboard"
              title="My dashboard"
            >
              <LayoutDashboard className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="whitespace-nowrap">Dashboard</span>
            </button>
            <button
              onClick={() => {
                setLocation("/keys");
                closeDrawer();
              }}
              className={cn(
                "kg-focus flex min-h-[40px] items-center gap-2 rounded-[8px] px-2 text-left text-xs transition-colors",
                location === "/keys"
                  ? "bg-[var(--kg-accent-soft)] text-[var(--kg-accent)]"
                  : "text-[var(--kg-muted)] hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
              )}
              data-testid="button-api-keys"
              title="Provider API keys"
            >
              <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="whitespace-nowrap">API keys</span>
            </button>
            <button
              onClick={() => {
                setLocation("/stats");
                closeDrawer();
              }}
              className={cn(
                "kg-focus flex min-h-[40px] items-center gap-2 rounded-[8px] px-2 text-left text-xs transition-colors",
                location === "/stats"
                  ? "bg-[var(--kg-accent-soft)] text-[var(--kg-accent)]"
                  : "text-[var(--kg-muted)] hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
              )}
              data-testid="button-stats"
              title="Usage stats"
            >
              <BarChart3 className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="whitespace-nowrap">Stats</span>
            </button>
            {user?.isOwner && (
              <button
                onClick={() => {
                  setLocation("/admin");
                  closeDrawer();
                }}
                className={cn(
                  "kg-focus flex min-h-[40px] items-center gap-2 rounded-[8px] px-2 text-left text-xs transition-colors",
                  location === "/admin"
                    ? "bg-[var(--kg-accent-soft)] text-[var(--kg-accent)]"
                    : "text-[var(--kg-muted)] hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
                )}
                data-testid="button-admin"
                title="User management"
              >
                <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="whitespace-nowrap">Admin</span>
              </button>
            )}
          </div>

          {/* Account row — pinned to the bottom of the rail */}
          <div className="mt-2 flex min-h-[44px] items-center gap-2 border-t border-[var(--kg-line)] pt-2">
            <span
              aria-hidden
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--kg-line-strong)] bg-[var(--kg-surface-2)] text-[12px] font-semibold uppercase text-[var(--kg-text)]"
            >
              {(user?.email ?? "P").slice(0, 1)}
            </span>
            {user && (
              <p
                className="min-w-0 flex-1 truncate px-0.5 text-[11.5px] text-[var(--kg-muted)]"
                data-testid="text-user-email"
                title={user.email}
              >
                {user.email}
              </p>
            )}
            <button
              onClick={() => void logout()}
              className="kg-focus flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] text-[var(--kg-muted)] transition-colors hover:bg-red-500/10 hover:text-[var(--kg-danger)]"
              data-testid="button-logout"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}

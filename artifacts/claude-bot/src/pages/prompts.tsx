import { useMemo, useState } from "react";
import {
  ArrowLeft,
  FileText,
  Sparkles,
  Search,
  Send,
  Bookmark,
  Trash2,
  Pencil,
  Tag,
  ArrowUpDown,
  Activity,
  Star,
  Globe2,
  Lock,
  Copy,
  Check,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { PromptCard } from "@/components/code-block";
import { SaveAsPromptDialog } from "@/components/save-as-prompt-dialog";
import {
  recordPromptUsage,
  removeUserPrompt,
  setPromptFavorite,
  setPromptPublic,
  useUserPrompts,
  PROMPT_CATEGORIES,
  DEFAULT_CATEGORY,
  type PromptCategory,
  type UserPrompt,
} from "@/lib/user-prompts";

type Prompt = {
  id: string;
  title: string;
  description: string;
  content: string;
  category: PromptCategory;
  isUser?: boolean;
  /** Usage count from the DB. Mock prompts always report 0. */
  usageCount: number;
  /** Epoch ms of the last "Send to Chat" click, or null if never used. */
  lastUsedAt: number | null;
  /**
   * Pinned by the user. Always false for mock prompts (no DB row to persist
   * a flag on). Favorites bubble to the top of any sort mode.
   */
  isFavorite: boolean;
  /**
   * Shared via public link. Always false for mock prompts (no DB row, no
   * meaningful URL — the curated set is "public" in a different sense).
   */
  isPublic: boolean;
  /** Epoch ms of when the prompt was first saved (used for default sort). */
  createdAt: number;
};

// "all" is the sentinel for the unfiltered view; everything else is a real
// PromptCategory id.
type CategoryFilter = "all" | PromptCategory;

// Sort options for the prompt list. "newest" preserves the historical
// behavior — user-saved prompts (newest first) followed by the curated set.
type SortMode = "newest" | "most-used" | "recently-used";

const SORT_OPTIONS: { id: SortMode; label: string }[] = [
  { id: "newest", label: "Newest" },
  { id: "most-used", label: "Most used" },
  { id: "recently-used", label: "Recently used" },
];

/**
 * Lightweight "X ago" formatter for usage timestamps. Returns "just now"
 * inside the first minute, "Nm/Nh/Nd ago" up to a week, then a short date.
 * Pure function — no Intl.RelativeTimeFormat dependency to keep bundle small.
 */
function formatRelativeTime(epochMs: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - epochMs) / 1000));
  if (diffSec < 45) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(epochMs).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

// Per-category visual treatment for the badge + filter swatches. Kept here
// in the UI layer (not in user-prompts.ts) so colors can evolve without
// touching the storage module.
const CATEGORY_STYLES: Record<
  PromptCategory,
  { fg: string; bg: string; border: string }
> = {
  general: {
    fg: "text-slate-200",
    bg: "rgba(148,163,184,0.12)",
    border: "rgba(148,163,184,0.3)",
  },
  coding: {
    fg: "text-emerald-200",
    bg: "rgba(52,211,153,0.12)",
    border: "rgba(52,211,153,0.3)",
  },
  writing: {
    fg: "text-sky-200",
    bg: "rgba(56,189,248,0.12)",
    border: "rgba(56,189,248,0.3)",
  },
  marketing: {
    fg: "text-amber-200",
    bg: "rgba(251,191,36,0.12)",
    border: "rgba(251,191,36,0.3)",
  },
  research: {
    fg: "text-violet-200",
    bg: "rgba(167,139,250,0.12)",
    border: "rgba(167,139,250,0.3)",
  },
  analysis: {
    fg: "text-cyan-200",
    bg: "rgba(34,211,238,0.12)",
    border: "rgba(34,211,238,0.3)",
  },
};

function categoryLabel(id: PromptCategory): string {
  return (
    PROMPT_CATEGORIES.find((c) => c.id === id)?.label ?? "General"
  );
}

// Mock prompts are defined without usage-tracking, favorite, or public-share
// fields, then mapped to full Prompt records below. They have no DB row, so
// usageCount=0 / lastUsedAt=null / isFavorite=false / isPublic=false make
// them sort to the bottom of usage- and favorite-based sorts and stay out
// of the share UI.
type MockPrompt = Omit<
  Prompt,
  "usageCount" | "lastUsedAt" | "isFavorite" | "isPublic" | "createdAt"
>;

const MOCK_PROMPTS_RAW: MockPrompt[] = [
  {
    id: "code-review",
    category: "coding",
    title: "Senior code review",
    description:
      "Architecture-grade review of your diff with severity levels and concrete suggestions.",
    content: `You are a senior staff engineer with 15 years of experience.
Review the following diff and respond with a numbered list of findings,
each tagged CRITICAL / HIGH / MEDIUM / LOW / NIT.

For each finding include:
- File and line numbers
- A one-sentence summary of the issue
- A concrete suggested fix

Then end with an overall verdict: APPROVE / REQUEST CHANGES / BLOCK.`,
  },
  {
    id: "bug-hunt",
    category: "coding",
    title: "Bug hunt",
    description:
      "Read a stack trace and codebase context, then propose the most likely root cause.",
    content: `You are debugging a production incident.
Given the stack trace below and the relevant source files, identify:
1. The most likely root cause (be specific — file, function, line).
2. Three alternate hypotheses ranked by probability.
3. The minimum diff needed to fix the root cause.
4. A regression test that would have caught this bug.`,
  },
  {
    id: "refactor",
    category: "coding",
    title: "Refactor for clarity",
    description:
      "Tighten naming, reduce nesting, and split functions while preserving behavior.",
    content: `Refactor the following code with these constraints:
- Behavior must be byte-identical (no API or output changes).
- Reduce nesting depth (prefer early returns).
- Rename ambiguous identifiers.
- Split functions over 30 lines.
- Add a brief docstring to every exported symbol.

Return the refactored code in a single fenced block, then a short bullet
list explaining what you changed and why.`,
  },
  {
    id: "explain-code",
    category: "coding",
    title: "Explain this code",
    description:
      "Walk through unfamiliar code line-by-line, highlighting non-obvious behavior.",
    content: `Explain the code below to a competent engineer who has never
seen this codebase. Structure your explanation as:

1. One-sentence summary of what the code does.
2. Inputs, outputs, and side effects.
3. Line-by-line walkthrough of any non-obvious sections.
4. A list of edge cases the code handles (and any it does NOT).`,
  },
  {
    id: "sql-query-builder",
    category: "analysis",
    title: "Write a SQL query",
    description:
      "Translate a natural-language analytics question into a portable SQL query.",
    content: `You are a senior data engineer. Given the schema and the
question below, return:

1. A single SQL query that answers the question. Use ANSI SQL where possible.
2. A short explanation of any assumptions you made about the schema.
3. One alternative query optimized for very large tables (with index hints
   or window-function tricks where appropriate).`,
  },
  {
    id: "shell-one-liner",
    category: "coding",
    title: "Shell one-liner",
    description:
      "Compose a portable bash one-liner for ad-hoc data wrangling tasks.",
    content: `Compose a single bash one-liner that solves the task below.
Constraints:
- Must be portable across macOS bash 3.2 and modern Linux bash 5.x.
- Prefer POSIX utilities (awk, sed, grep, cut, sort, uniq) over GNU-only flags.
- Quote everything that touches user input.

After the one-liner, include a 2-line comment explaining what each pipe stage does.`,
  },
];

const MOCK_PROMPTS: Prompt[] = MOCK_PROMPTS_RAW.map((p) => ({
  ...p,
  usageCount: 0,
  lastUsedAt: null,
  isFavorite: false,
  isPublic: false,
  createdAt: 0,
}));

export default function PromptsPage() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const userPrompts = useUserPrompts();

  // Edit dialog state. Lifted to the page level so it survives switching
  // between the list and detail views without the dialog unmounting.
  const [editDialog, setEditDialog] = useState<{
    open: boolean;
    prompt: UserPrompt | null;
  }>({ open: false, prompt: null });

  // User-saved prompts come first (newest at the top from the hook), then the
  // curated mock set. We tag user ones so the UI can show a "Saved" badge and
  // the detail view can offer Edit / Delete actions. Usage stats flow through
  // unchanged so the list cards and detail view can render them.
  const allPrompts: Prompt[] = useMemo(() => {
    const mine: Prompt[] = userPrompts.map((p) => ({
      id: p.id,
      title: p.title,
      description: p.description,
      content: p.content,
      category: p.category,
      isUser: true,
      usageCount: p.usageCount,
      lastUsedAt: p.lastUsedAt,
      isFavorite: p.isFavorite,
      isPublic: p.isPublic,
      createdAt: p.createdAt,
    }));
    return [...mine, ...MOCK_PROMPTS];
  }, [userPrompts]);

  // Favorites count powers the toggle's badge. Only user prompts can be
  // favorited (mock prompts have no DB row to persist the flag).
  const favoritesCount = useMemo(
    () => allPrompts.filter((p) => p.isFavorite).length,
    [allPrompts],
  );

  // Counts per category across the *full* set, used to label the filter
  // dropdown options. Computed once per allPrompts change, not per render.
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: allPrompts.length };
    for (const c of PROMPT_CATEGORIES) counts[c.id] = 0;
    for (const p of allPrompts) {
      counts[p.category] = (counts[p.category] ?? 0) + 1;
    }
    return counts;
  }, [allPrompts]);

  const selected =
    selectedId !== null
      ? allPrompts.find((p) => p.id === selectedId) ?? null
      : null;

  // Open the edit dialog for the currently selected user prompt. We look the
  // UserPrompt up by id from the live `userPrompts` array (rather than passing
  // the merged Prompt down) so updates from the dialog stay in sync.
  const handleEdit = (id: string) => {
    const target = userPrompts.find((p) => p.id === id);
    if (!target) return;
    setEditDialog({ open: true, prompt: target });
  };

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const filtered = allPrompts.filter((p) => {
      if (favoritesOnly && !p.isFavorite) return false;
      if (categoryFilter !== "all" && p.category !== categoryFilter)
        return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !p.description.toLowerCase().includes(q)
      )
        return false;
      return true;
    });

    // Sort applied after filter. We never mutate `allPrompts` — copy first.
    // For "newest" the historical order (user prompts newest-first, mock at
    // the bottom) is preserved by skipping the secondary sort.
    let sorted: Prompt[];
    if (sortMode === "newest") {
      sorted = filtered;
    } else if (sortMode === "most-used") {
      // Highest usage first; tie-break by most-recent createdAt so newer
      // saves rank above older ones with the same count. Mock prompts
      // (count 0, createdAt 0) end up last as expected.
      sorted = [...filtered].sort(
        (a, b) =>
          b.usageCount - a.usageCount || b.createdAt - a.createdAt,
      );
    } else {
      // "recently-used": most recent lastUsedAt first; null/never-used
      // fall to the bottom and sort among themselves by createdAt desc.
      sorted = [...filtered].sort((a, b) => {
        const aTs = a.lastUsedAt ?? -Infinity;
        const bTs = b.lastUsedAt ?? -Infinity;
        return bTs - aTs || b.createdAt - a.createdAt;
      });
    }

    // Favorites always bubble to the top, regardless of sort mode. We use a
    // STABLE secondary sort (Array.prototype.sort is stable since ES2019), so
    // within each group (favorites / non-favorites) the underlying sort order
    // is preserved. Skipped when filtering to favorites-only — every visible
    // row would already be a favorite. Also skipped if there are no favorites
    // at all so we don't burn cycles on a no-op pass.
    if (favoritesOnly || sorted.every((p) => !p.isFavorite)) return sorted;
    return [...sorted].sort(
      (a, b) => Number(b.isFavorite) - Number(a.isFavorite),
    );
  }, [allPrompts, q, categoryFilter, sortMode, favoritesOnly]);

  // Decide which view to render. If the user navigates to a user-prompt that
  // then gets deleted, fall back cleanly to the list.
  let view: React.ReactNode;
  if (selectedId !== null && !selected) {
    view = (
      <PromptList
        prompts={visible}
        query={query}
        onQueryChange={setQuery}
        categoryFilter={categoryFilter}
        onCategoryFilterChange={setCategoryFilter}
        categoryCounts={categoryCounts}
        sortMode={sortMode}
        onSortModeChange={setSortMode}
        favoritesOnly={favoritesOnly}
        onFavoritesOnlyChange={setFavoritesOnly}
        favoritesCount={favoritesCount}
        onOpen={setSelectedId}
      />
    );
  } else if (selected) {
    view = (
      <PromptDetail
        prompt={selected}
        onBack={() => setSelectedId(null)}
        onEdit={selected.isUser ? () => handleEdit(selected.id) : undefined}
      />
    );
  } else {
    view = (
      <PromptList
        prompts={visible}
        query={query}
        onQueryChange={setQuery}
        categoryFilter={categoryFilter}
        onCategoryFilterChange={setCategoryFilter}
        categoryCounts={categoryCounts}
        sortMode={sortMode}
        onSortModeChange={setSortMode}
        favoritesOnly={favoritesOnly}
        onFavoritesOnlyChange={setFavoritesOnly}
        favoritesCount={favoritesCount}
        onOpen={setSelectedId}
      />
    );
  }

  return (
    <>
      {view}
      <SaveAsPromptDialog
        open={editDialog.open}
        onOpenChange={(open) =>
          // Clear the editing target when the dialog closes so we don't hold
          // a stale reference if the user opens Edit on a different prompt next.
          setEditDialog(open ? (s) => ({ ...s, open }) : { open: false, prompt: null })
        }
        editingPrompt={editDialog.prompt}
      />
    </>
  );
}

// ── Reusable category badge ─────────────────────────────────────────────────

function CategoryBadge({
  category,
  testId,
}: {
  category: PromptCategory;
  testId?: string;
}) {
  const style = CATEGORY_STYLES[category] ?? CATEGORY_STYLES[DEFAULT_CATEGORY];
  return (
    <span
      className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${style.fg}`}
      style={{ background: style.bg, border: `1px solid ${style.border}` }}
      data-testid={testId ?? `badge-category-${category}`}
    >
      <Tag className="w-2.5 h-2.5" aria-hidden="true" />
      {categoryLabel(category)}
    </span>
  );
}

// ── List view ────────────────────────────────────────────────────────────────

function PromptList({
  prompts,
  query,
  onQueryChange,
  categoryFilter,
  onCategoryFilterChange,
  categoryCounts,
  sortMode,
  onSortModeChange,
  favoritesOnly,
  onFavoritesOnlyChange,
  favoritesCount,
  onOpen,
}: {
  prompts: Prompt[];
  query: string;
  onQueryChange: (q: string) => void;
  categoryFilter: CategoryFilter;
  onCategoryFilterChange: (next: CategoryFilter) => void;
  categoryCounts: Record<string, number>;
  sortMode: SortMode;
  onSortModeChange: (next: SortMode) => void;
  favoritesOnly: boolean;
  onFavoritesOnlyChange: (next: boolean) => void;
  favoritesCount: number;
  onOpen: (id: string) => void;
}) {
  return (
    <PageShell>
      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-2 text-pink-300/80">
          <Sparkles className="w-4 h-4" />
          <span className="text-xs font-semibold uppercase tracking-wide">
            Prompt library
          </span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">
          Saved prompts
        </h1>
        <p className="text-sm text-white/55 max-w-xl">
          A small collection of reusable prompts. Click one to open the full
          view and copy it to your clipboard.
        </p>
      </header>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[12rem] max-w-md">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/30"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search prompts…"
            aria-label="Search prompts"
            className="w-full pl-9 pr-3 py-2 rounded-xl text-sm text-white/90 placeholder-white/30 outline-none transition-colors"
            style={{
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.08)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
            }}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = "rgba(236,72,153,0.45)";
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = "rgba(255,255,255,0.08)";
            }}
            data-testid="input-prompt-search"
          />
        </div>

        <div className="relative">
          <Tag
            className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/40 pointer-events-none"
            aria-hidden="true"
          />
          <select
            value={categoryFilter}
            onChange={(e) =>
              onCategoryFilterChange(e.target.value as CategoryFilter)
            }
            aria-label="Filter prompts by category"
            className="pl-8 pr-3 py-2 rounded-xl text-sm text-white/90 outline-none transition-colors cursor-pointer"
            style={{
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.08)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
            }}
            data-testid="select-prompt-category-filter"
          >
            <option
              value="all"
              className="bg-[hsl(240_15%_10%)] text-white"
            >
              All categories ({categoryCounts.all ?? 0})
            </option>
            {PROMPT_CATEGORIES.map((c) => (
              <option
                key={c.id}
                value={c.id}
                className="bg-[hsl(240_15%_10%)] text-white"
              >
                {c.label} ({categoryCounts[c.id] ?? 0})
              </option>
            ))}
          </select>
        </div>

        <div className="relative">
          <ArrowUpDown
            className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/40 pointer-events-none"
            aria-hidden="true"
          />
          <select
            value={sortMode}
            onChange={(e) => onSortModeChange(e.target.value as SortMode)}
            aria-label="Sort prompts"
            className="pl-8 pr-3 py-2 rounded-xl text-sm text-white/90 outline-none transition-colors cursor-pointer"
            style={{
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.08)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
            }}
            data-testid="select-prompt-sort"
          >
            {SORT_OPTIONS.map((o) => (
              <option
                key={o.id}
                value={o.id}
                className="bg-[hsl(240_15%_10%)] text-white"
              >
                {o.label}
              </option>
            ))}
          </select>
        </div>

        {/*
          Favorites toggle. Pressed state matches the filled-star treatment
          on the cards so the visual language stays consistent. aria-pressed
          gives screen readers the on/off semantics that a button-as-toggle
          needs.
        */}
        <button
          type="button"
          onClick={() => onFavoritesOnlyChange(!favoritesOnly)}
          aria-pressed={favoritesOnly}
          aria-label={
            favoritesOnly ? "Show all prompts" : "Show only favorites"
          }
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm transition-colors"
          style={
            favoritesOnly
              ? {
                  background: "rgba(251,191,36,0.14)",
                  border: "1px solid rgba(251,191,36,0.45)",
                  color: "rgb(253,224,71)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.06)",
                }
              : {
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  color: "rgba(255,255,255,0.75)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
                }
          }
          data-testid="button-favorites-filter"
        >
          <Star
            className="w-3.5 h-3.5"
            aria-hidden="true"
            fill={favoritesOnly ? "currentColor" : "none"}
            strokeWidth={2}
          />
          Favorites ({favoritesCount})
        </button>
      </div>

      {prompts.length === 0 ? (
        <p
          className="text-sm text-white/40 italic py-12 text-center"
          data-testid="text-prompts-empty"
        >
          {favoritesOnly
            ? "No favorite prompts yet. Tap the star on a card to pin it."
            : query
              ? `No prompts match “${query}”${
                  categoryFilter !== "all"
                    ? ` in ${categoryLabel(categoryFilter as PromptCategory)}`
                    : ""
                }.`
              : categoryFilter !== "all"
                ? `No prompts in ${categoryLabel(
                    categoryFilter as PromptCategory,
                  )} yet.`
                : "No prompts yet."}
        </p>
      ) : (
        <ul
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
          data-testid="list-prompts"
        >
          {prompts.map((p) => (
            <li key={p.id}>
              <PromptListItem prompt={p} onOpen={() => onOpen(p.id)} />
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

function PromptListItem({
  prompt,
  onOpen,
}: {
  prompt: Prompt;
  onOpen: () => void;
}) {
  // The star button must NOT be nested inside the card button (HTML doesn't
  // allow nested <button>s and would silently strip the inner one). We render
  // both as siblings inside a relative wrapper; the star sits absolutely in
  // the top-right corner. Padding-right on the card title row leaves room
  // for the star so badges never collide with it.
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onOpen}
        data-testid={`button-prompt-${prompt.id}`}
        className="w-full text-left rounded-2xl p-4 flex flex-col gap-2 transition-all hover:brightness-110 hover:-translate-y-[1px] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-400/60"
        style={{
          background: "rgba(255,255,255,0.035)",
          border: "1px solid rgba(255,255,255,0.08)",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
        }}
      >
        <div className="flex items-center gap-2 flex-wrap text-pink-300 pr-9">
          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="text-[11px] font-semibold uppercase tracking-wide text-pink-300/80">
            Prompt
          </span>
          <CategoryBadge
            category={prompt.category}
            testId={`badge-category-card-${prompt.id}`}
          />
          {prompt.isUser && (
            <span
              className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-violet-300/90 px-1.5 py-0.5 rounded"
              style={{
                background: "rgba(167,139,250,0.12)",
                border: "1px solid rgba(167,139,250,0.25)",
              }}
              data-testid={`badge-saved-${prompt.id}`}
            >
              <Bookmark className="w-2.5 h-2.5" aria-hidden="true" />
              Saved
            </span>
          )}
        </div>
        <h3 className="text-base font-semibold text-white leading-tight">
          {prompt.title}
        </h3>
        <p className="text-xs text-white/55 leading-relaxed line-clamp-3">
          {prompt.description || (prompt.isUser ? "Saved from chat" : "")}
        </p>
        {prompt.isUser && prompt.usageCount > 0 && (
          <div
            className="mt-1 flex items-center gap-1.5 text-[11px] text-white/45"
            data-testid={`usage-stats-card-${prompt.id}`}
          >
            <Activity
              className="w-3 h-3 text-pink-300/70"
              aria-hidden="true"
            />
            <span>
              Used {prompt.usageCount} time{prompt.usageCount === 1 ? "" : "s"}
              {prompt.lastUsedAt
                ? ` · Last used ${formatRelativeTime(prompt.lastUsedAt)}`
                : ""}
            </span>
          </div>
        )}
      </button>

      {/*
        Star toggle. Only meaningful for user-saved prompts (mock prompts
        have no DB row to persist the flag). Sibling of the card button so
        clicking the star never bubbles into "open detail". Optimistic — the
        cache flip happens before the server replies.
      */}
      {prompt.isUser && (
        <button
          type="button"
          onClick={() => setPromptFavorite(prompt.id, !prompt.isFavorite)}
          aria-pressed={prompt.isFavorite}
          aria-label={
            prompt.isFavorite ? "Unpin from favorites" : "Pin to favorites"
          }
          title={
            prompt.isFavorite ? "Unpin from favorites" : "Pin to favorites"
          }
          data-testid={`button-favorite-card-${prompt.id}`}
          className="absolute top-2.5 right-2.5 inline-flex items-center justify-center w-7 h-7 rounded-lg transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60"
        >
          <Star
            className={`w-4 h-4 ${
              prompt.isFavorite ? "text-amber-300" : "text-white/35"
            }`}
            aria-hidden="true"
            fill={prompt.isFavorite ? "currentColor" : "none"}
            strokeWidth={2}
          />
        </button>
      )}
    </div>
  );
}

// ── Detail view ──────────────────────────────────────────────────────────────

function PromptDetail({
  prompt,
  onBack,
  onEdit,
}: {
  prompt: Prompt;
  onBack: () => void;
  /** Only provided for user-saved prompts. */
  onEdit?: () => void;
}) {
  const [, setLocation] = useLocation();

  // Hand the prompt off to the chat input via a URL query param.
  // WelcomeScreen reads `?prompt=…` on mount, sets the input, and
  // strips the param. We only pre-fill — we never auto-send.
  //
  // For user-saved prompts, fire a usage-tracking ping in the background.
  // It's intentionally fire-and-forget — navigation is never blocked, and
  // network failures are swallowed so the UX stays snappy.
  const handleSendToChat = () => {
    if (prompt.isUser) recordPromptUsage(prompt.id);
    setLocation(`/?prompt=${encodeURIComponent(prompt.content)}`);
  };

  return (
    <PageShell>
      <button
        type="button"
        onClick={onBack}
        className="self-start inline-flex items-center gap-1.5 text-xs text-white/55 hover:text-white/85 transition-colors"
        data-testid="button-prompt-back"
      >
        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
        Back to library
      </button>

      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-2 flex-wrap text-pink-300/80">
          <FileText className="w-4 h-4" />
          <span className="text-xs font-semibold uppercase tracking-wide">
            Prompt
          </span>
          <CategoryBadge
            category={prompt.category}
            testId={`badge-category-detail-${prompt.id}`}
          />
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">
          {prompt.title}
        </h1>
        <p className="text-sm text-white/55 max-w-2xl leading-relaxed">
          {prompt.description}
        </p>
        {prompt.isUser && (
          <div
            className="mt-1 flex items-center gap-1.5 text-xs text-white/55"
            data-testid={`usage-stats-detail-${prompt.id}`}
          >
            <Activity
              className="w-3.5 h-3.5 text-pink-300/70"
              aria-hidden="true"
            />
            <span>
              {prompt.usageCount === 0
                ? "Not used yet"
                : `Used ${prompt.usageCount} time${
                    prompt.usageCount === 1 ? "" : "s"
                  }`}
              {prompt.lastUsedAt
                ? ` · Last used ${formatRelativeTime(prompt.lastUsedAt)}`
                : ""}
            </span>
          </div>
        )}
      </header>

      <div className="flex items-center gap-3 flex-wrap">
        <button
          type="button"
          onClick={handleSendToChat}
          data-testid="button-send-to-chat"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-all hover:brightness-110 active:scale-[0.98]"
          style={{
            background: "linear-gradient(135deg, #db2777, #ec4899)",
            border: "1px solid rgba(236,72,153,0.4)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(219,39,119,0.3)",
          }}
        >
          <Send className="w-3.5 h-3.5" aria-hidden="true" />
          Send to Chat
        </button>
        {prompt.isUser && (
          <button
            type="button"
            onClick={() => setPromptFavorite(prompt.id, !prompt.isFavorite)}
            aria-pressed={prompt.isFavorite}
            data-testid="button-favorite-detail"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors"
            style={
              prompt.isFavorite
                ? {
                    background: "rgba(251,191,36,0.14)",
                    border: "1px solid rgba(251,191,36,0.45)",
                    color: "rgb(253,224,71)",
                  }
                : {
                    border: "1px solid rgba(255,255,255,0.12)",
                    color: "rgba(255,255,255,0.75)",
                  }
            }
          >
            <Star
              className="w-3.5 h-3.5"
              aria-hidden="true"
              fill={prompt.isFavorite ? "currentColor" : "none"}
              strokeWidth={2}
            />
            {prompt.isFavorite ? "Favorited" : "Favorite"}
          </button>
        )}
        {prompt.isUser && (
          <button
            type="button"
            onClick={() => setPromptPublic(prompt.id, !prompt.isPublic)}
            aria-pressed={prompt.isPublic}
            data-testid="button-share-detail"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors"
            style={
              prompt.isPublic
                ? {
                    background: "rgba(56,189,248,0.14)",
                    border: "1px solid rgba(56,189,248,0.45)",
                    color: "rgb(125,211,252)",
                  }
                : {
                    border: "1px solid rgba(255,255,255,0.12)",
                    color: "rgba(255,255,255,0.75)",
                  }
            }
          >
            {prompt.isPublic ? (
              <Globe2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {prompt.isPublic ? "Shared" : "Share"}
          </button>
        )}
        {prompt.isUser && onEdit && (
          <button
            type="button"
            onClick={onEdit}
            data-testid="button-edit-prompt"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-white/75 hover:text-white hover:bg-white/[0.06] transition-colors"
            style={{
              border: "1px solid rgba(255,255,255,0.12)",
            }}
          >
            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
            Edit
          </button>
        )}
        {prompt.isUser && (
          <button
            type="button"
            onClick={async () => {
              if (
                !window.confirm(
                  `Delete "${prompt.title}" from your saved prompts?\n\nThis can't be undone.`,
                )
              ) {
                return;
              }
              try {
                await removeUserPrompt(prompt.id);
                onBack();
              } catch (e) {
                window.alert(
                  e instanceof Error
                    ? e.message
                    : "Couldn't delete the prompt. Please try again.",
                );
              }
            }}
            data-testid="button-delete-prompt"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-red-300/85 hover:text-red-200 hover:bg-red-500/10 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Delete
          </button>
        )}
        <p className="text-[11px] text-white/40">
          We'll drop this prompt into the chat input — you can edit it before sending.
        </p>
      </div>

      {prompt.isUser && prompt.isPublic && <ShareUrlRow id={prompt.id} />}

      <PromptCard
        code={prompt.content}
        title={prompt.title}
        maxHeight={520}
      />
    </PageShell>
  );
}

// ── Share URL row ────────────────────────────────────────────────────────────

/**
 * Inline panel under the action row that surfaces the shareable URL when a
 * prompt is public, with a one-click Copy button. Only rendered for the
 * owner (gated by `prompt.isUser` at the call site).
 *
 * The URL is built off `document.baseURI` so it respects this artifact's
 * BASE_URL (the workspace mounts artifacts at unique path prefixes). That
 * gives an absolute URL with the correct origin + base path, no manual
 * `window.location.origin` concatenation.
 */
function ShareUrlRow({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const url = new URL(`prompts/${id}/public`, document.baseURI).toString();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can fail on insecure origins or older browsers. Surface
      // a minimal alert so the user knows; they can still long-press the
      // input to copy by hand.
      window.alert("Couldn't copy automatically. Select the link and copy.");
    }
  };

  return (
    <div
      className="flex items-center gap-2 rounded-xl px-3 py-2"
      style={{
        background: "rgba(56,189,248,0.06)",
        border: "1px solid rgba(56,189,248,0.20)",
      }}
      data-testid="share-url-row"
    >
      <Globe2
        className="w-3.5 h-3.5 text-sky-300 shrink-0"
        aria-hidden="true"
      />
      <input
        type="text"
        readOnly
        value={url}
        onFocus={(e) => e.currentTarget.select()}
        aria-label="Public share link"
        data-testid="input-share-url"
        className="flex-1 min-w-0 bg-transparent text-xs text-sky-100/90 outline-none"
      />
      <button
        type="button"
        onClick={handleCopy}
        data-testid="button-copy-share-url"
        aria-label={copied ? "Link copied" : "Copy share link"}
        title={copied ? "Copied" : "Copy link"}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-sky-200 hover:text-white hover:bg-sky-400/10 transition-colors"
      >
        {copied ? (
          <Check className="w-3 h-3" aria-hidden="true" />
        ) : (
          <Copy className="w-3 h-3" aria-hidden="true" />
        )}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

// ── Shared shell ─────────────────────────────────────────────────────────────

function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="min-h-dvh w-full"
      style={{ background: "hsl(240 15% 5%)" }}
      data-testid="page-prompts"
    >
      <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 py-6 sm:py-10 flex flex-col gap-6">
        <Link
          href="/"
          className="self-start text-xs text-white/35 hover:text-white/70 transition-colors"
        >
          ← Pit AI
        </Link>
        {children}
      </div>
    </div>
  );
}

import { useState } from "react";
import { Link, useLocation } from "wouter";
import {
  LayoutDashboard, Cpu, Bot, Settings2, Users, FileText,
  Terminal, LogOut, Menu, X, ChevronRight, Home,
} from "lucide-react";
import type { AdminMe } from "@/lib/admin-api";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/admin2", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin2/providers", label: "Providers", icon: Cpu },
  { href: "/admin2/chatbots", label: "Chatbots", icon: Bot },
  { href: "/admin2/settings", label: "Settings", icon: Settings2 },
  { href: "/admin2/admin-users", label: "Admin Users", icon: Users },
  { href: "/admin2/logs", label: "Logs", icon: FileText },
  { href: "/admin2/test-console", label: "Test Console", icon: Terminal },
];

const ROLE_COLORS: Record<string, string> = {
  superadmin: "text-amber-400 bg-amber-500/10 border-amber-500/30",
  editor: "text-blue-400 bg-blue-500/10 border-blue-500/30",
  viewer: "text-white/50 bg-white/5 border-white/10",
};

interface Props {
  me: AdminMe;
  children: React.ReactNode;
}

export function AdminLayout({ me, children }: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loc] = useLocation();
  const { logout } = useAuth();

  const SidebarContent = () => (
    <nav className="flex flex-col h-full">
      <div className="flex items-center gap-2.5 px-4 py-4 border-b border-white/[0.06]">
        <div
          className="w-7 h-7 rounded-lg flex items-center justify-center text-violet-300"
          style={{ background: "rgba(139,92,246,0.18)", border: "1px solid rgba(139,92,246,0.3)" }}
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </div>
        <span className="text-sm font-semibold text-white tracking-tight">Admin Panel</span>
      </div>

      <div className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = href === "/admin2" ? loc === "/admin2" : loc.startsWith(href);
          return (
            <Link key={href} href={href} onClick={() => setSidebarOpen(false)}>
              <a
                className={cn(
                  "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-all",
                  active
                    ? "bg-violet-600/20 text-violet-300 border border-violet-500/30"
                    : "text-white/60 hover:text-white hover:bg-white/[0.05] border border-transparent"
                )}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </a>
            </Link>
          );
        })}
      </div>

      <div className="border-t border-white/[0.06] p-3 space-y-2">
        <div className="px-2 py-1.5">
          <p className="text-xs text-white/40 truncate mb-0.5">{me.email}</p>
          <span className={cn(
            "inline-flex text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border",
            ROLE_COLORS[me.role] ?? "text-white/40 bg-white/5 border-white/10"
          )}>
            {me.role}
          </span>
        </div>
        <button
          onClick={async () => { await logout(); window.location.href = "/"; }}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-red-400/80 hover:text-red-400 hover:bg-red-500/10 border border-transparent transition-all"
        >
          <LogOut className="w-4 h-4" />
          <span>Log out</span>
        </button>
      </div>
    </nav>
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden" style={{ background: "hsl(240 15% 5%)" }}>
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Desktop sidebar */}
      <aside
        className="hidden md:flex flex-col w-52 shrink-0 border-r border-white/[0.06] z-10"
        style={{ background: "rgba(15,15,22,0.95)" }}
      >
        <SidebarContent />
      </aside>

      {/* Mobile sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-60 flex flex-col border-r border-white/[0.06] transition-transform duration-200 md:hidden",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
        style={{ background: "rgba(15,15,22,0.98)" }}
      >
        <button
          onClick={() => setSidebarOpen(false)}
          className="absolute top-3 right-3 text-white/40 hover:text-white p-1"
        >
          <X className="w-4 h-4" />
        </button>
        <SidebarContent />
      </aside>

      {/* Main content */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {/* Topbar */}
        <header
          className="flex items-center gap-3 px-4 h-12 shrink-0 border-b border-white/[0.06]"
          style={{ background: "rgba(15,15,22,0.9)" }}
        >
          <button
            className="md:hidden text-white/50 hover:text-white"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu className="w-5 h-5" />
          </button>
          {/* breadcrumb */}
          <div className="hidden md:flex items-center gap-1.5 text-xs text-white/30">
            <Home className="w-3 h-3" />
            <ChevronRight className="w-3 h-3 opacity-40" />
            <span className="text-white/50">Admin</span>
            <ChevronRight className="w-3 h-3 opacity-40" />
            <span className="text-violet-400/90">
              {NAV.find(n => n.href === "/admin2" ? loc === "/admin2" : loc.startsWith(n.href))?.label ?? "Dashboard"}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span className="text-xs text-white/30 hidden sm:block truncate max-w-[200px]">{me.email}</span>
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

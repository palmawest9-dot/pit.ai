import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as SonnerToaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Home from "@/pages/home";
import AdminPage from "@/pages/admin";
import StatsPage from "@/pages/stats";
import PromptsPage from "@/pages/prompts";
import PublicPromptPage from "@/pages/public-prompt";
import PublicPromptFeedPage from "@/pages/public-prompt-feed";
import MessagesPage from "@/pages/messages";
import DashboardPage from "@/pages/dashboard";
import KeysPage from "@/pages/keys";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { AuthModalProvider } from "@/lib/auth-modal-context";
import { AuthModal } from "@/components/auth-modal";
import { AdminGuard } from "@/components/admin2/AdminGuard";
import { AdminLayout } from "@/components/admin2/AdminLayout";
import AdminDashboard from "@/pages/admin2/index";
import ProvidersPage from "@/pages/admin2/providers";
import ChatbotsPage from "@/pages/admin2/chatbots";
import SettingsPage from "@/pages/admin2/settings";
import AdminUsersPage from "@/pages/admin2/admin-users";
import LogsPage from "@/pages/admin2/logs";
import TestConsolePage from "@/pages/admin2/test-console";
import type { AdminMe } from "@/lib/admin-api";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

function Admin2App() {
  return (
    <AdminGuard>
      {(me: AdminMe) => (
        <AdminLayout me={me}>
          <Switch>
            <Route path="/admin2/providers/new">{() => <ProvidersPage me={me} initialEditing="new" />}</Route>
            <Route path="/admin2/providers/:id">{(p: { id?: string }) => <ProvidersPage me={me} initialEditing={p.id} />}</Route>
            <Route path="/admin2/providers">{() => <ProvidersPage me={me} />}</Route>
            <Route path="/admin2/chatbots/new">{() => <ChatbotsPage me={me} initialEditing="new" />}</Route>
            <Route path="/admin2/chatbots/:id">{(p: { id?: string }) => <ChatbotsPage me={me} initialEditing={p.id} />}</Route>
            <Route path="/admin2/chatbots">{() => <ChatbotsPage me={me} />}</Route>
            <Route path="/admin2/settings" component={() => <SettingsPage me={me} />} />
            <Route path="/admin2/admin-users" component={() => <AdminUsersPage me={me} />} />
            <Route path="/admin2/logs" component={() => <LogsPage me={me} />} />
            <Route path="/admin2/test-console" component={() => <TestConsolePage me={me} />} />
            <Route component={() => <AdminDashboard me={me} />} />
          </Switch>
        </AdminLayout>
      )}
    </AdminGuard>
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/keys" component={KeysPage} />
      <Route path="/login" component={Home} />
      <Route path="/signup" component={Home} />
      <Route path="/c/:id" component={Home} />
      <Route path="/admin" component={AdminPage} />
      <Route path="/stats" component={StatsPage} />
      {/*
        Public read-only share routes. Both must be declared BEFORE the
        catch-all `/prompts` so the more specific paths win. Wouter's
        <Switch> uses the first match. The two `/prompts/public` routes
        are disjoint by segment count (`:id/public` requires three
        segments, `public` alone is two), so order between them doesn't
        matter — but list the feed first since it's the discovery surface.
      */}
      <Route path="/prompts/public" component={PublicPromptFeedPage} />
      <Route path="/prompts/:id/public">
        {(p: { id?: string }) => (
          <PublicPromptPage id={p.id ?? ""} />
        )}
      </Route>
      <Route path="/prompts" component={PromptsPage} />
      <Route path="/messages" component={MessagesPage} />
      <Route path="/dashboard" component={DashboardPage} />
      <Route path="/admin2" component={Admin2App} />
      <Route path="/admin2/:rest*" component={Admin2App} />
      <Route component={NotFound} />
    </Switch>
  );
}

function AuthGate() {
  const { status } = useAuth();

  if (status === "loading") {
    return (
      <div
        className="flex h-dvh w-full items-center justify-center"
        style={{ background: "hsl(240 15% 5%)" }}
      >
        <Loader2 className="w-6 h-6 animate-spin text-white/40" />
      </div>
    );
  }

  return <Router />;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <AuthModalProvider>
            <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
              <AuthGate />
            </WouterRouter>
            <AuthModal />
            <Toaster />
            <SonnerToaster />
          </AuthModalProvider>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

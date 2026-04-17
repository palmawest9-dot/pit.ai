import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Home from "@/pages/home";
import AdminPage from "@/pages/admin";
import StatsPage from "@/pages/stats";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { AuthModalProvider } from "@/lib/auth-modal-context";
import { AuthModal } from "@/components/auth-modal";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/login" component={Home} />
      <Route path="/signup" component={Home} />
      <Route path="/c/:id" component={Home} />
      <Route path="/admin" component={AdminPage} />
      <Route path="/stats" component={StatsPage} />
      <Route component={NotFound} />
    </Switch>
  );
}

function AuthGate() {
  const { status } = useAuth();

  // Only block on the very first auth check so we don't flash the wrong UI.
  // Guests (status === "unauthenticated") get the full app — sign-in is
  // gated per-action via the AuthModal.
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
          </AuthModalProvider>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

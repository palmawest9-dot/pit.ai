import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useAuthModal } from "@/lib/auth-modal-context";
import { AuthForm } from "@/components/auth-form";

export function AuthModal() {
  const { state, close, notifyAuthenticated } = useAuthModal();

  return (
    <Dialog open={state.open} onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="p-0 border-0 max-w-md w-[calc(100%-2rem)] sm:w-full bg-transparent shadow-none gap-0 z-[100]"
        style={{ background: "transparent" }}
      >
        <DialogTitle className="sr-only">Sign in to continue</DialogTitle>
        <DialogDescription className="sr-only">
          Sign in or create an account to continue your action.
        </DialogDescription>
        <AuthForm
          intro={state.intro}
          onSuccess={() => notifyAuthenticated()}
        />
      </DialogContent>
    </Dialog>
  );
}

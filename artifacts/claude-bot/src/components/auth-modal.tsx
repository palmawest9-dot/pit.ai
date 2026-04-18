import { useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { X } from "lucide-react";
import { useAuthModal } from "@/lib/auth-modal-context";
import { AuthForm } from "@/components/auth-form";

function ModalPortal({ children }: { children: React.ReactNode }) {
  return createPortal(children, document.body);
}

export function AuthModal() {
  const { state, close, notifyAuthenticated } = useAuthModal();

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" && state.open) close();
    },
    [state.open, close],
  );

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  useEffect(() => {
    if (state.open) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [state.open]);

  return (
    <ModalPortal>
      <AnimatePresence>
        {state.open && (
          <>
            {/* Backdrop */}
            <motion.div
              key="backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              onClick={close}
              className="fixed inset-0 z-[200]"
              style={{
                background: "rgba(6,5,14,0.80)",
                backdropFilter: "blur(10px)",
                WebkitBackdropFilter: "blur(10px)",
              }}
              aria-hidden
            />

            {/* Ambient light behind modal */}
            <motion.div
              key="glow"
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.35, ease: "easeOut" }}
              className="fixed z-[201] pointer-events-none"
              style={{
                top: "50%",
                left: "50%",
                transform: "translate(-50%, -50%)",
                width: "560px",
                height: "420px",
                background:
                  "radial-gradient(ellipse 70% 60% at 50% 50%, rgba(109,40,217,0.28), rgba(168,85,247,0.08) 55%, transparent 80%)",
                filter: "blur(30px)",
              }}
            />

            {/* Modal container — centers on desktop, bottom-anchored on tiny screens */}
            <div
              className="fixed inset-0 z-[202] flex items-center justify-center p-4 sm:p-6"
              role="dialog"
              aria-modal="true"
              aria-label="Sign in"
            >
              <motion.div
                key="modal"
                initial={{ opacity: 0, scale: 0.94, y: 18 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 12 }}
                transition={{
                  duration: 0.28,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="relative w-full max-w-sm"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Close button */}
                <button
                  onClick={close}
                  aria-label="Close"
                  className="absolute -top-3 -right-3 z-10 w-8 h-8 rounded-full flex items-center justify-center transition-all duration-150 hover:scale-110 active:scale-95"
                  style={{
                    background: "rgba(255,255,255,0.07)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    backdropFilter: "blur(8px)",
                    WebkitBackdropFilter: "blur(8px)",
                  }}
                >
                  <X className="w-3.5 h-3.5 text-white/60" />
                </button>

                <AuthForm
                  intro={state.intro}
                  onSuccess={() => notifyAuthenticated()}
                />
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>
    </ModalPortal>
  );
}

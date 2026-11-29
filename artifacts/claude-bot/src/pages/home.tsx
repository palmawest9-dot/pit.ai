import { useState } from "react";
import { useRoute } from "wouter";
import { Sidebar } from "@/components/sidebar";
import { ChatArea } from "@/components/chat-area";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

export default function Home() {
  const [match, params] = useRoute("/c/:id");
  const conversationId = match && params?.id ? parseInt(params.id) : null;
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 768);
  const isMobile = useIsMobile();

  // On a phone the drawer is an overlay. Keep the chat column out of the
  // accessibility tree and out of the paint while it is open, so its text
  // cannot sit underneath the drawer's rows.
  const chatHidden = sidebarOpen && isMobile;

  return (
    <div className="flex h-dvh w-full overflow-hidden" style={{ background: "hsl(240 15% 5%)" }}>
      {/* Mobile-only backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        currentConversationId={conversationId}
      />

      <div
        aria-hidden={chatHidden ? true : undefined}
        className={cn("flex min-h-0 min-w-0 flex-1 flex-col", chatHidden && "invisible")}
      >
        <ChatArea
          conversationId={conversationId}
          onOpenSidebar={() => setSidebarOpen(true)}
          sidebarOpen={sidebarOpen}
        />
      </div>
    </div>
  );
}

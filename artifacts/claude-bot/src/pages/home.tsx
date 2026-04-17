import { useState } from "react";
import { useRoute } from "wouter";
import { Sidebar } from "@/components/sidebar";
import { ChatArea } from "@/components/chat-area";

export default function Home() {
  const [match, params] = useRoute("/c/:id");
  const conversationId = match && params?.id ? parseInt(params.id) : null;
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 768);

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

      <ChatArea
        conversationId={conversationId}
        onOpenSidebar={() => setSidebarOpen((v) => !v)}
      />
    </div>
  );
}

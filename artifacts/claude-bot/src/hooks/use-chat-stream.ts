import React, { useState, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetAnthropicConversationQueryKey, getListAnthropicMessagesQueryKey } from "@workspace/api-client-react";
import type { AnthropicMessage } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";

export function useChatStream(conversationId: number | null) {
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamedContent, setStreamedContent] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const lastMessageRef = useRef("");
  const abortControllerRef = useRef<AbortController | null>(null);

  const stopStreaming = () => {
    abortControllerRef.current?.abort();
  };

  const sendMessage = async (content: string) => {
    if (!conversationId) return;

    lastMessageRef.current = content;
    setIsStreaming(true);
    setStreamedContent("");

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    // Optimistically insert the user's message so it shows up instantly,
    // before the assistant's stream begins. The post-stream invalidation
    // below will replace it with the canonical server copy.
    const messagesKey = getListAnthropicMessagesQueryKey(conversationId);
    await queryClient.cancelQueries({ queryKey: messagesKey });
    const optimistic: AnthropicMessage = {
      id: -Date.now(),
      conversationId,
      role: "user",
      content,
      stopped: false,
      createdAt: new Date().toISOString(),
    };
    queryClient.setQueryData<AnthropicMessage[]>(messagesKey, (old) => [
      ...(old ?? []),
      optimistic,
    ]);

    const showErrorToast = (description: string) => {
      toast({
        title: "Message failed",
        description,
        duration: 3000,
        action: React.createElement(
          ToastAction,
          {
            altText: "Retry",
            onClick: () => sendMessage(lastMessageRef.current),
          },
          "Retry"
        ),
      });
    };

    try {
      const response = await fetch(`/api/anthropic/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
        signal: abortController.signal,
      });

      if (!response.ok) throw new Error("Failed to send message");
      if (!response.body) throw new Error("No response body");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let accumulatedContent = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const events = chunk.split("\n\n");

        for (const event of events) {
          if (!event.trim()) continue;
          if (event.startsWith("data: ")) {
            const dataStr = event.slice(6);
            try {
              const data = JSON.parse(dataStr);
              if (data.done) {
                queryClient.invalidateQueries({
                  queryKey: getGetAnthropicConversationQueryKey(conversationId),
                });
                queryClient.invalidateQueries({
                  queryKey: getListAnthropicMessagesQueryKey(conversationId),
                });
                break;
              } else if (data.error) {
                showErrorToast(data.error);
                queryClient.invalidateQueries({
                  queryKey: getListAnthropicMessagesQueryKey(conversationId),
                });
                break;
              } else if (data.content) {
                accumulatedContent += data.content;
                setStreamedContent(accumulatedContent);
              }
            } catch (e) {
              // ignore parse errors for partial chunks
            }
          }
        }
      }
    } catch (error) {
      if (abortController.signal.aborted) {
        // User clicked Stop — reconcile with whatever the server saved
        // (a partial reply, or nothing if it hadn't persisted yet).
        queryClient.invalidateQueries({ queryKey: messagesKey });
        queryClient.invalidateQueries({
          queryKey: getGetAnthropicConversationQueryKey(conversationId),
        });
      } else {
        console.error(error);
        // Reconcile the optimistic user message with whatever the server actually
        // saved — it stays if persisted, drops if the request never landed.
        queryClient.invalidateQueries({ queryKey: messagesKey });
        showErrorToast("Failed to send message. Check your connection and try again.");
      }
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
      }
      setIsStreaming(false);
      setStreamedContent("");
    }
  };

  return { sendMessage, stopStreaming, isStreaming, streamedContent };
}

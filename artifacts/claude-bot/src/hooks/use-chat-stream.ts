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
  const lastMessageRef = useRef<{ content: string; file: File | null }>({ content: "", file: null });
  const abortControllerRef = useRef<AbortController | null>(null);

  const stopStreaming = () => {
    abortControllerRef.current?.abort();
  };

  const sendMessage = async (content: string, file: File | null = null) => {
    if (!conversationId) return;

    lastMessageRef.current = { content, file };
    setIsStreaming(true);
    setStreamedContent("");

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    // Optimistically insert the user's message so it shows up instantly
    const messagesKey = getListAnthropicMessagesQueryKey(conversationId);
    await queryClient.cancelQueries({ queryKey: messagesKey });

    // For image preview: create an object URL for the optimistic message
    let optimisticImageData: string | null = null;
    let optimisticImageMime: string | null = null;
    if (file && file.type.startsWith("image/")) {
      optimisticImageData = URL.createObjectURL(file);
      optimisticImageMime = file.type;
    }

    const optimistic: AnthropicMessage & { _isObjectUrl?: boolean } = {
      id: -Date.now(),
      conversationId,
      role: "user",
      content,
      stopped: false,
      imageData: optimisticImageData,
      imageMimeType: optimisticImageMime,
      _isObjectUrl: !!optimisticImageData,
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
            onClick: () => sendMessage(lastMessageRef.current.content, lastMessageRef.current.file),
          },
          "Retry"
        ),
      });
    };

    try {
      let body: BodyInit;
      let headers: Record<string, string> = {};

      if (file) {
        const fd = new FormData();
        fd.append("content", content);
        fd.append("file", file);
        body = fd;
        // Don't set Content-Type — browser sets it with boundary automatically
      } else {
        body = JSON.stringify({ content });
        headers["Content-Type"] = "application/json";
      }

      const response = await fetch(`/api/anthropic/conversations/${conversationId}/messages`, {
        method: "POST",
        headers,
        body,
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
        queryClient.invalidateQueries({ queryKey: messagesKey });
        queryClient.invalidateQueries({
          queryKey: getGetAnthropicConversationQueryKey(conversationId),
        });
      } else {
        console.error(error);
        queryClient.invalidateQueries({ queryKey: messagesKey });
        showErrorToast("Failed to send message. Check your connection and try again.");
      }
    } finally {
      // Revoke object URL to avoid memory leaks
      if (optimisticImageData) {
        URL.revokeObjectURL(optimisticImageData);
      }
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
      }
      setIsStreaming(false);
      setStreamedContent("");
    }
  };

  return { sendMessage, stopStreaming, isStreaming, streamedContent };
}

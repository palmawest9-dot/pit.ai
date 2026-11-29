import React, { useReducer, useRef, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAnthropicConversationQueryKey,
  getListAnthropicMessagesQueryKey,
} from "@workspace/api-client-react";
import type { AnthropicMessage } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { streamingStore } from "@/lib/streaming-store";

export function useChatStream(conversationId: number | null) {
  // useReducer-based forceUpdate so we re-render whenever the store notifies us.
  const [, forceUpdate] = useReducer((x: number) => x + 1, 0);

  const queryClient = useQueryClient();
  const { toast } = useToast();
  const lastMessageRef = useRef<{ content: string; file: File | null }>({
    content: "",
    file: null,
  });

  // Subscribe to this conversation's stream events.
  // On unmount or conversationId change, we UNSUBSCRIBE only — we never abort
  // the underlying fetch, so streams continue in the background.
  useEffect(() => {
    if (!conversationId) return;
    return streamingStore.subscribe(conversationId, forceUpdate);
  }, [conversationId]);

  // Derive display state from the store for THIS conversation only.
  const session = conversationId ? streamingStore.get(conversationId) : undefined;
  const isStreaming = session?.isStreaming ?? false;
  const streamedContent = session?.content ?? "";
  // streamingForConvId is kept for API compatibility with chat-area guards.
  const streamingForConvId: number | null = isStreaming ? conversationId : null;

  const stopStreaming = () => {
    if (conversationId) streamingStore.abort(conversationId);
  };

  const streamError = conversationId ? streamingStore.getError(conversationId) : undefined;

  const clearStreamError = () => {
    if (conversationId) streamingStore.clearError(conversationId);
  };

  const sendMessage = async (content: string, file: File | null = null) => {
    if (!conversationId) return;

    // Capture at call-time so async closures always reference the right conversation.
    const targetConvId = conversationId;

    lastMessageRef.current = { content, file };
    streamingStore.clearError(targetConvId);

    // Build optimistic user message so it shows immediately.
    const messagesKey = getListAnthropicMessagesQueryKey(targetConvId);
    await queryClient.cancelQueries({ queryKey: messagesKey });

    let optimisticImageData: string | null = null;
    let optimisticImageMime: string | null = null;
    if (file && file.type.startsWith("image/")) {
      optimisticImageData = URL.createObjectURL(file);
      optimisticImageMime = file.type;
    }

    const optimistic: AnthropicMessage & { _isObjectUrl?: boolean } = {
      id: -Date.now(),
      conversationId: targetConvId,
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
            onClick: () =>
              sendMessage(lastMessageRef.current.content, lastMessageRef.current.file),
          },
          "Retry"
        ),
      });
    };

    // Register the session in the store BEFORE fetching.
    // Any component watching targetConvId will immediately see isStreaming=true.
    const abortController = new AbortController();
    streamingStore.start(targetConvId, abortController);

    try {
      let body: BodyInit;
      let headers: Record<string, string> = {};

      if (file) {
        const fd = new FormData();
        fd.append("content", content);
        fd.append("file", file);
        body = fd;
      } else {
        body = JSON.stringify({ content });
        headers["Content-Type"] = "application/json";
      }

      const response = await fetch(
        `/api/anthropic/conversations/${targetConvId}/messages`,
        { method: "POST", headers, body, signal: abortController.signal }
      );

      if (!response.ok) throw new Error("Failed to send message");
      if (!response.body) throw new Error("No response body");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let accumulatedContent = "";
      // SSE events can be split across reads: keep the tail until its "\n\n".
      let buffer = "";

      const handleEvent = (event: string) => {
        if (!event.startsWith("data: ")) return;
        let data: { content?: string; done?: boolean; error?: string };
        try {
          data = JSON.parse(event.slice(6));
        } catch {
          return; // a keep-alive or partial line, not an event
        }
        if (data.done) {
          streamingStore.clearError(targetConvId);
          queryClient.invalidateQueries({
            queryKey: getGetAnthropicConversationQueryKey(targetConvId),
          });
          queryClient.invalidateQueries({
            queryKey: getListAnthropicMessagesQueryKey(targetConvId),
          });
          return;
        }
        if (data.error) {
          // Keep the reason on the message itself, not only in a flash toast.
          streamingStore.setError(targetConvId, data.error);
          showErrorToast(data.error);
          queryClient.invalidateQueries({
            queryKey: getListAnthropicMessagesQueryKey(targetConvId),
          });
          return;
        }
        if (data.content) {
          accumulatedContent += data.content;
          // Write content into the store; subscribers (any mounted component
          // watching this convId) will re-render automatically.
          streamingStore.append(targetConvId, accumulatedContent);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        let split = buffer.indexOf("\n\n");
        while (split !== -1) {
          handleEvent(buffer.slice(0, split));
          buffer = buffer.slice(split + 2);
          split = buffer.indexOf("\n\n");
        }
      }
    } catch (error) {
      if (abortController.signal.aborted) {
        // Stopped intentionally via Stop button — sync messages from server.
        queryClient.invalidateQueries({ queryKey: messagesKey });
        queryClient.invalidateQueries({
          queryKey: getGetAnthropicConversationQueryKey(targetConvId),
        });
      } else {
        console.error(error);
        queryClient.invalidateQueries({ queryKey: messagesKey });
        const reason =
          "Failed to send message. Check your connection and try again.";
        streamingStore.setError(targetConvId, reason);
        showErrorToast(reason);
      }
    } finally {
      if (optimisticImageData) URL.revokeObjectURL(optimisticImageData);
      // Always remove the session so the UI clears the streaming bubble.
      streamingStore.end(targetConvId);
    }
  };

  return {
    sendMessage,
    stopStreaming,
    isStreaming,
    streamedContent,
    streamingForConvId,
    streamError,
    clearStreamError,
  };
}

import googleTTS from "google-tts-api";

const HF_ENDPOINT =
  "https://router.huggingface.co/hf-inference/models/openai/whisper-large-v3";
const TTS_MAX_CHARS = 400;

export async function downloadTelegramFile(fileUrl: string): Promise<Buffer> {
  const response = await fetch(fileUrl);
  if (!response.ok) {
    throw new Error(`Failed to download Telegram file: ${response.status} ${response.statusText}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

export async function transcribeAudio(
  audioBuffer: Buffer,
  onColdStart?: () => Promise<void>
): Promise<string> {
  const hfToken = process.env.HF_API_TOKEN;
  if (!hfToken) {
    throw new Error("HF_API_TOKEN is not set");
  }

  async function attempt(): Promise<string> {
    const response = await fetch(HF_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${hfToken}`,
        "Content-Type": "audio/ogg",
      },
      body: audioBuffer,
    });

    if (response.status === 503) {
      const err = new Error("HF model loading (503)");
      (err as NodeJS.ErrnoException).code = "503";
      throw err;
    }

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`HF API error ${response.status}: ${body}`);
    }

    const json = (await response.json()) as { text?: string };
    return json.text?.trim() ?? "";
  }

  try {
    return await attempt();
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "503") {
      console.log("[VoiceService] HF model loading, retrying in 8s...");
      if (onColdStart) {
        await onColdStart().catch(() => {});
      }
      await new Promise((res) => setTimeout(res, 8000));
      return await attempt();
    }
    throw err;
  }
}

export async function synthesizeSpeech(text: string): Promise<Buffer | null> {
  const truncated = text.slice(0, TTS_MAX_CHARS);

  try {
    const audioUrls: { shortText: string; url: string }[] = googleTTS.getAllAudioUrls(truncated, {
      lang: "en",
      slow: false,
      host: "https://translate.google.com",
    });

    const chunks: Buffer[] = [];
    for (const { url } of audioUrls) {
      const response = await fetch(url);
      if (!response.ok) {
        console.error(`[VoiceService] TTS chunk fetch failed: ${response.status}`);
        return null;
      }
      const arrayBuffer = await response.arrayBuffer();
      chunks.push(Buffer.from(arrayBuffer));
    }

    return Buffer.concat(chunks);
  } catch (err) {
    console.error("[VoiceService] TTS synthesis failed:", err);
    return null;
  }
}

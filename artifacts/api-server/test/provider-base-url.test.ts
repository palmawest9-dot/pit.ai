import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { encryptKey } from "../src/lib/crypto.js";
import {
  openAiBaseUrlCandidates,
  withOpenAiBaseUrl,
  type KeyedProvider,
} from "../src/lib/provider-key.js";
import { servedModelsForRow, unlistedModelsForRow } from "../src/lib/model-availability.js";

// A live 404 against the bare origin is what a BYOK gateway answers; chat must
// walk the same spellings discovery does. These tests use a real local HTTP
// server instead of a mocked client, so the retry is proven end to end.

process.env.APP_ENCRYPTION_KEY ??= crypto.randomBytes(32).toString("hex");

function providerAt(baseUrl: string): KeyedProvider {
  return {
    id: 1,
    providerName: "openai",
    label: "OpenAI (GPT)",
    baseUrl,
    apiKeyEncrypted: encryptKey("test-key-not-a-real-credential"),
    apiKeyMasked: "****test",
    apiKeyEnvVar: null,
    models: [],
    defaultModel: null,
    isActive: true,
    tier: "unknown",
    notes: "",
    createdAt: new Date(),
    updatedAt: new Date(),
  } as KeyedProvider;
}

async function withServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  run: (base: string, hits: string[]) => Promise<void>
): Promise<void> {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url ?? "");
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`, hits);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("a bare gateway origin is tried as-is and with /v1", () => {
  assert.deepEqual(openAiBaseUrlCandidates(providerAt("https://api.xpiki.com/")), [
    "https://api.xpiki.com",
    "https://api.xpiki.com/v1",
  ]);
});

test("a base that already names its version is left alone", () => {
  assert.deepEqual(openAiBaseUrlCandidates(providerAt("https://api.openai.com/v1")), [
    "https://api.openai.com/v1",
  ]);
});

test("chat walks past a 404 on the bare path and answers from /v1", async () => {
  await withServer(
    (req, res) => {
      if (req.url !== "/v1/chat/completions") {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("404 page not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-test",
          object: "chat.completion",
          created: 0,
          model: "gpt-4o",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "GREEN LEAF" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        })
      );
    },
    async (base, hits) => {
      const reply = await withOpenAiBaseUrl(providerAt(base), (client) =>
        client.chat.completions.create({
          model: "gpt-4o",
          max_tokens: 16,
          messages: [{ role: "user", content: "say GREEN LEAF" }],
        })
      );
      assert.equal(reply.choices[0]?.message.content, "GREEN LEAF");
      assert.deepEqual(hits, ["/chat/completions", "/v1/chat/completions"]);
    }
  );
});

test("a rejected credential is surfaced immediately, not retried on another path", async () => {
  await withServer(
    (_req, res) => {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Incorrect API key provided" } }));
    },
    async (base, hits) => {
      await assert.rejects(
        withOpenAiBaseUrl(providerAt(base), (client) =>
          client.chat.completions.create({
            model: "gpt-4o",
            max_tokens: 16,
            messages: [{ role: "user", content: "hi" }],
          })
        ),
        /Incorrect API key /
      );
      assert.equal(hits.length, 1);
    }
  );
});

// The live xpiki key listed 16 ids and shipped 2 Claude ones. Offering the other
// four answered 400 "Model gpt-4o does not exist"; the fix is to offer only what
// the key lists now, while the key card names the rest so nothing is silent.
test("only the models the key lists now are served, and the rest are named", () => {
  const row = {
    providerName: "Anthropic",
    models: ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5", "claude-3-opus-20240229"],
  };
  const probe = {
    ok: true,
    listed: 2,
    usable: 2,
    models: ["claude-sonnet-4-6", "claude-haiku-4-5"],
  };
  assert.deepEqual(servedModelsForRow(row, probe), ["claude-sonnet-4-6", "claude-haiku-4-5"]);
  assert.deepEqual(unlistedModelsForRow(row, probe), ["claude-opus-4-6", "claude-3-opus-20240229"]);
});

// The live OpenAI row: HTTP 200, 16 ids listed, none of them an OpenAI model.
test("a key that lists only another brand's ids serves none of this row's", () => {
  const row = { providerName: "OpenAI", models: ["gpt-4o"] };
  const probe = { ok: true, listed: 16, usable: 0, models: [] };
  assert.deepEqual(servedModelsForRow(row, probe), []);
});

// Nothing has been probed yet: the saved list is what the person had.
test("without a probe the saved models are still served", () => {
  const row = { providerName: "Anthropic", models: ["claude-sonnet-4-6"] };
  assert.deepEqual(servedModelsForRow(row, null), ["claude-sonnet-4-6"]);
});

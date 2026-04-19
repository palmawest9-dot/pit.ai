import { eq } from "drizzle-orm";
import { db, users, userMemories } from "@workspace/db";
import {
  buildMemoryPrefix,
  clearMemory,
  extractAndUpdateMemory,
  getMemory,
  setMemory,
  setAutoMemoryEnabled,
} from "../src/services/memory-service.ts";

const TEST_EMAIL = "memory-e2e-test@local.invalid";

function log(name: string, ok: boolean, detail = "") {
  const tag = ok ? "PASS" : "FAIL";
  console.log(`[${tag}] ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

async function main() {
  let [user] = await db.select().from(users).where(eq(users.email, TEST_EMAIL));
  if (!user) {
    [user] = await db
      .insert(users)
      .values({
        email: TEST_EMAIL,
        passwordHash: "x",
        status: "active",
        approvedAt: new Date(),
      })
      .returning();
  }
  const userId = user.id;
  console.log(`Using test user id=${userId} (${user.email})\n`);

  try {
    await db.delete(userMemories).where(eq(userMemories.userId, userId));
    await setAutoMemoryEnabled(userId, true);
    await runTests(userId);
  } finally {
    console.log("\nCleanup");
    await db.delete(userMemories).where(eq(userMemories.userId, userId));
    await db.delete(users).where(eq(users.id, userId));
    console.log("  removed test user + memory row");
  }
}

async function runTests(userId: number) {
  console.log("Test 1 — extractor saves name + language from a real exchange");
  await extractAndUpdateMemory(
    userId,
    "Hi! My name is Rahim and please reply in Bangla from now on. I am building an AI chatbot platform on Replit.",
    "Nice to meet you, Rahim! I'll respond in Bangla going forward. Sounds like a fun project — happy to help with the chatbot.",
    "claude-sonnet-4-6",
  );
  let mem = await getMemory(userId);
  console.log("  stored memory:\n" + mem.split("\n").map((l) => "    " + l).join("\n"));
  const lower = mem.toLowerCase();
  log("  contains name:Rahim", lower.includes("rahim"));
  log("  contains language:Bangla", lower.includes("bangla"));

  console.log("\nTest 2 — buildMemoryPrefix produces a non-empty system-prompt block");
  const prefix = buildMemoryPrefix(mem);
  log(
    "  prefix non-empty + tagged",
    prefix.length > 0 && prefix.includes("[What I know about you]") && prefix.includes("Rahim"),
    `len=${prefix.length}`,
  );

  console.log(
    "\nTest 3 — same prefix prepended to any model's system prompt → memory survives provider switch",
  );
  const gptSystemPrompt = prefix + "You are GPT-4o helping the user.";
  log(
    "  GPT system prompt carries the user context",
    gptSystemPrompt.includes("Rahim") && gptSystemPrompt.includes("Bangla"),
  );

  console.log("\nTest 4 — extractor running on a different provider (gpt-4o-mini) still updates memory");
  await extractAndUpdateMemory(
    userId,
    "Quick context update: I'm an intermediate full-stack developer and I prefer short, code-first answers.",
    "Got it — short, code-first replies coming up.",
    "openai/gpt-4o", // routes to openai gpt-4o-mini extractor
  );
  mem = await getMemory(userId);
  console.log("  stored memory:\n" + mem.split("\n").map((l) => "    " + l).join("\n"));
  const lower2 = mem.toLowerCase();
  log("  retains earlier name", lower2.includes("rahim"));
  log("  added skill or preference", lower2.includes("developer") || lower2.includes("short") || lower2.includes("code"));

  console.log("\nTest 5 — small-talk filter skips trivial messages (no extractor call)");
  const before = mem;
  await extractAndUpdateMemory(userId, "thanks!", "You're welcome.", "claude-sonnet-4-6");
  await extractAndUpdateMemory(userId, "ok", "👍", "claude-sonnet-4-6");
  await extractAndUpdateMemory(userId, "👍", "Anytime.", "claude-sonnet-4-6");
  const after = await getMemory(userId);
  log("  small-talk did not mutate memory", before === after);

  console.log("\nTest 6 — manual setMemory + clearMemory work (DELETE /api/memory equivalent)");
  await setMemory(userId, "- name: Override\n- language: English");
  const overridden = await getMemory(userId);
  log("  setMemory persisted", overridden.includes("Override"));
  await clearMemory(userId);
  const cleared = await getMemory(userId);
  log("  clearMemory wiped", cleared === "");

  console.log("\nTest 7 — auto-disable flag stops the extractor (Task #6)");
  await setAutoMemoryEnabled(userId, false);
  const { fireAndForgetMemoryUpdate } = await import("../src/services/memory-service.ts");
  fireAndForgetMemoryUpdate(
    userId,
    "By the way I live in Dhaka and use VS Code.",
    "Noted!",
    "claude-sonnet-4-6",
  );
  await new Promise((r) => setTimeout(r, 1500));
  const stillEmpty = await getMemory(userId);
  log("  extractor skipped while auto disabled", stillEmpty === "");

}

main()
  .then(() => {
    console.log(`\nDone. exit code = ${process.exitCode ?? 0}`);
    process.exit(process.exitCode ?? 0);
  })
  .catch((err) => {
    console.error("FATAL", err);
    process.exit(2);
  });

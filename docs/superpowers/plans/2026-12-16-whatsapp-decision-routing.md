# WhatsApp Decision Routing and Chat Memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every free-form WhatsApp message from a registered user is first triaged by Nemotron 3.5 Decision 8B (simple → fixed reply, off topic → fixed reply, else → agent with a hint), and every turn goes into a 14-day conversation log that the agent and the decision model read.

**Architecture:** A new `WhatsappMessage` collection plus `whatsapp/conversation.js` holds the log. `whatsapp/intents/decide.js` calls OpenRouter's Decisions API and returns a typed verdict. `whatsapp/index.js` `buildReply` uses the verdict to pick router, off-topic reply or agent; the router accepts a pre-decided intent; the agent reads history from the log and the verdict from its context.

**Tech Stack:** Node (ESM), Express, Mongoose, Vitest + supertest + mongodb-memory-server, OpenRouter `POST https://openrouter.ai/api/alpha/decisions`.

**Spec:** `docs/superpowers/specs/2026-12-16-whatsapp-decision-routing-design.md`

## Global Constraints

- Decision model: `process.env.OPENROUTER_DECISION_MODEL || "nvidia/nemotron-3.5-decision-8b"`.
- Decision call timeout: 2500 ms. Off switch: `WHATSAPP_AI_CLASSIFIER=0`. Needs `OPENROUTER_API_KEY`.
- `OPENROUTER_CLASSIFIER_MODEL`, `TYPESAFE_API_KEY`, `JEV_MODEL` are not read anywhere.
- Log retention: TTL index on `createdAt`, `expireAfterSeconds: 1209600` (14 days).
- Thresholds: off topic when intent is `none` and `on_topic < 0.5`; simple needs `needs_agent < 0.5`.
- A model never supplies values used in queries; args always come from `parse.js` extraction.
- Log writes never block or delay sending the reply (write after send, errors logged only).
- Tests never reach the network: `tests/setup.js` keeps `WHATSAPP_AI_CLASSIFIER = "0"`; tests that need the decision step stub `fetch` or mock `decide.js`.
- Run tests from `server/` with `npx vitest run`. 14 tests in auth/statements/transactions already fail before this work (Twilio not configured, stale fixtures); the bar is "no new failures".

## Review Focus

- "and beans?" right after a price reply: decision says `price_check` but no crop is extractable → must go to the agent (with history), never the "Which commodity?" prompt. Test in Task 3.
- Decisions API returns a `refusal` answer, a missing answer, or a 200 with an unexpected shape → treated as failure, falls back to the agent. Test in Task 2.
- The log write throws (DB hiccup) → the reply is still sent. Test in Task 5.
- User over the daily AI limit sends a simple request → router answers normally; the limit notice only appears for agent-bound messages. Test in Task 5.
- Unregistered sender in sign-up, or a blocked user → no decision call and nothing logged. Test in Task 5.

---

### Task 1: Conversation log

**Files:**
- Create: `server/models/WhatsappMessage.js`
- Create: `server/whatsapp/conversation.js`
- Modify: `server/routes/users.js` (after `User.findByIdAndDelete`, call `deleteConversation(user.phoneE164)` when a user was deleted)
- Test: `server/tests/conversation.test.js`

**Interfaces:**
- Produces:
  - Model `WhatsappMessage` fields: `phoneE164` (String, required), `userId` (ObjectId ref User), `role` (`"user" | "assistant"`, required), `text` (String, required), `handledBy` (`"router" | "agent" | "system"`), `createdAt` (Date, default now). Indexes: `{ phoneE164: 1, createdAt: -1 }`; `{ createdAt: 1 }, { expireAfterSeconds: 1209600 }`.
  - `recordTurn({ phoneE164, userId, userText, replyText, handledBy }) => Promise<void>` — one `WhatsappMessage.insertMany` call with the user message then the assistant message (assistant `createdAt` 1 ms later so order is stable).
  - `recentHistory(phoneE164, turns) => Promise<{ role, text }[]>` — the last `turns * 2` messages, oldest first.
  - `lastReply(phoneE164) => Promise<string | null>` — text of the newest assistant message.
  - `deleteConversation(phoneE164) => Promise<number>` — deleted count.

- [ ] **Step 1: Write the failing tests** (all skip with `ctx.skip()` when `!hasMongo()`)

```js
it("records a turn and returns it oldest first", async () => {
  await recordTurn({ phoneE164: P, userId: uid, userText: "price of maize", replyText: "Maize: UGX 1,100/kg", handledBy: "router" });
  expect(await recentHistory(P, 6)).toEqual([
    { role: "user", text: "price of maize" },
    { role: "assistant", text: "Maize: UGX 1,100/kg" },
  ]);
});
it("keeps only the last N turns", async () => { /* record 4 turns q0..q3 */ expect((await recentHistory(P, 2)).map((m) => m.text)).toEqual(["q2", "a2", "q3", "a3"]); });
it("keeps phone numbers apart", async () => { /* turn for P and for Q */ expect(await recentHistory(Q, 6)).toHaveLength(2); });
it("returns the newest assistant reply, or null", async () => { expect(await lastReply(P)).toBeNull(); /* 2 turns */ expect(await lastReply(P)).toBe("a1"); });
it("deletes one number's conversation", async () => { /* turns for P and Q */ expect(await deleteConversation(P)).toBe(2); expect(await recentHistory(P, 6)).toEqual([]); expect(await recentHistory(Q, 6)).toHaveLength(2); });
it("expires messages after 14 days", async () => {
  await WhatsappMessage.syncIndexes();
  const ttl = (await WhatsappMessage.collection.indexes()).find((i) => i.key.createdAt === 1 && Object.keys(i.key).length === 1);
  expect(ttl.expireAfterSeconds).toBe(1209600);
});
```

- [ ] **Step 2: Run and see them fail** — `npx vitest run tests/conversation.test.js` → FAIL (module not found).
- [ ] **Step 3: Implement the model and the four functions** as specified in Interfaces; add the `deleteConversation` call in `routes/users.js`.
- [ ] **Step 4: Run** `npx vitest run tests/conversation.test.js` → PASS.
- [ ] **Step 5: Commit** `server/models/WhatsappMessage.js server/whatsapp/conversation.js server/routes/users.js server/tests/conversation.test.js` — "WhatsApp: 14-day conversation log".

### Task 2: Decision model client (replaces the chat-model classifier)

**Files:**
- Create: `server/whatsapp/intents/decide.js`
- Modify: `server/whatsapp/intents/classify.js` (delete `classifyWithModel`, `modelClassifierEnabled`, `parseAnswer`, `CLASSIFIER_PROMPT`, `OPENROUTER_URL`, `TIMEOUT_MS`; export `INTENT_CRITERIA`; keep `classifyIntent`)
- Modify: `server/whatsapp/intents/parse.js` (`parseIntentAsync` goes back to rules only: same precedence, then `classifyIntent`)
- Delete: `server/tests/classifier.test.js`
- Test: `server/tests/decide.test.js`

**Interfaces:**
- Consumes: `INTENT_CRITERIA` (choice criteria, keys = classifiable intents + `none`).
- Produces:
  - `decisionEnabled() => boolean` — key set and `WHATSAPP_AI_CLASSIFIER !== "0"`.
  - `decideMessage(text: string, previousReply: string | null) => Promise<Decision | null>` where `Decision = { intent: string /* "unknown" for none */, confidence: number, onTopic: number, needsAgent: number, source: "decision" }`.
  - Request body: `{ model, state: { message: text, previous_reply: previousReply ?? "(none: this starts a conversation)" }, questions: { intent: { type: "choice", instructions: "What is the user trying to do in `message`?", criteria: INTENT_CRITERIA }, on_topic: { type: "noul", instructions: "Is `message` about farming, produce, crop prices, markets, selling to Agribridge, payments, orders or the user's account with Agribridge?" }, needs_agent: { type: "noul", instructions: "Does answering `message` need more than one simple lookup: several requests, comparisons, trends or history, an explanation of why, or a follow-up that only makes sense with `previous_reply`?" } } }`. These instruction strings were validated live; keep them verbatim.

- [ ] **Step 1: Write the failing tests** (stub `fetch` with `vi.stubGlobal`; set `OPENROUTER_API_KEY`, delete `WHATSAPP_AI_CLASSIFIER` in `beforeEach`)

```js
const ok = (answers) => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ answers }) });
const good = { intent: { type: "choice", choice: "latest_statement", confidence: 0.98 }, on_topic: { type: "noul", noul: 1 }, needs_agent: { type: "noul", noul: 0.02 } };

it("posts to the Decisions API and returns the verdict", async () => {
  const f = ok(good); vi.stubGlobal("fetch", f);
  expect(await decideMessage("whats my balance", "Maize: UGX 1,100/kg")).toEqual({ intent: "latest_statement", confidence: 0.98, onTopic: 1, needsAgent: 0.02, source: "decision" });
  const [url, init] = f.mock.calls[0];
  expect(url).toBe("https://openrouter.ai/api/alpha/decisions");
  const body = JSON.parse(init.body);
  expect(body.model).toBe("nvidia/nemotron-3.5-decision-8b");
  expect(body.state).toEqual({ message: "whats my balance", previous_reply: "Maize: UGX 1,100/kg" });
  expect(Object.keys(body.questions)).toEqual(["intent", "on_topic", "needs_agent"]);
});
it("uses OPENROUTER_DECISION_MODEL", ...);              // body.model === the env value
it("says when there is no previous reply", ...);         // previous_reply === "(none: this starts a conversation)"
it("maps none to unknown", ...);                         // choice "none" → intent "unknown"
it.each([["a refusal", { ...good, intent: { type: "refusal" } }], ["a missing answer", { intent: good.intent, on_topic: good.on_topic }], ["an unknown intent", { ...good, intent: { type: "choice", choice: "delete_all", confidence: 1 } }], ["a non-number noul", { ...good, needs_agent: { type: "noul", noul: "low" } }]])
  ("returns null for %s", ...);                          // → null
it("returns null on HTTP 500 and on a network error", ...);
it("returns null without calling out when no key / WHATSAPP_AI_CLASSIFIER=0", ...); // fetch not called
it("parseIntentAsync never calls out", ...);             // key set, classifier on, fetch spy not called for "whats my balance"
```

- [ ] **Step 2: Run and see them fail** — `npx vitest run tests/decide.test.js` → FAIL.
- [ ] **Step 3: Implement** `decide.js` per Interfaces (AbortController 2500 ms; `OPENROUTER_SITE_URL`/`OPENROUTER_SITE_NAME` headers as in `ai/openrouter.js`; on any failure `console.warn("[whatsapp] decision model failed: …")` and return null; `confidence` falls back to `probabilities[choice]` if absent). Trim `classify.js` and `parse.js` as listed; delete `classifier.test.js`.
- [ ] **Step 4: Run** `npx vitest run` → only the 14 known failures.
- [ ] **Step 5: Commit** — "WhatsApp: Nemotron Decision client replaces the chat-model classifier".

### Task 3: Simple-route selection and router entry with a decided intent

**Files:**
- Modify: `server/whatsapp/intents/registry.js` (add `routerHandles: true` to `price_check`, `nearby_markets`, `list_pending_payments`, `latest_statement`, `cancel_transaction`)
- Modify: `server/whatsapp/intents/parse.js` (add `simpleIntent`, export `extractArgs`)
- Modify: `server/whatsapp/router.js` (`route(ctx)` uses `ctx.intent` when given, else `parseIntentAsync`)
- Test: `server/tests/whatsapp.test.js` (new `describe("simpleIntent")`)

**Interfaces:**
- Consumes: `Decision` from Task 2.
- Produces:
  - `simpleIntent(decision: Decision, text: string) => { kind, args } | null` — non-null only when `decision.intent` has `routerHandles`, `decision.confidence >= minConfidence`, `decision.needsAgent < 0.5`, and every key in the registry's `required` is present in `extractArgs(intent, text)`.
  - `route(ctx)` where `ctx.intent?: { kind, args }`.

- [ ] **Step 1: Write the failing tests**

```js
const d = (intent, extra = {}) => ({ intent, confidence: 0.99, onTopic: 1, needsAgent: 0.02, source: "decision", ...extra });
it("takes a clear single request", () => expect(simpleIntent(d("price_check"), "how much is maize in gulu")).toEqual({ kind: "price_check", args: { commodity: "maize", market: "gulu" } }));
it("rejects a follow-up with nothing to extract", () => expect(simpleIntent(d("price_check"), "and beans?")).toBeNull());
it("rejects when the agent is needed", () => expect(simpleIntent(d("price_check", { needsAgent: 0.9 }), "compare maize prices in gulu and lira")).toBeNull());
it("rejects below the confidence floor", () => expect(simpleIntent(d("cancel_transaction", { confidence: 0.9 }), "cancel TXN-00029")).toBeNull());
it("rejects intents the router can't answer", () => expect(simpleIntent(d("create_transaction"), "sell 600kg maize")).toBeNull());
it("rejects unknown", () => expect(simpleIntent(d("unknown"), "hello there")).toBeNull());
it("takes intents with no required args", () => expect(simpleIntent(d("latest_statement"), "whats my balance")).toEqual({ kind: "latest_statement", args: undefined }));
it("route() uses a given intent instead of parsing", async () => {
  const r = await route({ message: { text: "gibberish" }, user: null, session: null, actor: { userId: null, source: "whatsapp" }, intent: { kind: "help" } });
  expect(r.kind).toBe("help");
});
```

- [ ] **Step 2: Run** `npx vitest run tests/whatsapp.test.js` → new tests FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** → PASS (no new failures elsewhere).
- [ ] **Step 5: Commit** — "WhatsApp: pick simple requests from a decision verdict".

### Task 4: Agent reads history from the log and takes the verdict

**Files:**
- Modify: `server/ai/openrouter-agent.js` (history from `ctx.history ?? []`; returns `nextSession: { state: "ai", data: {} }` with no `history`)
- Modify: `server/ai/systemPrompt.js` (`buildSystemPrompt(ctx)` adds a line when `ctx.decision` is set)
- Test: `server/tests/agent.test.js` (update the two `nextSession.history` assertions at lines ~208 and ~275 to assert on `result.reply` / that `nextSession.history` is undefined)

**Interfaces:**
- Consumes: `recentHistory` output shape `{ role, text }[]` (Task 1), `Decision` (Task 2).
- Produces: `runAgent(ctx)` with `ctx.history?: { role, text }[]` and `ctx.decision?: Decision`. Hint line, exact copy:
  `Triage note (a quick classifier, may be wrong): this looks like ${intent === "unknown" ? "no single listed request" : intent}${needsAgent >= 0.5 ? ", and it needs more than one lookup (comparison, history, several parts or a follow-up)" : ""}. Check with tools; never answer from this note alone.`

- [ ] **Step 1: Write the failing tests** — `it("sends ctx.history to the model before the new message")` (messages[1..2] equal the history, last is the new text); `it("adds the triage note when a decision is given")` (system content contains `this looks like price_check, and it needs more than one lookup`); `it("leaves the note out without a decision")`; `it("no longer returns history in nextSession")`.
- [ ] **Step 2: Run** `npx vitest run tests/agent.test.js` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — "WhatsApp agent: history from the log, triage note from the decision model".

### Task 5: Webhook wiring, off-topic reply, logging, health

**Files:**
- Modify: `server/whatsapp/index.js`
- Modify: `server/whatsapp/templates.js` (add `offTopic()`)
- Test: `server/tests/webhook.test.js` (add `vi.mock("../whatsapp/intents/decide.js", () => ({ decideMessage: decideMock, decisionEnabled: () => true }))`; `decideMock.mockResolvedValue(null)` in `beforeEach` so existing tests keep today's behaviour)

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces: `buildReply(ctx)` returns `{ reply, nextSession, handledBy }`; `processInboundMessage` calls `recordTurn` after a successful send, only for registered unblocked users, inside its own try/catch. `/health` adds `decision: { enabled, model }`.
- `offTopic()` exact copy: `"I can help with your Agribridge account, payments, statements, what we're buying and crop prices.\n\nReply *HELP* to see everything."`
- `buildReply` order: compliance → menu (both unchanged, `handledBy: "router"`) → session state starts with `awaiting_` → router → `decideMessage(text, await lastReply(phone))` → off topic (`handledBy: "system"`) → `simpleIntent` → `route({ ...ctx, intent })` (`"router"`, no quota) → AI off → router → quota → `runAgent({ ...ctx, history: await recentHistory(phone, historyTurns), decision })` (`"agent"`) → on agent error, router fallback as today. Decision `null` → straight to the AI-off / quota / agent steps. `historyTurns` = `WHATSAPP_AI_HISTORY_TURNS` (default 6). Sessions saved without `history`.

- [ ] **Step 1: Write the failing tests** (Mongo-backed; `decideMock.mockResolvedValue(verdict)` per test)

```js
it("answers a simple request with the router, no agent, no quota", ...);   // verdict latest_statement; runAgentMock not called; WhatsappUsage count 0; reply from formatter
it("answers off-topic messages with the fixed reply", ...);                // verdict unknown, onTopic 0 → text === offTopic(); no agent
it("sends agent-bound messages with the verdict and the logged history", ...); // record a router turn first, then "and beans?" with verdict price_check/needsAgent 0.1 → runAgentMock ctx.decision.intent === "price_check", ctx.history has the earlier 2 messages
it("passes the last reply to the decision model", ...);                    // after one turn, decideMock.mock.calls[1][1] === that reply
it("falls back to the agent when the decision model is unavailable", ...); // decideMock → null; agent called
it("skips the decision model mid-flow", ...);                              // session awaiting_price_commodity + "maize" → decideMock not called, router price reply
it("logs every turn, whoever answered", ...);                              // router turn + agent turn → 4 WhatsappMessage docs with handledBy router/agent
it("keeps history across a simple reply", ...);                            // agent turn, simple turn, agent turn → 3rd agent ctx.history length 4
it("still replies when the log write fails", ...);                         // vi.spyOn(WhatsappMessage, "insertMany").mockRejectedValue(...) → reply sent
it("answers simple requests for users over the daily limit", ...);         // limit 1, use it, then simple verdict → formatter reply, not the limit notice
it("never calls the decision model or logs during sign-up or for blocked users", ...);
it("reports the decision model on /health", ...);                         // body.decision === { enabled: true, model: "nvidia/nemotron-3.5-decision-8b" }
```

- [ ] **Step 2: Run** `npx vitest run tests/webhook.test.js` → new tests FAIL, existing pass.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run` → only the 14 known failures.
- [ ] **Step 5: Live check** — from `server/`, with the real key, run a scratch script that calls `decideMessage` on the 12 sample messages from the spec and prints intent / onTopic / needsAgent; all route as in the spec's table.
- [ ] **Step 6: Commit** — "WhatsApp: decision model first, logged 14-day memory".

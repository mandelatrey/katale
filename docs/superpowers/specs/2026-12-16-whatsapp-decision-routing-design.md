# WhatsApp: decision model first, shared 14-day chat memory

Approved 16 Dec 2026.

## Why

Every free-form WhatsApp message from a registered user currently goes to the
tool-using AI agent, even "what's my balance". The agent is slow and costs
money per message, and its chat memory is fragile: it expires after 30 minutes
of silence and is wiped whenever the keyword router answers. The owner wants a
cheap decision model to be the first point of contact: it decides what each
message needs, answers simple requests with the fixed replies, and hands
anything else to the agent together with what it worked out. Farmers should be
able to pick a conversation back up days later.

## Goals

- NVIDIA Nemotron 3.5 Decision 8B, through OpenRouter's Decisions API, sees
  every free-form message from a registered user before anything else.
- Simple, single requests get the existing fixed replies with no agent call
  and no use of the daily AI limit.
- The agent gets the decision model's verdict as a hint.
- Off-topic messages get a short fixed reply, with no agent call.
- One conversation log per phone number, kept 14 days, written for every turn
  whoever answered it. The agent and the decision model both read from it.

## Non-goals

- Model-written summaries of old conversations.
- Long-term facts about the farmer (crops, market, village): these become
  profile fields in the sign-up redesign.
- Removing nearby markets or the transport calculator (separate change).

## Anti-goals

- A model never extracts values that go into a query (crop, market, TXN
  reference). Extraction stays with the deterministic parser.
- A decision-model outage must never stop the bot answering.
- Saving the log must never delay or block a reply.

## Approaches considered

- **A. Decision model routes, and hands its verdict to the agent. Chosen.**
  Cuts agent calls for simple requests and gives the agent a head start.
- B. Decision model only filters simple requests; everything else goes to the
  agent unchanged. Rejected: the agent learns nothing from the classifier.
- C. Decision model also extracts crop, market and references. Rejected: puts
  model output into queries; the code deliberately keeps that deterministic.

Model: the chat-model classifier pushed earlier today (JSON mode,
`classifyWithModel`) is replaced. In live tests Nemotron 3.5 Decision 8B
answered in 110–230 ms for about $0.00002 a message and routed all 12 sample
messages correctly; chat models took about 1 s.

## The flow, for a registered, unblocked sender

1. STOP / START, and HELP / MENU / STOCK / greetings: unchanged fixed replies,
   no model call.
2. In the middle of a router flow (session state `awaiting_*`): the router
   handles the follow-up, as now.
3. Otherwise ask the decision model three questions, with `state` holding the
   message and the bot's previous reply from the log:
   - `intent` (choice): the classifiable intents in `intents/registry.js`,
     plus `none`.
   - `on_topic` (noul): about farming, produce, prices, markets, selling to
     Agribridge, payments, orders or their Agribridge account.
   - `needs_agent` (noul): more than one simple lookup — several requests,
     comparisons, trends or history, an explanation of why, or a follow-up
     that only makes sense with the previous reply.
4. Route:
   - **Off topic**: intent `none` and `on_topic` < 0.5 → fixed "here's what I
     can help with" reply.
   - **Simple**: intent is not `none`, its confidence meets the registry floor,
     `needs_agent` < 0.5, the router actually implements it, and the
     deterministic parser can extract every argument the registry marks
     `required` (e.g. the crop for `price_check`, the reference for
     `cancel_transaction`) → router answers with that intent.
   - **Agent**: everything else → daily-limit check, then the agent, with one
     line in its system prompt giving the verdict (likely intent and
     confidence, whether it looked like it needs comparison/history).
5. Fallbacks: decision call fails, times out (2.5 s) or is turned off →
   today's behaviour (agent if the AI is on, otherwise the keyword rules).
   Agent fails → keyword router, as now. AI off or over the limit → router.

## Memory

- New collection `WhatsappMessage`: phone, user id, role (`user` /
  `assistant`), text, who answered (`router`, `agent`, `system`), created at.
  A TTL index deletes each message 14 days after it was written.
- Every turn of a registered user is written after the reply is sent,
  including fixed replies. Sign-up answers are not logged (they are saved on
  the profile already).
- The agent reads its history from the log (last `WHATSAPP_AI_HISTORY_TURNS`
  turns, default 6), no longer from the session. The session keeps only flow
  state and still expires after 30 minutes.
- The decision model gets the last assistant message in the log as
  `previous_reply`.
- A service function deletes one phone number's log, for deletion requests.
  STOP does not delete history.

## Settings

- `OPENROUTER_DECISION_MODEL`, default `nvidia/nemotron-3.5-decision-8b`.
- `WHATSAPP_AI_CLASSIFIER=0` turns the decision step off (name kept from the
  earlier change).
- `OPENROUTER_CLASSIFIER_MODEL` is no longer read.
- `/api/whatsapp/health` reports whether the decision step is on and its
  model.

## Left to the builder

- Exact wording of the off-topic reply and the agent hint line.
- Whether the router takes a pre-decided intent through a new context field
  or a separate entry point.
- How the log is written (one insert of two documents is fine).
- Test fixtures; the Decisions API is always stubbed in tests.

## Risks

- OpenRouter marks the Decisions API as alpha. Fallbacks above cover outages;
  a changed response shape is treated as a failure.
- Simple replies use fixed templates, so they read plainer than the agent's.

// Entry point the webhook uses for the WhatsApp AI agent.
//
// Import first, then re-export: `export { x as y } from "..."` alone does
// not create a local binding, so calling y() in this module would throw
// "y is not defined" and every message would fall back to the router.
import { runAgent as runAgentOpenRouter } from "./openrouter-agent.js";

export { formatReplyAI } from "./openrouter.js";
export { runAgentOpenRouter };

export function runAgent(ctx) {
  return runAgentOpenRouter(ctx);
}

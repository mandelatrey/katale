// Model output → WhatsApp-ready text.
//
// Models write Markdown even when told not to. WhatsApp shows most of it
// as literal symbols: "**Pending**" prints the asterisks, "### Payments"
// prints the hashes, tables arrive as rows of pipes. WhatsApp's own
// formatting is *bold*, _italic_, ~strike~ and ```mono```. This converts
// the common Markdown shapes to that, removes reasoning blocks some models
// emit, and cuts overlong replies at a line break.

export const WHATSAPP_REPLY_CHAR_CAP = 1500;

export function toWhatsAppText(input, { maxChars = WHATSAPP_REPLY_CHAR_CAP } = {}) {
  if (input == null) return "";
  let text = String(input).replace(/\r\n?/g, "\n");

  // Reasoning blocks (DeepSeek R1, Qwen, ...), complete or left unclosed.
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<think>[\s\S]*$/i, "");

  // Fenced code blocks → their content.
  text = text.replace(/```[a-z]*\n?([\s\S]*?)```/gi, (_, body) => body.trim());

  const lines = [];
  for (const raw of text.split("\n")) {
    let line = raw.replace(/\s+$/, "");

    // Table separator rows like |---|:---:| carry nothing.
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) continue;
    // Table rows → bullet with cells joined.
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).filter(Boolean);
      line = cells.length ? `• ${cells.join(" — ")}` : "";
    }

    // Headings → bold line.
    line = line.replace(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/, "**$1**");
    // Horizontal rules.
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue;
    // Bullets (-, *, +) → "•", keeping one level of indent.
    line = line.replace(/^(\s*)[-*+]\s+/, (_, indent) => (indent.length >= 2 ? "  • " : "• "));
    // Blockquotes.
    line = line.replace(/^\s*>\s?/, "");

    lines.push(line);
  }
  text = lines.join("\n");

  // Links: [label](url) → "label (url)", or just the url when they match.
  text = text.replace(/\[([^\]]+)\]\((\S+?)\)/g, (_, label, url) => (label === url ? url : `${label} (${url})`));

  // Bold: **x** / __x__ → *x*. Done after headings so they get it too.
  text = text.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "*$1*").replace(/__(?=\S)([\s\S]*?\S)__/g, "*$1*");
  // Inline code → monospace.
  text = text.replace(/`([^`\n]+)`/g, "```$1```");

  // Tidy whitespace.
  text = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  return truncateAtLine(text, maxChars);
}

function truncateAtLine(text, maxChars) {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars - 1);
  const cut = slice.lastIndexOf("\n");
  // Keep whole lines when that doesn't throw away too much.
  const body = cut > maxChars * 0.6 ? slice.slice(0, cut) : slice;
  return `${body.trimEnd()}\n…`;
}

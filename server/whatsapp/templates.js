// WhatsApp message templates — from the Agribridge design spec (4a).
// Rules from the spec:
//   1. Say who and why, first line
//   2. Six lines maximum
//   3. Numbers in one shape: 1,200 kg · 2,400/kg · 14:00 · 12 km
//   4. Reply keywords instead of links

// ── Onboarding & control ────────────────────────────────────────────────────

export function verificationCode({ code, ttl_minutes }) {
  return (
    `Your Agribridge code is *${code}*.\n` +
    `It works for ${ttl_minutes} minutes. We never ask for it again.`
  );
}

export function setupConfirmed({ first_name, send_time, topics, crops, network_count }) {
  return (
    `You're set up, *${first_name}*.\n` +
    `Every morning at ${send_time} we'll send ${topics} for ${crops} ` +
    `from ${network_count} farmers you follow.\n\n` +
    `Reply *STOP* to pause, *HELP* for the list.`
  );
}

export function paused() {
  return (
    `Stopped. You won't get any messages from us.\n` +
    `Your crops and farmers are saved — reply *START* whenever you want them back.`
  );
}

export function resumed({ first_name } = {}) {
  const greeting = first_name ? `Welcome back, *${first_name}*.` : `You're back on.`;
  return `${greeting} Messages are on again.\n\nReply *HELP* to see what you can ask.`;
}

// ── Self sign-up on WhatsApp (see signup.js) ────────────────────────────────

export function signupWelcome() {
  return (
    `Welcome to *Agribridge*. I share market prices, nearby markets and what we're buying.\n\n` +
    `To set you up, what's your name?`
  );
}

export function signupAskName() {
  return `Please send just your name, for example *Sarah Nakato*.`;
}

export function signupAskDistrict({ first_name } = {}) {
  return `Thanks, *${first_name}*. Which district are you in? For example *Masaka*.`;
}

export function signupAskDistrictAgain() {
  return `Please type the name of your district, for example *Masaka*.`;
}

/** The exact question shown; it is stored as the user's consent copy. */
export function signupAskConsent() {
  return (
    `Would you like price updates and market alerts from Agribridge on WhatsApp?\n` +
    `Reply *YES* or *NO*. You can reply *STOP* anytime.`
  );
}

export function signupAskConsentAgain() {
  return `Please reply *YES* for price updates and alerts, or *NO* to skip them.`;
}

export function signupAskCrops() {
  return `What do you grow? For example *maize, beans*.\nReply *SKIP* if you'd rather not say.`;
}

export function signupAskCropsAgain() {
  return `Please list crops like *maize, beans*, or reply *SKIP*.`;
}

/** `crops` are display labels. */
export function cropsSaved({ crops }) {
  return `Saved: ${crops.join(", ")}. You'll get price alerts for these.`;
}

export function intelWeeklyOn() {
  return `Done. You'll get a weekly summary for your crops every Monday.\nReply *LESS* to stop it.`;
}

/** Reply to LESS: price alerts and the weekly summary off, weather warnings stay. */
export function intelLess() {
  return (
    `Done. You'll now only get weather warnings: no price alerts or weekly summary.\n` +
    `Reply *STOP* to pause everything, *HELP* for the rest.`
  );
}

export function signupComplete({ first_name, optedIn, networks = [] }) {
  const lines = [`You're set up, *${first_name}*.`];
  if (networks.length) {
    lines.push(`You're listed with ${networks.map((n) => `*${n}*`).join(", ")}.`);
  }
  lines.push(optedIn ? `We'll send you price updates and alerts.` : `We won't send you updates unless you ask.`);
  lines.push(``, `Try "Price of maize in Gulu", or reply *HELP* for more.`);
  return lines.join("\n");
}

// ── Network member invites (see intel/invites.js) ───────────────────────────

/** Params for `agribridge_network_invite`: {{1}} who invited, {{2}} network. Single-line. */
export function networkInviteParams({ inviter, network }) {
  const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  return [oneLine(inviter) || "Agribridge", oneLine(network)];
}

/** The rendered template text; stored as the member's consent copy. */
export function networkInviteCopy({ inviter, network }) {
  const [who, group] = networkInviteParams({ inviter, network });
  return (
    `${who} added you to ${group} on Agribridge.\n` +
    `We can send you weather and price alerts for your crops.\n` +
    `Reply YES to join, or STOP to say no.`
  );
}

/** Reply when an invited member says YES. */
export function inviteAccepted({ first_name, network }) {
  const group = String(network).replace(/\s+/g, " ").trim();
  return (
    `You're in, *${first_name}*. We'll send weather and price alerts for your crops in the ${group} network.\n` +
    `Reply *STOP* any time to stop.`
  );
}

export function signupStopped() {
  return `Okay, we won't message you. Send us any message if you'd like to join later.`;
}

/** Daily AI allowance used up; keyword commands still work. */
/** A message the decision model judged unrelated to Agribridge. */
export function offTopic() {
  return (
    `I can help with your Agribridge account, payments, statements, what we're buying and crop prices.\n\n` +
    `Reply *HELP* to see everything.`
  );
}

export function aiLimitReached({ limit }) {
  return [
    `You've asked ${limit} questions today, the daily limit. Questions open again tomorrow.`,
    ``,
    `Until then, reply with one word:`,
    `*PRICE* — today's market prices`,
    `*STOCK* — what we're buying now`,
  ].join("\n");
}

/** A voice note we couldn't turn into words (silence, noise, or the service failed). */
export function voiceNotUnderstood() {
  return `Sorry, I couldn't make out that voice note. Please try again, or type your question.`;
}

/** Voice notes are off, too long, or over today's limit: ask for text. */
export function voiceUnavailable({ reason } = {}) {
  const why =
    reason === "too_long"
      ? `That voice note is too long for me.`
      : reason === "limit"
        ? `You've sent the most voice notes I can listen to today.`
        : `I can't listen to voice notes right now.`;
  return `${why} Please type your question instead, or reply *HELP* to see what I can do.`;
}

/** First line of a reply to a voice note: what we heard, so a mishearing is obvious. */
export function voiceHeard({ transcript }) {
  const max = 200;
  const text = transcript.length > max ? `${transcript.slice(0, max - 1).trimEnd()}…` : transcript;
  return `🎤 _"${text.replace(/[_*~`]/g, "")}"_`;
}

/** Menu for "Hi" / "HELP": the AI answers free questions, so lead with examples. */
export function keywordHelp({ first_name } = {}) {
  return [
    `Hi${first_name ? ` ${first_name}` : ""}, I'm the Agribridge assistant. Just ask, for example:`,
    `• "Price of maize in Gulu"`,
    `• "Where are beans cheapest?"`,
    `• "Markets near me" (or share your location)`,
    `• "My pending payments"`,
    ``,
    `Or reply *STOCK* to see what we're buying now, *STOP* to pause messages.`,
  ].join("\n");
}

/** Keyword-only menu, for when free questions can't be answered (AI off or failing). */
export function keywordMenu() {
  return [
    `Reply with one word:`,
    `*PRICE* — today's market prices`,
    `*STOCK* — what we're buying now`,
    `*STOP* — pause messages`,
  ].join("\n");
}

/** STOCK: open buy orders per commodity. */
export function sourcingList({ items = [] } = {}) {
  if (!items.length) {
    return `We're not buying anything right now. Reply *PRICE* for today's market prices.`;
  }
  const MAX = 8;
  const lines = items.slice(0, MAX).map((i) => `• ${capitalise(i.label ?? i.commodity)} — ${fmtKg(i.quantity)}`);
  if (items.length > MAX) lines.push(`…and ${items.length - MAX} more.`);
  return [`*What we're buying now*`, ...lines, ``, `Have some to sell? Contact the Agribridge team.`].join("\n");
}

function capitalise(text) {
  const t = String(text ?? "").replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function fmtKg(qty) {
  return `${Number(qty).toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;
}

// ── Scheduled ───────────────────────────────────────────────────────────────

export function dailyDigest({
  first_name,
  sub_county,
  rain_time,
  producer,
  qty,
  grade,
  distance,
  order_qty,
  crop,
  price,
} = {}) {
  const lines = [`Good morning ${first_name}.`, ""];
  if (sub_county && rain_time) {
    lines.push(`Rain in *${sub_county}* from ${rain_time}. Dry what's outside.`);
  }
  if (producer && qty) {
    lines.push(`${producer} has ${qty}, grade ${grade}, ${distance} away.`);
  }
  if (order_qty && crop && price) {
    lines.push(`A buyer wants ${order_qty} ${crop} at ${price}.`);
  }
  lines.push("", `Reply *MORE* for the rest.`);
  return lines.join("\n");
}

export function weeklySummary({
  crop,
  market,
  price,
  direction,
  change_pct,
  n_producers,
  n_orders,
  crop_2,
}) {
  return [
    `Your week so far:`,
    "",
    `${crop} in ${market}: ${price}, ${direction} ${change_pct}.`,
    `${n_producers} farmers you follow added stock.`,
    `${n_orders} new orders for ${crop_2}.`,
    "",
    `Reply *STOCK* to see who has what.`,
  ].join("\n");
}

// ── Triggered alerts ────────────────────────────────────────────────────────

export function weatherWarning({ event, sub_county, day, start, end, advice_line }) {
  return [
    `*${event} warning*`,
    `${sub_county}, ${day} from ${start} to ${end}.`,
    advice_line,
  ].join("\n");
}

export function orderAlert({ buyer, qty, crop, grade, price, pickup_day }) {
  return [
    `New order near you.`,
    "",
    `*${buyer}* wants ${qty} ${crop}, grade ${grade}, at ${price}. Collection ${pickup_day}.`,
    "",
    `Reply *YES* to be introduced, *NO* to skip.`,
  ].join("\n");
}

export function stockChange({
  producer,
  district,
  qty,
  crop,
  grade,
  timelines,
  next_crop,
  window: harvestWindow,
  pronoun = "their",
}) {
  const lines = [
    `*${producer}* (${district}) now has ${qty} ${crop}, grade ${grade}.`,
  ];
  if (timelines && next_crop && harvestWindow) {
    lines.push(`Harvest of ${next_crop} expected ${harvestWindow}.`);
  }
  lines.push("", `Reply *CALL* to get ${pronoun} number.`);
  return lines.join("\n");
}

export function qualityGrade({ crop, grade, qty, moisture, premium, next_grade }) {
  return [
    `Your ${crop} was graded *${grade}*.`,
    `${qty} at ${moisture} moisture.`,
    `Grade ${grade} earns about ${premium} more than ${next_grade}.`,
  ].join("\n");
}

// ── Private to account holder ───────────────────────────────────────────────

export function paymentReceived({ amount, payer, qty, crop, order_ref, msisdn_last3 }) {
  return [
    `*UGX ${amount}* paid to you by ${payer}.`,
    `For ${qty} ${crop}, order ${order_ref}.`,
    `Sent to your mobile money ending ${msisdn_last3}.`,
  ].join("\n");
}

export function transactionRecord({ qty, crop, grade, buyer, amount, order_ref, date }) {
  return [
    `Sale recorded.`,
    `${qty} ${crop} · grade ${grade}`,
    `Buyer: ${buyer}`,
    `Total: UGX ${amount}`,
    `Ref ${order_ref} · ${date}`,
    "",
    `Keep this message as your receipt.`,
  ].join("\n");
}

// ── Farm intel (Meta templates; parameters must be single-line) ─────────────

/** Params for `agribridge_farm_update`: {{1}} place, {{2}} alert lines. */
export function intelAlertParams({ placeName, alerts }) {
  return [placeName, alerts.map((a) => a.line).join(" · ")];
}

/** Params for `agribridge_weekly_summary`: {{1}} place, {{2}} one-line summary. */
export function weeklyIntelParams({ placeName, summary }) {
  return [placeName, summary];
}

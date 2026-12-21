// Invite farmer-network members to opt in to WhatsApp alerts, and turn their
// YES into an opted-in farmer account.
//
// Consent is recorded exactly: the stored copy is the rendered invite the
// member received, and nothing is created until they reply YES.

import FarmerNetwork from "../models/FarmerNetwork.js";
import NetworkInvite from "../models/NetworkInvite.js";
import User from "../models/User.js";
import { getFarmerNetworkById } from "../services/farmerNetworks.js";
import { metaProvider } from "../whatsapp/providers/meta.js";
import { maskPhone } from "../whatsapp/log.js";
import { YES, STOP } from "../whatsapp/signup.js";
import * as t from "../whatsapp/templates.js";

export const INVITE_TEMPLATE = "agribridge_network_invite";

// Invites a reply can answer. "sending" is included: a reply proves the
// message arrived even if the request that sent it died before marking it sent.
const OPEN = ["sent", "sending"];

const answerOf = (text) => String(text ?? "").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");

/** Whether a message is a YES or STOP answer, i.e. worth looking for an invite. */
export function isInviteAnswer(text) {
  const answer = answerOf(text);
  return YES.test(answer) || STOP.test(answer);
}

/**
 * Send the opt-in invite to every member of a network who has a phone, has not
 * been invited, and has not already opted in. Coordinators only reach their own
 * networks (getFarmerNetworkById throws not-found/forbidden otherwise).
 * @returns {Promise<{ sent: number, skipped: number, failed: number }>}
 */
export async function sendNetworkInvites(
  { networkId, actor },
  deps = {},
) {
  const send = deps.send ?? ((msg) => metaProvider.sendTemplate(msg));
  const network = await getFarmerNetworkById({ id: networkId }, actor);
  const inviter = (actor?.userId && (await User.findById(actor.userId, "name").lean())?.name) || "Agribridge";
  const [who, group] = t.networkInviteParams({ inviter, network: network.name });
  const copy = t.networkInviteCopy({ inviter, network: network.name });

  const members = network.members ?? [];
  const phones = members.map((m) => m.phoneE164).filter(Boolean);
  const invited = new Set(
    (await NetworkInvite.find({ network: network._id, phoneE164: { $in: phones } }, "phoneE164").lean()).map(
      (i) => i.phoneE164,
    ),
  );
  // Phones that must not get an invite: accounts that already opted in, that
  // are not farmers (coordinators and staff never receive alerts), that sent
  // STOP (inactive) or are blocked; and phones that declined any network's invite.
  const unavailable = new Set(
    (await User.find({ phoneE164: { $in: phones } }, "phoneE164 role active blocked messagingConsent.optedIn").lean())
      .filter((u) => u.messagingConsent?.optedIn || u.role !== "farmer" || u.active === false || u.blocked)
      .map((u) => u.phoneE164),
  );
  for (const phone of await NetworkInvite.distinct("phoneE164", { phoneE164: { $in: phones }, status: "declined" })) {
    unavailable.add(phone);
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const member of members) {
    const phone = member.phoneE164;
    if (!phone || invited.has(phone) || unavailable.has(phone)) {
      skipped++;
      continue;
    }
    invited.add(phone); // the same number listed twice is invited once
    // Write the invite first: the unique (network, phone) index means a request
    // killed after the send cannot invite this member a second time.
    let invite;
    try {
      invite = await NetworkInvite.create({
        network: network._id,
        phoneE164: phone,
        memberId: member._id,
        invitedBy: actor?.userId || undefined,
        status: "sending",
        copy,
      });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      skipped++; // a parallel call invited them first
      continue;
    }
    try {
      await send({ to: phone, name: INVITE_TEMPLATE, params: [who, group] });
    } catch (err) {
      failed++;
      console.error(`[invites] send to ${maskPhone(phone)} failed: ${err?.message}`);
      await NetworkInvite.deleteOne({ _id: invite._id, status: "sending" });
      continue;
    }
    // Only from "sending": a fast reply may already have accepted or declined it.
    await NetworkInvite.updateOne({ _id: invite._id, status: "sending" }, { $set: { status: "sent", sentAt: new Date() } });
    sent++;
  }
  return { sent, skipped, failed };
}

async function acceptedUser(invite, existing) {
  const consent = { optedIn: true, optedInAt: new Date(), copy: invite.copy, channel: "whatsapp" };
  if (existing) {
    await User.updateOne({ _id: existing._id }, { $set: { messagingConsent: consent } });
    return User.findById(existing._id);
  }
  const network = await FarmerNetwork.findById(invite.network).lean();
  const member = network?.members?.find((m) => String(m._id) === String(invite.memberId));
  if (!member) return null;
  try {
    return await User.create({
      name: member.name,
      phoneE164: invite.phoneE164,
      role: "farmer",
      location: network.location,
      crops: [],
      phoneVerified: true,
      signupChannel: "team",
      messagingConsent: consent,
    });
  } catch (err) {
    // Two replies raced: the first already created the account.
    if (err?.code !== 11000) throw err;
    const found = await User.findOne({ phoneE164: invite.phoneE164 });
    if (found && !found.messagingConsent?.optedIn) {
      await User.updateOne({ _id: found._id }, { $set: { messagingConsent: consent } });
      return User.findById(found._id);
    }
    return found;
  }
}

/**
 * A reply from a number with a "sent" invite. YES creates (or, for an existing
 * user without consent, updates) an opted-in farmer; STOP marks it declined.
 * Anything else, or no open invite, returns null so normal handling carries on.
 * @param {{ phoneE164: string, text?: string, user?: object }} input  `user`: the existing account, if any
 * @returns {Promise<{ reply: string, user?: object } | null>}
 */
export async function acceptInvite({ phoneE164, text, user }) {
  const answer = answerOf(text);
  const isYes = YES.test(answer);
  const isStop = STOP.test(answer);
  if (!isYes && !isStop) return null;

  // An existing account only opts in through an invite if it is a farmer who
  // has never had consent recorded (so STOP-then-"yes" can't re-opt-in).
  if (user && (user.role !== "farmer" || user.messagingConsent?.optedInAt || user.messagingConsent?.copy)) {
    return null;
  }

  if (isStop) {
    const declined = await NetworkInvite.updateMany({ phoneE164, status: { $in: OPEN } }, { $set: { status: "declined" } });
    // A registered user's STOP is handled by the normal compliance command.
    return declined.modifiedCount && !user ? { reply: t.paused() } : null;
  }

  const invite = await NetworkInvite.findOneAndUpdate(
    { phoneE164, status: { $in: OPEN } },
    { $set: { status: "accepted" } },
    { sort: { sentAt: -1 } },
  );
  if (!invite) return null;
  let accepted;
  try {
    accepted = await acceptedUser(invite, user);
  } catch (err) {
    await NetworkInvite.updateOne({ _id: invite._id }, { $set: { status: "sent" } });
    throw err;
  }
  if (!accepted) {
    await NetworkInvite.updateOne({ _id: invite._id }, { $set: { status: "sent" } });
    return null;
  }
  // Close the phone's other open invites so an old one can't re-opt them in later.
  await NetworkInvite.updateMany({ phoneE164, status: { $in: OPEN } }, { $set: { status: "accepted" } });
  const network = await FarmerNetwork.findById(invite.network, "name").lean();
  return {
    user: accepted,
    reply: t.inviteAccepted({ first_name: String(accepted.name).split(" ")[0], network: network?.name ?? "your network" }),
  };
}

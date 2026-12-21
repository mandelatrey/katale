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

const answerOf = (text) => String(text ?? "").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");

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
  const consented = new Set(
    (
      await User.find({ phoneE164: { $in: phones }, "messagingConsent.optedIn": true }, "phoneE164").lean()
    ).map((u) => u.phoneE164),
  );

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const member of members) {
    const phone = member.phoneE164;
    if (!phone || invited.has(phone) || consented.has(phone)) {
      skipped++;
      continue;
    }
    invited.add(phone); // the same number listed twice is invited once
    try {
      await send({ to: phone, name: INVITE_TEMPLATE, params: [who, group] });
    } catch (err) {
      failed++;
      skipped++;
      console.error(`[invites] send to ${maskPhone(phone)} failed: ${err?.message}`);
      invited.delete(phone);
      continue;
    }
    try {
      await NetworkInvite.create({
        network: network._id,
        phoneE164: phone,
        memberId: member._id,
        invitedBy: actor?.userId || undefined,
        copy,
      });
      sent++;
    } catch (err) {
      if (err?.code !== 11000) throw err;
      skipped++; // a parallel call invited them first
    }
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
    if (err?.code === 11000) return User.findOne({ phoneE164: invite.phoneE164 });
    throw err;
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

  if (isStop) {
    const declined = await NetworkInvite.findOneAndUpdate(
      { phoneE164, status: "sent" },
      { $set: { status: "declined" } },
    );
    // A registered user's STOP is handled by the normal compliance command.
    return declined && !user ? { reply: t.paused() } : null;
  }

  if (user?.messagingConsent?.optedIn) return null;
  const invite = await NetworkInvite.findOneAndUpdate(
    { phoneE164, status: "sent" },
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
  const network = await FarmerNetwork.findById(invite.network, "name").lean();
  return {
    user: accepted,
    reply: t.inviteAccepted({ first_name: String(accepted.name).split(" ")[0], network: network?.name ?? "your network" }),
  };
}

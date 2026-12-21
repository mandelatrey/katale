// Self sign-up for numbers the app doesn't know yet.
//
// A first message from an unknown number starts a four-question form:
// name, district, whether they want price updates and alerts, and crops. The
// account is only created after the last answer, so someone who stops
// halfway leaves nothing behind (the session expires after 30 minutes).
//
// Accounts made here are always farmers. Meta has already confirmed the
// sender owns the number, so phoneVerified is set. No AI runs here, so
// signing up costs nothing.

import User from "../models/User.js";
import Commodity from "../models/Commodity.js";
import { parseCrops } from "../intel/crops.js";
import { networksForPhone } from "../services/farmerNetworks.js";
import * as t from "./templates.js";
import { maskPhone } from "./log.js";

export const SIGNUP_STATES = {
  name: "signup_name",
  district: "signup_district",
  consent: "signup_consent",
  crops: "signup_crops",
};

const IDLE = { state: "idle", data: {} };
export const STOP = /^(stop|cancel|unsubscribe|quit)$/i;
export const YES = /^(yes|y|yeah|yep|yes please|ok|okay|sure|ndiyo|yee|ye)$/i;
const SKIP = /^skip$/i;
const NO = /^(no|n|nope|no thanks|not now|hapana|nedda)$/i;
// Words people send instead of a name or district.
const NOT_A_NAME =
  /^(hi|hello|hey|hallo|habari|help|menu|stock|join|start|price|prices|yes|no|ok|okay|thanks|thank you)$/i;

/** Whether sign-up is on (WHATSAPP_SELF_SIGNUP=0 turns it off). */
export function selfSignupEnabled() {
  return process.env.WHATSAPP_SELF_SIGNUP !== "0";
}

/** Whether this session is in the middle of signing up. */
export function inSignup(session) {
  return Object.values(SIGNUP_STATES).includes(session?.state);
}

/**
 * Handle one message from an unregistered number.
 * @param {{ message: { fromPhoneE164: string, text?: string, location?: object }, session: object | null }} ctx
 * @returns {Promise<{ reply: string, nextSession: object, user?: object }>}
 */
export async function handleSignup({ message, session }) {
  const text = clean(message.text);
  const state = inSignup(session) ? session.state : null;
  const data = state ? session.data ?? {} : {};

  if (STOP.test(text)) {
    return { reply: t.signupStopped(), nextSession: IDLE };
  }

  switch (state) {
    case null:
      return { reply: t.signupWelcome(), nextSession: { state: SIGNUP_STATES.name, data: {} } };

    case SIGNUP_STATES.name: {
      const name = parseName(text, message);
      if (!name) return { reply: t.signupAskName(), nextSession: session };
      return {
        reply: t.signupAskDistrict({ first_name: firstName(name) }),
        nextSession: { state: SIGNUP_STATES.district, data: { name } },
      };
    }

    case SIGNUP_STATES.district: {
      const district = parseDistrict(text, message);
      if (!district) return { reply: t.signupAskDistrictAgain(), nextSession: session };
      return {
        reply: t.signupAskConsent(),
        nextSession: { state: SIGNUP_STATES.consent, data: { ...data, district } },
      };
    }

    case SIGNUP_STATES.consent: {
      const answer = text.replace(/[.!]+$/, "");
      const optedIn = YES.test(answer) ? true : NO.test(answer) ? false : null;
      if (optedIn === null || !data.name) {
        // A session without a name is damaged; start over rather than guess.
        if (!data.name) {
          return { reply: t.signupWelcome(), nextSession: { state: SIGNUP_STATES.name, data: {} } };
        }
        return { reply: t.signupAskConsentAgain(), nextSession: session };
      }
      return {
        reply: t.signupAskCrops(),
        // Consent is given now, not when the account is created after the crops answer.
        nextSession: {
          state: SIGNUP_STATES.crops,
          data: { ...data, optedIn, ...(optedIn ? { optedInAt: new Date().toISOString() } : {}) },
        },
      };
    }

    case SIGNUP_STATES.crops: {
      if (!data.name) {
        return { reply: t.signupWelcome(), nextSession: { state: SIGNUP_STATES.name, data: {} } };
      }
      let crops = [];
      if (!SKIP.test(text.replace(/[.!]+$/, ""))) {
        crops = parseCrops(text, await Commodity.find().lean());
        if (!crops.length && !data.cropsAttempts) {
          return {
            reply: t.signupAskCropsAgain(),
            nextSession: { state: SIGNUP_STATES.crops, data: { ...data, cropsAttempts: 1 } },
          };
        }
      }
      const user = await createFarmer({
        phoneE164: message.fromPhoneE164,
        name: data.name,
        district: data.district,
        optedIn: !!data.optedIn,
        optedInAt: data.optedInAt,
        crops,
      });
      const networks = await networksForPhone(user.phoneE164);
      console.log(
        `[whatsapp] ${maskPhone(user.phoneE164)} signed up on WhatsApp` +
          (networks.length ? ` (in ${networks.length} farmer network${networks.length > 1 ? "s" : ""})` : ""),
      );
      return {
        reply: t.signupComplete({
          first_name: firstName(user.name),
          optedIn: !!user.messagingConsent?.optedIn,
          networks: networks.map((n) => n.name),
        }),
        nextSession: IDLE,
        user,
      };
    }

    default:
      return { reply: t.signupWelcome(), nextSession: { state: SIGNUP_STATES.name, data: {} } };
  }
}

async function createFarmer({ phoneE164, name, district, optedIn, optedInAt, crops = [] }) {
  const at = optedInAt ? new Date(optedInAt) : new Date();
  const consent = optedIn
    ? { optedIn: true, optedInAt: Number.isNaN(at.getTime()) ? new Date() : at, copy: t.signupAskConsent(), channel: "whatsapp" }
    : { optedIn: false, channel: "whatsapp" };
  try {
    return await User.create({
      name,
      phoneE164,
      role: "farmer",
      location: district,
      crops,
      phoneVerified: true,
      signupChannel: "whatsapp",
      messagingConsent: consent,
    });
  } catch (err) {
    // Two answers raced: the first one already created the account.
    if (err?.code === 11000) {
      const existing = await User.findOne({ phoneE164 });
      if (existing) return existing;
    }
    throw err;
  }
}

function clean(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

// Media, locations and stickers reach us as "[image]", "[unsupported: …]" or
// "lat,lng"; none of them is an answer to a typed question.
function isTypedAnswer(text, message) {
  return !!text && !message.location && !text.startsWith("[");
}

export function parseName(text, message = {}) {
  if (!isTypedAnswer(text, message)) return null;
  const name = text
    .replace(/^(my name is|my names are|i am|i'm|im|it's|its|name is|name:)\s+/i, "")
    .replace(/[.!]+$/, "")
    .trim();
  if (name.length < 2 || name.length > 60) return null;
  if (!/\p{L}/u.test(name) || /\d|https?:|www\.|@/i.test(name)) return null;
  if (NOT_A_NAME.test(name)) return null;
  return capitaliseWords(name);
}

export function parseDistrict(text, message = {}) {
  if (!isTypedAnswer(text, message)) return null;
  const district = text
    .replace(/^(i am in|i'm in|im in|i live in|in|from|district:?)\s+/i, "")
    .replace(/\s+district$/i, "")
    .replace(/[.!]+$/, "")
    .trim();
  if (district.length < 2 || district.length > 60) return null;
  if (!/\p{L}/u.test(district) || /https?:|www\.|@/i.test(district)) return null;
  if (NOT_A_NAME.test(district)) return null;
  return capitaliseWords(district);
}

function capitaliseWords(text) {
  return text.replace(/(^|[\s-])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase());
}

function firstName(name) {
  return String(name).split(" ")[0];
}

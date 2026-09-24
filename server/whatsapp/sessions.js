// Multi-turn session store.
//
// Interface is deliberately small: load, save, clear. An in-memory
// impl is provided so local dev works without hitting Mongo. The
// production impl will be a Mongoose-backed store keyed by phoneE164;
// see TODO below.
 
/**
 * @typedef {object} Session
 * @property {string} state            A coarse FSM state — e.g. "idle",
 *                                     "awaiting_quantity".
 * @property {Record<string, any>} data Intent-specific partial data the
 *                                     user has already supplied.
 * @property {number} [updatedAt]      Epoch ms.
 */

/**
 * @typedef {object} SessionStore
 * @property {(phoneE164: string) => Promise<Session | null>} load
 * @property {(phoneE164: string, session: Session) => Promise<void>} save
 * @property {(phoneE164: string) => Promise<void>} clear
 */

function createInMemoryStore() {
  const map = new Map();
  return {
    async load(phoneE164) {
      return map.get(phoneE164) ?? null;
    },
    async save(phoneE164, session) {
      map.set(phoneE164, { ...session, updatedAt: Date.now() });
    },
    async clear(phoneE164) {
      map.delete(phoneE164);
    },
  };
}

// Mongo is used whenever the app has a database connection; memory remains a
// deliberate local/test fallback so pure parser tests need no database.
async function mongoStore() {
  const { default: mongoose } = await import("mongoose");
  if (mongoose.connection.readyState !== 1) return null;
  const { default: WhatsappSession } = await import("../models/WhatsappSession.js");
  return {
    async load(phoneE164) {
      const doc = await WhatsappSession.findOne({ phoneE164 }).lean();
      return doc ? { state: doc.state, data: doc.data ?? {}, history: doc.history, updatedAt: doc.updatedAt?.getTime?.() ?? Date.now() } : null;
    },
    async save(phoneE164, session) {
      await WhatsappSession.findOneAndUpdate(
        { phoneE164 },
        { $set: { state: session.state, data: session.data ?? {}, history: session.history, updatedAt: new Date() } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    },
    async clear(phoneE164) { await WhatsappSession.deleteOne({ phoneE164 }); },
  };
}

const memoryStore = createInMemoryStore();
const adaptiveStore = {
  async load(phone) { const active = (await mongoStore()) ?? memoryStore; return active.load(phone); },
  async save(phone, session) { const active = (await mongoStore()) ?? memoryStore; return active.save(phone, session); },
  async clear(phone) { const active = (await mongoStore()) ?? memoryStore; return active.clear(phone); },
};
let store = adaptiveStore;

export function getSessionStore() {
  return store;
}

export function setSessionStore(custom) {
  store = custom;
}

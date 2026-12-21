import mongoose from "mongoose";

// A single User covers every actor in the system: brokers, farmers,
// Agribridge staff. Phone number (E.164) is the stable identity used to
// resolve WhatsApp messages to a user.
//
// Today the web app has no auth; once web auth lands, sessions will
// populate `createdBy` / `actorUserId` on mutations the same way the
// WhatsApp webhook will. See docs/auth-model.md for the full plan.

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phoneE164: {
      type: String,
      required: true,
      unique: true,
      index: true,
      // E.164: leading "+", 8-15 digits. Enforced at the Zod boundary too.
      match: /^\+[1-9]\d{7,14}$/,
    },
    role: {
      type: String,
      // coordinator = Farmer Coordinator: runs one or more farmer networks and
      // signs in with a WhatsApp code. Sees only the networks they are linked
      // to by phone (see services/farmerNetworks.js).
      enum: ["farmer", "broker", "staff", "admin", "coordinator"],
      default: "farmer",
    },
    // Hashed password — required for admin/staff/broker (they log in on the
    // web dashboard with password). Farmers authenticate via WhatsApp OTP.
    passwordHash: { type: String, select: false },
    // True once the person has shown they own this number: a login code, or
    // signing up from that number on WhatsApp (Meta confirms the sender).
    // Existing admins are backfilled to true; everyone else must verify before login.
    phoneVerified: { type: Boolean, default: false },
    // active=false pauses messages (WhatsApp STOP) and website login.
    active: { type: Boolean, default: true },
    // Set by the team to shut someone out: the WhatsApp bot ignores them and
    // they can't log in. Unlike STOP, the user can't undo it.
    blocked: { type: Boolean, default: false },
    // How the account was created: by the team, by the person on WhatsApp,
    // or on the website's sign-up form.
    signupChannel: { type: String, enum: ["team", "whatsapp", "web"], default: "team" },
    // Free-text location (e.g. "Kalerwe, Kampala"). Optional — often supplied
    // for the first time when a team member records a transaction against an
    // external buyer or seller who isn't yet in the system.
    location: { type: String, trim: true },
    createdAt: { type: Date, default: Date.now },
    // Commodity keys this farmer grows (e.g. "maize"). Drives which weather
    // cells and prices the intel jobs fetch for them.
    crops: { type: [String], default: [] },
    // When we last asked the farmer what they grow (avoids re-asking).
    cropsAskedAt: { type: Date },
    intelPrefs: {
      weekly: { type: Boolean, default: false },
      // LESS turns this off: weather warnings only, no price or harvest alerts.
      priceAlerts: { type: Boolean, default: true },
    },
    // Documented opt-in for non-transactional WhatsApp messages (price alerts,
    // daily digest, market warnings). Required by Meta's WhatsApp Business
    // Policy — `copy` stores the exact text the user agreed to at signup.
    messagingConsent: {
      optedIn:   { type: Boolean, default: false },
      optedInAt: { type: Date },
      copy:      { type: String },
      channel:   { type: String, default: "whatsapp" },
    },
    // Per-section switches for staff (team members), set by an admin on the
    // Users page and enforced by lib/permissions.js. View lets them read a
    // section; Change (canManage*) lets them add, edit and delete in it and
    // implies View. Ignored for other roles.
    permissions: {
      canViewCommodities:  { type: Boolean, default: true },
      canViewTransactions: { type: Boolean, default: false },
      canViewPayments:     { type: Boolean, default: false },
      canViewReports:      { type: Boolean, default: false },
      canViewStatements:   { type: Boolean, default: false },
      canAddUsers:         { type: Boolean, default: false },
      canManageCommodities:{ type: Boolean, default: false },
      // Record, edit and delete transactions, on the web and on WhatsApp.
      canManageTransactions:{ type: Boolean, default: false },
      // Change a payment's status.
      canManagePayments:   { type: Boolean, default: false },
    },
  },
  { minimize: false },
);

export default mongoose.model("User", userSchema);

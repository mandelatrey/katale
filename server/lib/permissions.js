// What each signed-in user may read and change in the dashboard API.
//
//   admin        — everything.
//   staff        — per-section switches in User.permissions, set by an admin
//                  on the Users page. Each section has a View switch and,
//                  where records can be changed, a Change switch. Change
//                  implies View.
//   broker       — may view transactions, payments, reports, statements and
//                  commodities, and record new trades, but not edit or
//                  delete them or change a payment's status.
//   farmer,      — none: they use their own portals, not these endpoints.
//   coordinator
//
// The WhatsApp agent uses the same transaction Change switch
// (see ai/access.js), so one switch governs both channels.

/** The User.permissions keys behind each section's View and Change switch. */
export const SECTION_FLAGS = {
  transactions: { read: "canViewTransactions", write: "canManageTransactions" },
  payments: { read: "canViewPayments", write: "canManagePayments" },
  commodities: { read: "canViewCommodities", write: "canManageCommodities" },
  reports: { read: "canViewReports" },
  statements: { read: "canViewStatements" },
};

const BROKER_READ = new Set(["transactions", "payments", "reports", "statements", "commodities"]);

/**
 * @param {{ role?: string, permissions?: Record<string, boolean> } | null | undefined} user
 * @param {keyof typeof SECTION_FLAGS} section
 * @param {"read" | "create" | "write"} action
 *        "create" adds a record; "write" edits or deletes one.
 */
export function can(user, section, action) {
  if (!user) return false;
  if (user.role === "admin") return true;

  const flags = SECTION_FLAGS[section];
  if (!flags) return false;

  if (user.role === "staff") {
    const perms = user.permissions || {};
    const canWrite = !!(flags.write && perms[flags.write]);
    if (action === "read") return canWrite || !!perms[flags.read];
    return canWrite;
  }

  if (user.role === "broker") {
    if (action === "read") return BROKER_READ.has(section);
    return section === "transactions" && action === "create";
  }

  return false;
}

const VERB = { read: "view", create: "add", write: "change" };

/**
 * Express middleware: run after requireAuth. Rejects with 403 unless the
 * signed-in user may perform `action` on `section`.
 */
export function requirePermission(section, action) {
  return (req, res, next) => {
    if (can(req.user, section, action)) return next();
    return res.status(403).json({
      error: `You don't have permission to ${VERB[action]} ${section}. Ask an admin to turn it on.`,
    });
  };
}

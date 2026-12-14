// The dashboard's copy of server/lib/permissions.js: what a signed-in user
// may see and change. The server enforces these rules; the client uses them
// to hide sections and buttons a user can't use. Keep the two in step.

/** The User.permissions keys behind each section's View and Change switch. */
export const SECTION_FLAGS = {
  transactions: { read: 'canViewTransactions', write: 'canManageTransactions' },
  payments: { read: 'canViewPayments', write: 'canManagePayments' },
  commodities: { read: 'canViewCommodities', write: 'canManageCommodities' },
  reports: { read: 'canViewReports' },
  statements: { read: 'canViewStatements' },
};

const BROKER_READ = new Set(['transactions', 'payments', 'reports', 'statements', 'commodities']);

/**
 * @param {{ role?: string, permissions?: Record<string, boolean> } | null | undefined} user
 * @param {keyof typeof SECTION_FLAGS} section
 * @param {'read' | 'create' | 'write'} action  "create" adds a record; "write" edits or deletes one.
 */
export function can(user, section, action) {
  if (!user) return false;
  if (user.role === 'admin') return true;

  const flags = SECTION_FLAGS[section];
  if (!flags) return false;

  if (user.role === 'staff') {
    const perms = user.permissions || {};
    const canWrite = !!(flags.write && perms[flags.write]);
    if (action === 'read') return canWrite || !!perms[flags.read];
    return canWrite;
  }

  if (user.role === 'broker') {
    if (action === 'read') return BROKER_READ.has(section);
    return section === 'transactions' && action === 'create';
  }

  return false;
}

/**
 * Apply one switch to a permissions object, keeping View and Change
 * consistent: turning Change on turns View on, turning View off turns
 * Change off.
 */
export function setPermission(permissions, key, value) {
  const next = { ...permissions, [key]: value };
  for (const { read, write } of Object.values(SECTION_FLAGS)) {
    if (!write) continue;
    if (key === write && value) next[read] = true;
    if (key === read && !value) next[write] = false;
  }
  return next;
}

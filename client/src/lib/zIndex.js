// Central z-index scale for the app. Anything that stacks above the
// baseline document flow should reference these — DO NOT hardcode a raw
// z-index in a component. When new tiers are needed, add them here.
//
// The gap between tiers is deliberate: nested dialogs auto-increment
// their z-index by MODAL_STEP per depth (see dialog.jsx), so DIALOG_BASE
// through DIALOG_BASE + ~10 * MODAL_STEP are reserved for nested modal
// stacks. POPOVER sits above that so Selects / DropdownMenus inside a
// deeply nested dialog still open above their host.
export const Z = {
  // Reserved for legacy inline modals that predate the shared Dialog
  // (UsersView, AccountModal, InsightsPanel). Do not use for new code —
  // use the shared Dialog component instead so nesting auto-stacks.
  LEGACY_MODAL: 2000,

  // Radix Dialog stack. Root dialog uses DIALOG_BASE for its overlay and
  // DIALOG_BASE + 1 for its content. Each nested Dialog adds MODAL_STEP
  // to both — up to ~10 levels supported before hitting POPOVER.
  DIALOG_BASE: 3000,
  MODAL_STEP: 10,

  // Popovers that must render above any dialog they're inside: Select
  // menus, DropdownMenus, Comboboxes.
  POPOVER: 3100,

  // Global overlays above modals.
  TOAST: 4000,
  TOOLTIP: 9999,
};

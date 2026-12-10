/** Shared class names (plain module: safe to import from server and client components). */
export const BUTTON = {
  primary:
    "inline-flex items-center justify-center rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-50",
  secondary:
    "inline-flex items-center justify-center rounded-lg border border-neutral-300 bg-background px-4 py-2.5 text-sm font-medium text-neutral-900 hover:bg-neutral-50 disabled:opacity-50",
  danger: "rounded-lg border border-red-200 bg-background px-3 py-1.5 text-sm font-medium text-red-700 disabled:opacity-50",
};

/** A white panel with a light border: the basic building block of customer pages. */
export const CARD = "rounded-2xl border border-neutral-200 bg-background";

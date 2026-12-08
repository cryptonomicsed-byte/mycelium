// Shared loading / error / empty state markup (work package Phase 2 Part
// 0 #6). Every data view shows the same three states with the same
// classes; this helper keeps them identical instead of each view rolling
// its own <div class="empty-state"> wording. Returns "" when there is
// content to render, so callers can do:
//   const state = stateHtml(...) || tableHtml();
import { esc } from "./base.js";

export function stateHtml(
  loading: boolean,
  error: string,
  count: number,
  emptyMsg: string,
  errorPrefix = "Failed to load",
): string {
  if (error) {
    return `<div class="empty-state state-error">${esc(errorPrefix)}: ${esc(error)}</div>`;
  }
  if (loading && !count) {
    return `<div class="empty-state">Loading…</div>`;
  }
  if (!count) {
    return `<div class="empty-state">${emptyMsg}</div>`;
  }
  return "";
}

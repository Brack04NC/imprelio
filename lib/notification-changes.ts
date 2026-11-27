export const urgentChangesEvent = 'imprelio:urgencies-changed';

// The browser's storage event only reaches other tabs. Tell the current bell
// after a successful write, whether it was to the demo store or Supabase.
export function notifyUrgentChanges(organization: string) {
  window.dispatchEvent(new CustomEvent(urgentChangesEvent, { detail: organization }));
}

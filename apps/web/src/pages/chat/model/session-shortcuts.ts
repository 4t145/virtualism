import type { SessionId } from '@virtualism/shared';
import type { ProjectedSessionItem } from './session-catalog.ts';

export interface KeyboardEventLike {
  readonly key: string;
  readonly code?: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly isComposing?: boolean;
}

export type SidebarShortcutAction =
  | { readonly kind: 'navigate'; readonly delta: -1 | 1 }
  | { readonly kind: 'rename' }
  | { readonly kind: 'toggle-archive' }
  | { readonly kind: 'toggle-pin' }
  | { readonly kind: 'toggle-bookmark' }
  | { readonly kind: 'open-cluster' }
  | { readonly kind: 'delete' };

export type ChatPageShortcutAction =
  | { readonly kind: 'focus-search' }
  | { readonly kind: 'toggle-sidebar' }
  | { readonly kind: 'new-story' }
  | { readonly kind: 'rename-active' }
  | { readonly kind: 'toggle-archive-active' };

/**
 * Returns true when `target` is an interactive text/form field where single-key
 * workspace shortcuts must never steal typing input.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  const tagName = target.tagName.toLowerCase();
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    return true;
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return true;
  }
  return (
    target.closest('[contenteditable="true"], [contenteditable=""], [role="textbox"]') !== null
  );
}

/**
 * Checks whether a keyboard event originates from an editable control, including
 * window-level dispatches when `document.activeElement` is an input/textarea.
 */
export function isKeyboardEventInEditableContext(
  target: EventTarget | null,
  doc: Document = document,
): boolean {
  if (isEditableEventTarget(target)) {
    return true;
  }
  if (target === null || target === doc || target === doc.body || target === doc.defaultView) {
    return isEditableEventTarget(doc.activeElement);
  }
  return false;
}

/**
 * Returns true while any modal dialog or open popover dialog is mounted so
 * underlying workspace shortcuts stay dormant.
 */
export function isModalDialogOpen(doc: Document = document): boolean {
  return (
    doc.querySelector(
      '[role="dialog"], [role="alertdialog"], [data-session-rename-dialog="true"], [data-session-cluster-dialog="true"]',
    ) !== null
  );
}

/**
 * Resolves the visually adjacent session ID (preferring the next item, falling back
 * to the previous item) before an item leaves the current list via archive or delete.
 */
export function resolveAdjacentSessionId(
  orderedItems: readonly ProjectedSessionItem[],
  targetSessionId: SessionId,
): SessionId | undefined {
  const index = orderedItems.findIndex((item) => item.sessionId === targetSessionId);
  if (index < 0) {
    return orderedItems[0]?.sessionId;
  }
  return orderedItems[index + 1]?.sessionId ?? orderedItems[index - 1]?.sessionId;
}

/**
 * Classifies sidebar triage keyboard shortcuts when focus is inside `ChatSessionsSidebar`
 * (outside editable inputs) or hovering a session row.
 */
export function classifySidebarShortcut(
  event: Readonly<KeyboardEventLike>,
): SidebarShortcutAction | null {
  if (event.isComposing === true) {
    return null;
  }
  const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
  if (hasModifier) {
    return null;
  }

  switch (event.key) {
    case 'ArrowDown':
      return { kind: 'navigate', delta: 1 };
    case 'ArrowUp':
      return { kind: 'navigate', delta: -1 };
    case 'F2':
      return event.shiftKey ? null : { kind: 'rename' };
    case 'r':
    case 'R':
      return { kind: 'rename' };
    case 'e':
    case 'E':
    case 'a':
    case 'A':
      return { kind: 'toggle-archive' };
    case 'p':
    case 'P':
      return { kind: 'toggle-pin' };
    case 's':
    case 'S':
      return { kind: 'toggle-bookmark' };
    case 'm':
    case 'M':
      return { kind: 'open-cluster' };
    case 'Delete':
    case 'Backspace':
      return event.shiftKey ? null : { kind: 'delete' };
    default:
      return null;
  }
}

/**
 * Classifies `ChatPage`-wide workspace shortcuts. Single-key shortcuts and `Mod+B`
 * are suppressed while focus is in editable text controls; `Mod+K`, `Alt+N`, and
 * `Alt+Shift+A` remain reachable globally whenever no modal dialog is open.
 */
export function classifyChatPageShortcut(
  event: Readonly<KeyboardEventLike>,
  options: Readonly<{ readonly isEditable: boolean }>,
): ChatPageShortcutAction | null {
  if (event.isComposing === true) {
    return null;
  }

  const modKey = event.ctrlKey || event.metaKey;
  const lowerKey = event.key.toLowerCase();

  if (modKey && !event.altKey && !event.shiftKey && lowerKey === 'k') {
    return { kind: 'focus-search' };
  }

  if (event.altKey && !modKey && !event.shiftKey && (lowerKey === 'n' || event.code === 'KeyN')) {
    return { kind: 'new-story' };
  }

  if (event.altKey && event.shiftKey && !modKey && (lowerKey === 'a' || event.code === 'KeyA')) {
    return { kind: 'toggle-archive-active' };
  }

  if (options.isEditable) {
    return null;
  }

  if (!modKey && !event.altKey && event.key === '/') {
    return { kind: 'focus-search' };
  }

  if (modKey && !event.altKey && !event.shiftKey && lowerKey === 'b') {
    return { kind: 'toggle-sidebar' };
  }

  if (!modKey && !event.altKey && !event.shiftKey && event.key === 'F2') {
    return { kind: 'rename-active' };
  }

  return null;
}

/** Entry-level actions reachable via keyboard on a focused Studio file/explorer tree row. */
export type TreeEntryShortcut = 'rename' | 'delete';

/** Structural subset of DOM / React keyboard events consumed by {@link resolveTreeEntryShortcut}. */
export interface TreeShortcutKeyEvent {
  readonly key: string;
  readonly target: EventTarget | null;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly nativeEvent?: { readonly isComposing?: boolean };
  readonly isComposing?: boolean;
}

function isTextEditingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable || target.closest('[contenteditable="true"]') !== null) {
    return true;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * Maps a keydown on a focused tree row to a file-manager shortcut (`F2` rename, `Delete` /
 * `Backspace` delete). Returns `null` for modified chords, IME composition, and keystrokes that
 * originate inside text-editing controls so inline rename inputs keep normal editing semantics.
 */
export function resolveTreeEntryShortcut(event: TreeShortcutKeyEvent): TreeEntryShortcut | null {
  if (event.isComposing === true || event.nativeEvent?.isComposing === true) {
    return null;
  }
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return null;
  }
  if (isTextEditingTarget(event.target)) {
    return null;
  }
  switch (event.key) {
    case 'F2':
      return 'rename';
    case 'Delete':
    case 'Backspace':
      return 'delete';
    default:
      return null;
  }
}

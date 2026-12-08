import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';

export type { ObservableSnapshot };

export interface MutableObservableStore<T> extends ObservableSnapshot<T> {
  set(next: T): void;
  update(updater: (prev: T) => T): void;
}

/**
 * Lightweight React-free observable snapshot store conforming strictly to
 * `@deepseek-ai/dsh-client-store`'s `ObservableSnapshot<T>` contract.
 * Deduplicates publications with `Object.is` and isolates subscriber errors.
 */
export function createObservableStore<T>(initial: T): MutableObservableStore<T> {
  let current = initial;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[virtualism-store] subscriber error:', error);
      }
    }
  };

  return {
    getSnapshot(): T {
      return current;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next: T): void {
      if (Object.is(current, next)) {
        return;
      }
      current = next;
      notify();
    },
    update(updater: (prev: T) => T): void {
      const next = updater(current);
      if (Object.is(current, next)) {
        return;
      }
      current = next;
      notify();
    },
  };
}

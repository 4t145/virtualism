import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { FluentVariable } from '@fluent/bundle';
import type { ReactLocalization } from '@fluent/react';
import {
  DEFAULT_FALLBACK_LOCALE,
  FluentBundleRegistry,
  type FluentResourceContribution,
  type SupportedLocale,
} from './i18n/bundle-registry.ts';
import { createObservableStore } from './store.ts';

export {
  DEFAULT_FALLBACK_LOCALE,
  FluentBundleRegistry,
  type FluentResourceContribution,
  type SupportedLocale,
} from './i18n/bundle-registry.ts';

const LOCALE_STORAGE_KEY = 'virtualism.locale';

export interface TavernI18nSnapshot {
  readonly locale: SupportedLocale;
  readonly availableLocales: readonly SupportedLocale[];
  readonly l10n: ReactLocalization;
}

export interface TavernI18nService extends ObservableSnapshot<TavernI18nSnapshot> {
  setLocale(locale: SupportedLocale): void;
  /** Dynamically registers namespaced `.ftl` resources and returns a reversible Cordis disposer. */
  registerResources(contribution: Readonly<FluentResourceContribution>): () => void;
}

export interface DshLocaleBridge {
  getLocale(): Pick<LocaleSnapshot, 'active'>;
  setLocale(id: string): void;
  subscribe?(listener: (snapshot: Pick<LocaleSnapshot, 'active'>) => void): () => void;
}

export interface CreateTavernI18nOptions {
  readonly initialLocale?: SupportedLocale;
  readonly dshLocale?: DshLocaleBridge;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'>;
  readonly includeCommonBaseline?: boolean;
}

export interface TavernI18nController {
  readonly service: TavernI18nService;
  dispose(): void;
}

/**
 * Bidirectional mapping between Fluent BCP-47 locales and DSH short locale codes:
 * `'zh-CN'` (and any `zh-*`) <-> `'zh'`; `'en-US'` (and other non-zh locales) <-> `'en'`.
 */
export function toDshLocaleCode(locale: SupportedLocale): 'zh' | 'en' {
  const normalized = locale.trim().toLowerCase();
  return normalized === 'zh' || normalized.startsWith('zh-') ? 'zh' : 'en';
}

export function fromDshLocaleCode(dshLocale: string): SupportedLocale {
  const normalized = dshLocale.trim().toLowerCase();
  return normalized === 'zh' || normalized.startsWith('zh-') ? 'zh-CN' : 'en-US';
}

/**
 * Formats a Fluent message value (or falls back to the message id if absent).
 */
export function formatFluentMessage(
  l10n: ReactLocalization,
  id: string,
  vars?: Readonly<Record<string, FluentVariable>>,
): string {
  return l10n.getString(id, vars !== undefined ? { ...vars } : undefined, id);
}

/**
 * Formats a specific Fluent attribute (e.g., `.placeholder` or `.aria-label`) from a message.
 */
export function formatFluentAttribute(
  l10n: ReactLocalization,
  id: string,
  attribute: string,
  vars?: Readonly<Record<string, FluentVariable>>,
): string {
  const bundle = l10n.getBundle(id);
  if (bundle === null) {
    return id;
  }
  const message = bundle.getMessage(id);
  const pattern = message?.attributes[attribute];
  if (pattern === undefined) {
    return id;
  }
  return bundle.formatPattern(pattern, vars !== undefined ? { ...vars } : undefined);
}

/**
 * Mozilla Fluent localization runtime with deterministic `(activeLocale -> 'en-US')`
 * fallback and non-reentrant bidirectional sync with `ctx.locale`.
 */
export function createTavernI18nService(
  options?: Readonly<CreateTavernI18nOptions>,
): TavernI18nController {
  const storage =
    options?.storage ??
    (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : undefined);
  const registry = new FluentBundleRegistry(options?.includeCommonBaseline ?? true);

  const resolveInitialLocale = (): SupportedLocale => {
    if (options?.initialLocale !== undefined) {
      return options.initialLocale;
    }
    if (options?.dshLocale !== undefined) {
      return fromDshLocaleCode(options.dshLocale.getLocale().active);
    }
    try {
      const saved = storage?.getItem(LOCALE_STORAGE_KEY);
      if (saved !== null && saved !== undefined && saved.trim().length > 0) {
        return saved;
      }
    } catch {
      // Ignore restricted storage environments.
    }
    if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
      return navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : DEFAULT_FALLBACK_LOCALE;
    }
    return DEFAULT_FALLBACK_LOCALE;
  };

  let currentLocale: SupportedLocale = resolveInitialLocale();
  let isSyncingDsh = false;

  const listOrderedLocales = (): readonly SupportedLocale[] => {
    const raw = registry.listAvailableLocales();
    const priority = ['zh-CN', 'en-US'];
    return [...raw].sort((left, right) => {
      const leftRank = priority.indexOf(left);
      const rightRank = priority.indexOf(right);
      if (leftRank !== -1 || rightRank !== -1) {
        if (leftRank === -1) return 1;
        if (rightRank === -1) return -1;
        return leftRank - rightRank;
      }
      return left.localeCompare(right);
    });
  };

  const store = createObservableStore<TavernI18nSnapshot>({
    locale: currentLocale,
    availableLocales: listOrderedLocales(),
    l10n: registry.buildLocalization(currentLocale),
  });

  const rebuild = (nextLocale: SupportedLocale): void => {
    currentLocale = nextLocale;
    store.set({
      locale: currentLocale,
      availableLocales: listOrderedLocales(),
      l10n: registry.buildLocalization(currentLocale),
    });
  };

  const syncLocaleToDsh = (locale: SupportedLocale): void => {
    if (options?.dshLocale === undefined || isSyncingDsh) {
      return;
    }
    const targetCode = toDshLocaleCode(locale);
    if (options.dshLocale.getLocale().active === targetCode) {
      return;
    }
    isSyncingDsh = true;
    try {
      options.dshLocale.setLocale(targetCode);
    } finally {
      isSyncingDsh = false;
    }
  };

  const unsubscribeDsh = options?.dshLocale?.subscribe?.((snapshot) => {
    if (isSyncingDsh) {
      return;
    }
    const mapped = fromDshLocaleCode(snapshot.active);
    if (toDshLocaleCode(currentLocale) !== toDshLocaleCode(mapped)) {
      rebuild(mapped);
    }
  });

  const service: TavernI18nService = {
    getSnapshot(): TavernI18nSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    setLocale(locale: SupportedLocale): void {
      const normalized = locale.trim();
      if (normalized.length === 0 || normalized === currentLocale) {
        return;
      }
      try {
        storage?.setItem(LOCALE_STORAGE_KEY, normalized);
      } catch {
        // Ignore restricted storage environments.
      }
      rebuild(normalized);
      syncLocaleToDsh(normalized);
    },

    registerResources(contribution: Readonly<FluentResourceContribution>): () => void {
      const disposeEntry = registry.register(contribution);
      rebuild(currentLocale);
      let disposed = false;
      return () => {
        if (disposed) {
          return;
        }
        disposed = true;
        disposeEntry();
        rebuild(currentLocale);
      };
    },
  };

  return {
    service,
    dispose(): void {
      unsubscribeDsh?.();
    },
  };
}

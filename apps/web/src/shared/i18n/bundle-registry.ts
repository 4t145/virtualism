import { FluentBundle, FluentResource } from '@fluent/bundle';
import { negotiateLanguages } from '@fluent/langneg';
import { ReactLocalization } from '@fluent/react';
import commonEnUs from './common/en-US.ftl';
import commonZhCn from './common/zh-CN.ftl';

export type SupportedLocale = 'zh-CN' | 'en-US' | (string & {});

export const DEFAULT_FALLBACK_LOCALE: SupportedLocale = 'en-US';

export interface FluentResourceContribution {
  readonly namespace: string;
  readonly resources: Readonly<Partial<Record<SupportedLocale, string>>>;
}

interface StoredContribution {
  readonly id: number;
  readonly namespace: string;
  readonly resources: ReadonlyMap<string, FluentResource>;
}

/**
 * Pure Mozilla Fluent resource registry for `shared/i18n`.
 * Only bundles `shared/i18n/common/*.ftl` by default; upper FSD slices register
 * their own `.ftl` resources top-down via `app/i18n-bootstrap.ts`.
 */
export class FluentBundleRegistry {
  private nextId = 1;
  private readonly contributions: StoredContribution[] = [];

  constructor(includeCommonBaseline = true) {
    if (includeCommonBaseline) {
      this.register({
        namespace: 'shared.common',
        resources: {
          'zh-CN': commonZhCn,
          'en-US': commonEnUs,
        },
      });
    }
  }

  register(contribution: Readonly<FluentResourceContribution>): () => void {
    const parsedMap = new Map<string, FluentResource>();
    for (const [locale, source] of Object.entries(contribution.resources)) {
      if (typeof source === 'string' && source.length > 0) {
        parsedMap.set(locale, new FluentResource(source));
      }
    }

    const entry: StoredContribution = {
      id: this.nextId++,
      namespace: contribution.namespace,
      resources: parsedMap,
    };
    this.contributions.push(entry);

    let disposed = false;
    return () => {
      if (disposed) {
        return;
      }
      disposed = true;
      const idx = this.contributions.findIndex((item) => item.id === entry.id);
      if (idx !== -1) {
        this.contributions.splice(idx, 1);
      }
    };
  }

  listAvailableLocales(): readonly string[] {
    const locales = new Set<string>([DEFAULT_FALLBACK_LOCALE]);
    for (const entry of this.contributions) {
      for (const locale of entry.resources.keys()) {
        locales.add(locale);
      }
    }
    return [...locales];
  }

  buildLocalization(activeLocale: SupportedLocale): ReactLocalization {
    const available = this.listAvailableLocales();
    const negotiated = negotiateLanguages([activeLocale, DEFAULT_FALLBACK_LOCALE], available, {
      defaultLocale: DEFAULT_FALLBACK_LOCALE,
      strategy: 'filtering',
    });

    const orderedLocales: string[] = [];
    for (const loc of negotiated) {
      if (!orderedLocales.includes(loc)) {
        orderedLocales.push(loc);
      }
    }
    if (!orderedLocales.includes(DEFAULT_FALLBACK_LOCALE)) {
      orderedLocales.push(DEFAULT_FALLBACK_LOCALE);
    }

    const bundles: FluentBundle[] = [];
    for (const loc of orderedLocales) {
      const bundle = new FluentBundle(loc, { useIsolating: false });
      for (const entry of this.contributions) {
        const resource = entry.resources.get(loc);
        if (resource !== undefined) {
          bundle.addResource(resource, { allowOverrides: true });
        }
      }
      bundles.push(bundle);
    }

    return new ReactLocalization(bundles, typeof document === 'undefined' ? null : undefined);
  }
}

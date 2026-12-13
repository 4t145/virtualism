import { describe, expect, it } from 'vitest';
import {
  createTavernI18nService,
  type DshLocaleBridge,
  formatFluentAttribute,
  formatFluentMessage,
  fromDshLocaleCode,
  toDshLocaleCode,
} from '../i18n.ts';
import commonEnUs from './common/en-US.ftl';
import commonZhCn from './common/zh-CN.ftl';

function extractFtlMessageIds(ftlSource: string): readonly string[] {
  const ids: string[] = [];
  for (const line of ftlSource.split('\n')) {
    const match = /^([a-z][a-z0-9-]*)\s*=/.exec(line);
    if (match?.[1] !== undefined) {
      ids.push(match[1]);
    }
  }
  return ids.sort();
}

function createFakeDshLocale(initial: 'zh' | 'en' = 'zh') {
  let active: 'zh' | 'en' = initial;
  const setLocaleCalls: string[] = [];
  const listeners = new Set<(snap: { active: string }) => void>();

  const bridge: DshLocaleBridge = {
    getLocale: () => ({ active }),
    setLocale(id: string) {
      setLocaleCalls.push(id);
      if (id === 'zh' || id === 'en') {
        active = id;
        for (const fn of listeners) {
          fn({ active });
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    bridge,
    setLocaleCalls,
    triggerExternalLocale(next: 'zh' | 'en') {
      active = next;
      for (const fn of listeners) {
        fn({ active });
      }
    },
  };
}

describe('shared/i18n', () => {
  it('maintains 100% Fluent message key parity between common zh-CN.ftl and en-US.ftl', () => {
    expect(extractFtlMessageIds(commonZhCn)).toEqual(extractFtlMessageIds(commonEnUs));
  });

  it('maps between Fluent locales and DSH short codes deterministically', () => {
    expect(toDshLocaleCode('zh-CN')).toBe('zh');
    expect(toDshLocaleCode('zh-TW')).toBe('zh');
    expect(toDshLocaleCode('en-US')).toBe('en');
    expect(toDshLocaleCode('ja-JP')).toBe('en');
    expect(fromDshLocaleCode('zh')).toBe('zh-CN');
    expect(fromDshLocaleCode('en')).toBe('en-US');
  });

  it('resolves Fluent plural selectors, attributes, en-US fallback, and reversible plugin registration', () => {
    const controller = createTavernI18nService({ initialLocale: 'en-US' });

    const disposePlugin = controller.service.registerResources({
      namespace: 'test.plugin',
      resources: {
        'en-US': `
trust-notice =
    Package "{ $pkgName }" contains { $entryCount ->
        [one] 1 executable code entry
       *[other] { $entryCount } executable code entries
    }.
composer-box =
    .placeholder = Write your move
    .aria-label = Narrative input
only-english-fallback = English fallback value
`,
        'zh-CN': `
trust-notice = 包「{ $pkgName }」包含 { $entryCount } 个代码入口。
composer-box =
    .placeholder = 输入行动
    .aria-label = 剧情输入框
`,
      },
    });

    const enL10n = controller.service.getSnapshot().l10n;
    expect(formatFluentMessage(enL10n, 'trust-notice', { pkgName: 'alpha', entryCount: 1 })).toBe(
      'Package "alpha" contains 1 executable code entry.',
    );
    expect(formatFluentMessage(enL10n, 'trust-notice', { pkgName: 'alpha', entryCount: 3 })).toBe(
      'Package "alpha" contains 3 executable code entries.',
    );
    expect(formatFluentAttribute(enL10n, 'composer-box', 'placeholder')).toBe('Write your move');

    // Switch to zh-CN: localized strings update, missing keys fall back deterministically to en-US.
    controller.service.setLocale('zh-CN');
    const zhL10n = controller.service.getSnapshot().l10n;
    expect(formatFluentMessage(zhL10n, 'trust-notice', { pkgName: 'alpha', entryCount: 3 })).toBe(
      '包「alpha」包含 3 个代码入口。',
    );
    expect(formatFluentAttribute(zhL10n, 'composer-box', 'aria-label')).toBe('剧情输入框');
    expect(formatFluentMessage(zhL10n, 'only-english-fallback')).toBe('English fallback value');

    // Disposing plugin resources cleanly unregisters its messages.
    disposePlugin();
    const afterDispose = controller.service.getSnapshot().l10n;
    expect(formatFluentMessage(afterDispose, 'only-english-fallback')).toBe(
      'only-english-fallback',
    );
    // Built-in common baseline remains intact.
    expect(formatFluentMessage(afterDispose, 'common-action-save')).toBe('保存');

    controller.dispose();
  });

  it('syncs bidirectionally with ctx.locale without reentrant ping-pong loops', () => {
    const fakeDsh = createFakeDshLocale('zh');
    const controller = createTavernI18nService({ dshLocale: fakeDsh.bridge });

    expect(controller.service.getSnapshot().locale).toBe('zh-CN');

    controller.service.setLocale('en-US');
    expect(fakeDsh.setLocaleCalls).toEqual(['en']);
    expect(controller.service.getSnapshot().locale).toBe('en-US');

    fakeDsh.triggerExternalLocale('zh');
    expect(controller.service.getSnapshot().locale).toBe('zh-CN');
    expect(fakeDsh.setLocaleCalls).toEqual(['en']);

    controller.dispose();
  });
});

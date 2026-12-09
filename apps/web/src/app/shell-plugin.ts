import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-remotes/client';
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-session/client';
import type {} from '@deepseek-ai/dsh-client-ui-theme/client';
import { DomainError, type SessionId } from '@virtualism/shared';
import { createElement } from 'react';
import { createTavernA2UIService, registerBuiltInA2UICatalog } from '../entities/a2ui-surface.ts';
import { CanvasPage } from '../pages/canvas.tsx';
import { ChatPage } from '../pages/chat.tsx';
import { LibraryPage } from '../pages/library.tsx';
import { MarketPage } from '../pages/market.tsx';
import { SettingsPage } from '../pages/settings.tsx';
import { createTavernI18nService, formatFluentMessage } from '../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../shared/live-session.ts';
import { createTavernRpcClient } from '../shared/rpc-client.ts';
import { TAVERN_CHILD_SLOT_SPECS } from '../shared/slots.ts';
import { createTavernStoryUIService } from '../shared/story-ui.ts';
import { createTavernThemeService } from '../shared/theme.ts';
import type { TavernSessionScopeTarget } from '../shared/ui.ts';
import { A2UISurfaceHost } from '../widgets/a2ui-surface-host.tsx';
import { createDndCrpgRendererRegistration } from '../widgets/dnd-story-stage.tsx';
import { DefaultStoryRenderer } from '../widgets/story-stage.tsx';
import { registerBuiltInSliceI18nResources } from './i18n-bootstrap.ts';
import { createShellNavigationStore, type RetainedSessionScopeHandle } from './navigation-store.ts';
import { TavernRootProviders } from './providers.tsx';
import './styles/themes/obsidian.css';
import './styles/themes/parchment.css';
import './styles/tokens.css';

export const name = '@virtualism/web';

export const inject = [
  'slots',
  'uiSession',
  'theme',
  'locale',
  'connection',
  'remote',
  'remote.session',
  'remote.settings',
  'remote.models',
  'remote.llm',
  'remote.credentials',
  'remote.account',
  'remote.pluginManager',
  'remote.pluginMarket',
] as const;

interface SessionScopeRetainer {
  retainAgentScope(id: SessionId): NonNullable<TavernSessionScopeTarget> & { release(): void };
}

function isSessionScopeRetainer(value: unknown): value is SessionScopeRetainer {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'retainAgentScope') === 'function'
  );
}

function resolveSessionScopeRetainer(
  ctx: Context,
): ((sessionId: SessionId) => RetainedSessionScopeHandle) | undefined {
  const sessions: unknown = ctx.get('sessions');
  if (!isSessionScopeRetainer(sessions)) {
    return undefined;
  }
  return (sessionId: SessionId): RetainedSessionScopeHandle => {
    const ref = sessions.retainAgentScope(sessionId);
    return {
      target: ref,
      release: () => {
        ref.release();
      },
    };
  };
}

function isClientConnectionRpc(value: unknown): value is ClientConnectionRpc {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'call') === 'function'
  );
}

function readClientConnectionRpc(ctx: Context): ClientConnectionRpc {
  const connection: unknown = ctx.get('connection');
  if (typeof connection === 'object' && connection !== null) {
    const rpcCandidate: unknown = Reflect.get(connection, 'rpc');
    if (isClientConnectionRpc(rpcCandidate)) {
      return rpcCandidate;
    }
  }
  throw new DomainError('MISSING_CONNECTION_RPC', 'Client ctx.connection.rpc is unavailable');
}

/**
 * Browser `dsh.client` shell plugin:
 * - Provides `ctx.tavernTheme` and `ctx.tavernI18n` with reversible Cordis fiber cleanup
 * - Registers all slice Fluent `.ftl` bundles
 * - Claims DSH's `'root'` slot and declares all 9 `tavern.*` child slots
 * - Mounts the 5 built-in workspace pages into `tavern.main.panel`
 */
export function apply(ctx: Context): void {
  const themeController = createTavernThemeService({
    dshTheme: {
      getTheme: () => ctx.theme.getTheme(),
      setTheme: (id) => ctx.theme.setTheme(id),
      overrideTokens: (source, tokens) => ctx.theme.overrideTokens(source, tokens),
      subscribe: (listener) => ctx.on('theme/change', listener),
    },
  });

  const i18nController = createTavernI18nService({
    dshLocale: {
      getLocale: () => ctx.locale.getLocale(),
      setLocale: (id) => ctx.locale.setLocale(id),
      subscribe: (listener) => ctx.on('locale/change', listener),
    },
  });

  const a2uiService = createTavernA2UIService();
  const storyUIService = createTavernStoryUIService(DefaultStoryRenderer);
  const liveSession = createTavernLiveSessionBridge();
  const retainSessionScope = resolveSessionScopeRetainer(ctx);
  const navigationStore = createShellNavigationStore(
    retainSessionScope !== undefined ? { retainSessionScope } : undefined,
  );

  ctx.provide('tavernTheme', themeController.service);
  ctx.provide('tavernI18n', i18nController.service);
  ctx.provide('tavernA2UI', a2uiService);
  ctx.provide('tavernStoryUI', storyUIService);

  ctx.effect(() => {
    const disposeSliceI18n = registerBuiltInSliceI18nResources(i18nController.service);
    const disposeBuiltInA2UI = registerBuiltInA2UICatalog(a2uiService);
    const disposeDndCrpgRenderer = storyUIService.registerRenderer(
      createDndCrpgRendererRegistration({
        label: () =>
          formatFluentMessage(
            i18nController.service.getSnapshot().l10n,
            'dnd-stage-renderer-badge',
          ),
      }),
    );
    return () => {
      navigationStore.dispose();
      disposeDndCrpgRenderer();
      disposeBuiltInA2UI();
      disposeSliceI18n();
      liveSession.reset();
      i18nController.dispose();
      themeController.dispose();
    };
  });

  const rpc = createTavernRpcClient(readClientConnectionRpc(ctx));
  // Capture Cordis service proxies once in apply(ctx) rather than inside the React
  // render callback: Cordis service getters return a fresh Proxy on every property
  // access, which would otherwise invalidate downstream React hook dependency arrays.
  const remote = ctx.remote;
  const localeRuntime = ctx.locale;

  ctx.slots.register(
    {
      name: 'root',
      children: TAVERN_CHILD_SLOT_SPECS,
    },
    ({ renderSlot, SessionProvider }) =>
      createElement(TavernRootProviders, {
        theme: themeController.service,
        i18n: i18nController.service,
        a2ui: a2uiService,
        storyUI: storyUIService,
        liveSession,
        rpc,
        remote,
        localeRuntime,
        navigationStore,
        renderSlot,
        SessionProvider,
      }),
  );

  ctx.slots.register({ name: 'tavern.main.panel', key: 'chat' }, () => createElement(ChatPage));
  ctx.slots.register({ name: 'tavern.main.panel', key: 'library' }, () =>
    createElement(LibraryPage),
  );
  ctx.slots.register({ name: 'tavern.main.panel', key: 'canvas' }, () => createElement(CanvasPage));
  ctx.slots.register({ name: 'tavern.main.panel', key: 'market' }, () => createElement(MarketPage));
  ctx.slots.register({ name: 'tavern.main.panel', key: 'settings' }, () =>
    createElement(SettingsPage),
  );

  // Built-in slot contributions (A2UI inline/HUD/modal; KV Cache Observability lives directly in ChatPage's inspector)
  ctx.slots.register({ name: 'tavern.message.inline', id: 'virtualism-a2ui-inline' }, ({ turn }) =>
    createElement(A2UISurfaceHost, { slot: 'inline', turn }),
  );
  ctx.slots.register({ name: 'tavern.sidebar.right', id: 'virtualism-a2ui-hud', order: 10 }, () =>
    createElement(A2UISurfaceHost, { slot: 'hud' }),
  );
  ctx.slots.register({ name: 'tavern.overlay.modal', id: 'virtualism-a2ui-modal' }, () =>
    createElement(A2UISurfaceHost, { slot: 'modal' }),
  );
}

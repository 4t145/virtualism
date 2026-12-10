import type { SlotSpec } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NarrativeSegment } from '@virtualism/shared';

export type TavernMainPanelId =
  | 'chat'
  | 'library'
  | 'canvas'
  | 'market'
  | 'settings'
  | (string & {});

export type TavernSettingsSectionId = 'appearance' | 'models' | 'plugins' | 'credentials';

export interface TavernBubbleAddonOwnerProps {
  readonly turn: number;
  readonly segment: NarrativeSegment;
}

export interface TavernTurnOwnerProps {
  readonly turn: number;
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    tavernTheme: import('./theme.ts').TavernThemeService;
    tavernI18n: import('./i18n.ts').TavernI18nService;
    tavernA2UI: import('./a2ui.ts').TavernA2UIService;
    tavernStoryUI: import('./story-ui.ts').TavernStoryUIService;
    tavernStudio: import('./studio-extensions.ts').TavernStudioService;
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Left main navigation rail extension list. */
    'tavern.nav.rail': {
      kind: 'list';
      scope: 'root';
    };
    /** Center main workspace view keyed by panelId ('chat' | 'canvas' | 'market' | 'settings' or plugin panels). */
    'tavern.main.panel': {
      kind: 'keyed';
      scope: 'root';
    };
    /** Active session header bar widgets (framework injects branded SessionId). */
    'tavern.chat.header': {
      kind: 'list';
      scope: 'session';
    };
    /** Trailing addons for a speech bubble or narration block (e.g. TTS controls, emotion badge). */
    'tavern.message.bubble.addon': {
      kind: 'list';
      scope: 'session';
      owner: TavernBubbleAddonOwnerProps;
    };
    /** Inline turn footer extensions (A2UI inline surfaces and plugin turn cards). */
    'tavern.message.inline': {
      kind: 'list';
      scope: 'session';
      owner: TavernTurnOwnerProps;
    };
    /** Extra action buttons on a turn's toolbar. */
    'tavern.message.actions': {
      kind: 'list';
      scope: 'session';
      owner: TavernTurnOwnerProps;
    };
    /** Right story stage additive extensions (A2UI HUD surfaces and diegetic plugin story widgets). */
    'tavern.sidebar.right': {
      kind: 'list';
      scope: 'session';
    };
    /** Bottom composer toolbar extension buttons. */
    'tavern.composer.toolbar': {
      kind: 'list';
      scope: 'session';
    };
    /** Global or session-scoped floating modal overlay (code trust dialog, A2UI modal surface). */
    'tavern.overlay.modal': {
      kind: 'list';
      scope: 'session-maybe';
    };
  }
}

export type TavernChildSlotKey =
  | 'tavern.nav.rail'
  | 'tavern.main.panel'
  | 'tavern.chat.header'
  | 'tavern.message.bubble.addon'
  | 'tavern.message.inline'
  | 'tavern.message.actions'
  | 'tavern.sidebar.right'
  | 'tavern.composer.toolbar'
  | 'tavern.overlay.modal';

/** Canonical runtime declaration specs for all 9 `tavern.*` child slots owned by the root shell. */
export const TAVERN_CHILD_SLOT_SPECS = {
  'tavern.nav.rail': { kind: 'list', scope: 'root' },
  'tavern.main.panel': { kind: 'keyed', scope: 'root' },
  'tavern.chat.header': { kind: 'list', scope: 'session' },
  'tavern.message.bubble.addon': { kind: 'list', scope: 'session' },
  'tavern.message.inline': { kind: 'list', scope: 'session' },
  'tavern.message.actions': { kind: 'list', scope: 'session' },
  'tavern.sidebar.right': { kind: 'list', scope: 'session' },
  'tavern.composer.toolbar': { kind: 'list', scope: 'session' },
  'tavern.overlay.modal': { kind: 'list', scope: 'session-maybe' },
} as const satisfies {
  readonly [K in TavernChildSlotKey]: SlotSpec<
    import('@deepseek-ai/dsh-client-ui-slots/client').SlotMap[K]
  >;
};

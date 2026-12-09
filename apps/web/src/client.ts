export {
  BUILT_IN_SLICE_I18N_CONTRIBUTIONS,
  registerBuiltInSliceI18nResources,
} from './app/i18n-bootstrap.ts';
export { apply, inject, name } from './app/shell-plugin.ts';
export type {
  A2UICatalogComponent,
  A2UICatalogEntry,
  A2UIComponentRenderContext,
  TavernA2UIService,
  TavernA2UISnapshot,
} from './shared/a2ui.ts';
export {
  type FluentResourceContribution,
  formatFluentAttribute,
  formatFluentMessage,
  type SupportedLocale,
  type TavernI18nService,
  type TavernI18nSnapshot,
} from './shared/i18n.ts';
export type {
  TavernLiveSessionBridge,
  TavernLiveSessionSnapshot,
} from './shared/live-session.ts';
export {
  createTavernRpcClient,
  resolveCasAssetUrl,
  type TavernRpcClient,
} from './shared/rpc-client.ts';
export {
  TAVERN_CHILD_SLOT_SPECS,
  type TavernBubbleAddonOwnerProps,
  type TavernChildSlotKey,
  type TavernMainPanelId,
  type TavernSettingsSectionId,
  type TavernTurnOwnerProps,
} from './shared/slots.ts';
export {
  createTavernStoryUIService,
  DEFAULT_STORY_RENDERER_ID,
  type ResolvedStoryRenderer,
  type StateChangeEntry,
  type StateChangeKind,
  type StoryLocalActionInput,
  type StoryRenderActions,
  type StoryRenderData,
  type StoryRendererComponent,
  type StoryRendererLabel,
  type StoryRendererProps,
  type StoryRendererRegistration,
  type TavernStoryUIService,
  type TavernStoryUISnapshot,
  type WorldStateSnapshot,
} from './shared/story-ui.ts';
export {
  type ColorSchemePreference,
  OBSIDIAN_THEME_ID,
  PARCHMENT_THEME_ID,
  type ResolvedColorScheme,
  type TavernThemeService,
  type TavernThemeSnapshot,
  type ThemePresetDefinition,
  type ThemeSemanticTokens,
} from './shared/theme.ts';

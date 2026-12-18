import a2uiSurfaceEnUs from '../entities/a2ui-surface/i18n/en-US.ftl';
import a2uiSurfaceZhCn from '../entities/a2ui-surface/i18n/zh-CN.ftl';
import imageGenEnUs from '../entities/image-gen/i18n/en-US.ftl';
import imageGenZhCn from '../entities/image-gen/i18n/zh-CN.ftl';
import mechanicRollEnUs from '../entities/mechanic-roll/i18n/en-US.ftl';
import mechanicRollZhCn from '../entities/mechanic-roll/i18n/zh-CN.ftl';
import narrativeTurnEnUs from '../entities/narrative-turn/i18n/en-US.ftl';
import narrativeTurnZhCn from '../entities/narrative-turn/i18n/zh-CN.ftl';
import sandboxHudEnUs from '../entities/sandbox-hud/i18n/en-US.ftl';
import sandboxHudZhCn from '../entities/sandbox-hud/i18n/zh-CN.ftl';
import branchNavEnUs from '../features/branch-navigation/i18n/en-US.ftl';
import branchNavZhCn from '../features/branch-navigation/i18n/zh-CN.ftl';
import bundleImportEnUs from '../features/bundle-import/i18n/en-US.ftl';
import bundleImportZhCn from '../features/bundle-import/i18n/zh-CN.ftl';
import pluginMarketEnUs from '../features/plugin-market/i18n/en-US.ftl';
import pluginMarketZhCn from '../features/plugin-market/i18n/zh-CN.ftl';
import prefsSwitchEnUs from '../features/preferences-switch/i18n/en-US.ftl';
import prefsSwitchZhCn from '../features/preferences-switch/i18n/zh-CN.ftl';
import requestParamsEnUs from '../features/request-params/i18n/en-US.ftl';
import requestParamsZhCn from '../features/request-params/i18n/zh-CN.ftl';
import rpCapabilitiesEnUs from '../features/rp-capabilities/i18n/en-US.ftl';
import rpCapabilitiesZhCn from '../features/rp-capabilities/i18n/zh-CN.ftl';
import studioAgentEnUs from '../features/studio-agent/i18n/en-US.ftl';
import studioAgentZhCn from '../features/studio-agent/i18n/zh-CN.ftl';
import workspaceGitEnUs from '../features/workspace-git/i18n/en-US.ftl';
import workspaceGitZhCn from '../features/workspace-git/i18n/zh-CN.ftl';
import canvasPageEnUs from '../pages/canvas/i18n/en-US.ftl';
import canvasPageZhCn from '../pages/canvas/i18n/zh-CN.ftl';
import chatPageEnUs from '../pages/chat/i18n/en-US.ftl';
import chatPageZhCn from '../pages/chat/i18n/zh-CN.ftl';
import marketPageEnUs from '../pages/market/i18n/en-US.ftl';
import marketPageZhCn from '../pages/market/i18n/zh-CN.ftl';
import settingsPageEnUs from '../pages/settings/i18n/en-US.ftl';
import settingsPageZhCn from '../pages/settings/i18n/zh-CN.ftl';
import type { FluentResourceContribution, TavernI18nService } from '../shared/i18n.ts';
import cacheDiagnosticsEnUs from '../widgets/cache-diagnostics/i18n/en-US.ftl';
import cacheDiagnosticsZhCn from '../widgets/cache-diagnostics/i18n/zh-CN.ftl';
import chatComposerEnUs from '../widgets/chat-composer/i18n/en-US.ftl';
import chatComposerZhCn from '../widgets/chat-composer/i18n/zh-CN.ftl';
import chatThreadEnUs from '../widgets/chat-thread/i18n/en-US.ftl';
import chatThreadZhCn from '../widgets/chat-thread/i18n/zh-CN.ftl';
import navRailEnUs from '../widgets/nav-rail/i18n/en-US.ftl';
import navRailZhCn from '../widgets/nav-rail/i18n/zh-CN.ftl';
import promptLanesEnUs from '../widgets/prompt-lanes-board/i18n/en-US.ftl';
import promptLanesZhCn from '../widgets/prompt-lanes-board/i18n/zh-CN.ftl';
import storyStageEnUs from '../widgets/story-stage/i18n/en-US.ftl';
import storyStageZhCn from '../widgets/story-stage/i18n/zh-CN.ftl';

export const BUILT_IN_SLICE_I18N_CONTRIBUTIONS: readonly FluentResourceContribution[] = [
  {
    namespace: 'entities.a2ui-surface',
    resources: { 'zh-CN': a2uiSurfaceZhCn, 'en-US': a2uiSurfaceEnUs },
  },
  {
    namespace: 'entities.image-gen',
    resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
  },
  {
    namespace: 'entities.narrative-turn',
    resources: { 'zh-CN': narrativeTurnZhCn, 'en-US': narrativeTurnEnUs },
  },
  {
    namespace: 'entities.mechanic-roll',
    resources: { 'zh-CN': mechanicRollZhCn, 'en-US': mechanicRollEnUs },
  },
  {
    namespace: 'entities.sandbox-hud',
    resources: { 'zh-CN': sandboxHudZhCn, 'en-US': sandboxHudEnUs },
  },
  {
    namespace: 'features.branch-navigation',
    resources: { 'zh-CN': branchNavZhCn, 'en-US': branchNavEnUs },
  },
  {
    namespace: 'features.bundle-import',
    resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
  },
  {
    namespace: 'features.plugin-market',
    resources: { 'zh-CN': pluginMarketZhCn, 'en-US': pluginMarketEnUs },
  },
  {
    namespace: 'features.preferences-switch',
    resources: { 'zh-CN': prefsSwitchZhCn, 'en-US': prefsSwitchEnUs },
  },
  {
    namespace: 'features.request-params',
    resources: { 'zh-CN': requestParamsZhCn, 'en-US': requestParamsEnUs },
  },
  {
    namespace: 'features.rp-capabilities',
    resources: { 'zh-CN': rpCapabilitiesZhCn, 'en-US': rpCapabilitiesEnUs },
  },
  {
    namespace: 'features.studio-agent',
    resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
  },
  {
    namespace: 'features.workspace-git',
    resources: { 'zh-CN': workspaceGitZhCn, 'en-US': workspaceGitEnUs },
  },
  {
    namespace: 'widgets.nav-rail',
    resources: { 'zh-CN': navRailZhCn, 'en-US': navRailEnUs },
  },
  {
    namespace: 'widgets.chat-thread',
    resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
  },
  {
    namespace: 'widgets.chat-composer',
    resources: { 'zh-CN': chatComposerZhCn, 'en-US': chatComposerEnUs },
  },
  {
    namespace: 'widgets.story-stage',
    resources: { 'zh-CN': storyStageZhCn, 'en-US': storyStageEnUs },
  },
  {
    namespace: 'widgets.prompt-lanes-board',
    resources: { 'zh-CN': promptLanesZhCn, 'en-US': promptLanesEnUs },
  },
  {
    namespace: 'widgets.cache-diagnostics',
    resources: { 'zh-CN': cacheDiagnosticsZhCn, 'en-US': cacheDiagnosticsEnUs },
  },
  {
    namespace: 'pages.chat',
    resources: { 'zh-CN': chatPageZhCn, 'en-US': chatPageEnUs },
  },
  {
    namespace: 'pages.canvas',
    resources: { 'zh-CN': canvasPageZhCn, 'en-US': canvasPageEnUs },
  },
  {
    namespace: 'pages.market',
    resources: { 'zh-CN': marketPageZhCn, 'en-US': marketPageEnUs },
  },
  {
    namespace: 'pages.settings',
    resources: { 'zh-CN': settingsPageZhCn, 'en-US': settingsPageEnUs },
  },
];

/**
 * Top-layer FSD aggregator: registers every slice's `.ftl` resources into
 * `TavernI18nService` while keeping `shared/i18n` strictly free of upper-layer imports.
 */
export function registerBuiltInSliceI18nResources(i18n: TavernI18nService): () => void {
  const disposers = BUILT_IN_SLICE_I18N_CONTRIBUTIONS.map((contribution) =>
    i18n.registerResources(contribution),
  );
  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      disposers[i]?.();
    }
  };
}

import { BUILTIN_CAPABILITY_IDS, DEFAULT_IMAGE_GEN_MAX_PER_TURN } from '@virtualism/shared';
import { formatFluentMessage, type TavernI18nService } from '../shared/i18n.ts';
import type { TavernStudioService } from '../shared/studio-extensions.ts';
import { DEFAULT_MULTI_ACTOR_TURNS } from './rp-capabilities/model/capability-config.ts';
import { CastCapabilityPanel } from './rp-capabilities/ui/cast-panel.tsx';
import { ImageGenCapabilityPanel } from './rp-capabilities/ui/image-gen-panel.tsx';
import { MultiActorCapabilityPanel } from './rp-capabilities/ui/multi-actor-panel.tsx';
import { OpeningsCapabilityPanel } from './rp-capabilities/ui/openings-panel.tsx';
import { createToggleCapabilityPanel } from './rp-capabilities/ui/toggle-capability-panel.tsx';

export {
  buildImageGenCapabilityConfig,
  buildMultiActorCapabilityConfig,
  DEFAULT_MULTI_ACTOR_TURNS,
  type ImageGenCapabilityPatch,
  MAX_MULTI_ACTOR_TURNS,
  MIN_MULTI_ACTOR_TURNS,
  readMultiActorMaxTurns,
  readMultiActorMaxTurnsFromMap,
  removeCastActorFromConfig,
  removeOpeningFromConfig,
  setCastPlayerPersonaInConfig,
  upsertCastActorInConfig,
  upsertOpeningInConfig,
} from './rp-capabilities/model/capability-config.ts';
export { CastCapabilityPanel } from './rp-capabilities/ui/cast-panel.tsx';
export { ImageGenCapabilityPanel } from './rp-capabilities/ui/image-gen-panel.tsx';
export { OpeningsCapabilityPanel } from './rp-capabilities/ui/openings-panel.tsx';

const DramaXmlCapabilityPanel = createToggleCapabilityPanel({
  descriptionMessageId: 'rp-cap-drama-xml-desc',
});

const MechanicsCapabilityPanel = createToggleCapabilityPanel({
  descriptionMessageId: 'rp-cap-mechanics-desc',
  toolName: 'resolve_mechanic',
});

const A2UICapabilityPanel = createToggleCapabilityPanel({
  descriptionMessageId: 'rp-cap-a2ui-desc',
  toolName: 'render_a2ui',
});

/**
 * Registers the 7 built-in RP/narrative secondary capabilities (`cast`, `openings`,
 * `multi-actor`, `drama-xml`, `mechanics`, `a2ui`, `image-gen`) onto `ctx.tavernStudio`
 * with a single reversible disposer that cleanly unwinds on Cordis plugin disposal.
 */
export function registerBuiltInRpCapabilities(
  studio: TavernStudioService,
  i18n: TavernI18nService,
): () => void {
  const msg = (id: string): string => formatFluentMessage(i18n.getSnapshot().l10n, id);

  const disposers: readonly (() => void)[] = [
    studio.registerCapability({
      capabilityId: BUILTIN_CAPABILITY_IDS.cast,
      label: () => msg('rp-cap-cast-label'),
      description: () => msg('rp-cap-cast-desc'),
      defaultValue: () => ({ actors: {} }),
      enablesActorScoping: true,
      PanelComponent: CastCapabilityPanel,
    }),
    studio.registerCapability({
      capabilityId: BUILTIN_CAPABILITY_IDS.openings,
      label: () => msg('rp-cap-openings-label'),
      description: () => msg('rp-cap-openings-desc'),
      defaultValue: () => ({ items: {} }),
      recommendedKind: 'vrecipe',
      PanelComponent: OpeningsCapabilityPanel,
    }),
    studio.registerCapability({
      capabilityId: BUILTIN_CAPABILITY_IDS.multiActor,
      label: () => msg('rp-cap-multi-actor-label'),
      description: () => msg('rp-cap-multi-actor-desc'),
      defaultValue: () => ({ maxActorsPerTurn: DEFAULT_MULTI_ACTOR_TURNS }),
      enablesActorScoping: true,
      PanelComponent: MultiActorCapabilityPanel,
    }),
    studio.registerCapability({
      capabilityId: BUILTIN_CAPABILITY_IDS.dramaXml,
      label: () => msg('rp-cap-drama-xml-label'),
      description: () => msg('rp-cap-drama-xml-desc'),
      defaultValue: () => true,
      PanelComponent: DramaXmlCapabilityPanel,
    }),
    studio.registerCapability({
      capabilityId: BUILTIN_CAPABILITY_IDS.mechanics,
      label: () => msg('rp-cap-mechanics-label'),
      description: () => msg('rp-cap-mechanics-desc'),
      defaultValue: () => true,
      PanelComponent: MechanicsCapabilityPanel,
    }),
    studio.registerCapability({
      capabilityId: BUILTIN_CAPABILITY_IDS.a2ui,
      label: () => msg('rp-cap-a2ui-label'),
      description: () => msg('rp-cap-a2ui-desc'),
      defaultValue: () => true,
      PanelComponent: A2UICapabilityPanel,
    }),
    studio.registerCapability({
      capabilityId: BUILTIN_CAPABILITY_IDS.imageGen,
      label: () => msg('rp-cap-image-gen-label'),
      description: () => msg('rp-cap-image-gen-desc'),
      defaultValue: () => ({
        defaultAspectRatio: '16:9',
        maxImagesPerTurn: DEFAULT_IMAGE_GEN_MAX_PER_TURN,
      }),
      PanelComponent: ImageGenCapabilityPanel,
    }),
  ];

  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      disposers[i]?.();
    }
  };
}

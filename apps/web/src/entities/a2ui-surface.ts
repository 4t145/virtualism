export {
  A2UI_BUILTIN_COMPONENT_NAMES,
  type BuiltInA2UIComponentName,
  createTavernA2UIService,
  formatA2UITurnActionPrompt,
  type ResolvedNodeProps,
  resolveA2UINodeProps,
  writeSafeJsonPointer,
} from './a2ui-surface/model/catalog.ts';
export { registerBuiltInA2UICatalog } from './a2ui-surface/ui/builtin-catalog.tsx';
export {
  A2UISurfaceRenderer,
  type A2UISurfaceRendererProps,
} from './a2ui-surface/ui/surface-renderer.tsx';

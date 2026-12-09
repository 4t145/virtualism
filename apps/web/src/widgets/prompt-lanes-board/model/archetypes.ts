import { assertNever, type LayerArchetype, type PromptLayerDef } from '@virtualism/shared';

export type CatalogFilterKey = 'all' | 'recipe' | 'persona' | 'world-rules' | 'tweak';

export const CATALOG_FILTER_OPTIONS: readonly {
  readonly key: CatalogFilterKey;
  readonly labelId: string;
}[] = [
  { key: 'all', labelId: 'lanes-catalog-filter-all' },
  { key: 'recipe', labelId: 'lanes-catalog-filter-recipe' },
  { key: 'persona', labelId: 'lanes-catalog-filter-persona' },
  { key: 'world-rules', labelId: 'lanes-catalog-filter-world-rules' },
  { key: 'tweak', labelId: 'lanes-catalog-filter-tweak' },
];

export const ALL_LAYER_ARCHETYPES: readonly LayerArchetype[] = [
  'persona',
  'lore',
  'rules',
  'preset',
  'story',
  'tweak',
  'recipe',
];

/**
 * 100% Algebraic Closure filter: `all` includes every layer including `recipe` layers
 * so saved recipes can always be stacked inside larger compositions or edited in-place.
 */
export function matchesCatalogFilter(
  layer: Readonly<PromptLayerDef>,
  filter: CatalogFilterKey,
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'recipe':
      return layer.archetype === 'recipe' || layer.archetype === 'story';
    case 'persona':
      return layer.archetype === 'persona';
    case 'world-rules':
      return (
        layer.archetype === 'lore' ||
        layer.archetype === 'rules' ||
        layer.archetype === 'preset' ||
        layer.archetype === undefined
      );
    case 'tweak':
      return layer.archetype === 'tweak';
    default:
      return assertNever(filter);
  }
}

export function archetypeLabelId(archetype: LayerArchetype): string {
  switch (archetype) {
    case 'persona':
      return 'lanes-archetype-persona';
    case 'lore':
      return 'lanes-archetype-lore';
    case 'rules':
      return 'lanes-archetype-rules';
    case 'preset':
      return 'lanes-archetype-preset';
    case 'story':
      return 'lanes-archetype-story';
    case 'tweak':
      return 'lanes-archetype-tweak';
    case 'recipe':
      return 'lanes-archetype-recipe';
    default:
      return assertNever(archetype);
  }
}

import { assertNever, type LayerArchetype, type PromptLayerDef } from '@virtualism/shared';

export type CatalogFilterKey = 'all' | 'persona' | 'story' | 'lore-rules' | 'tweak';

export const CATALOG_FILTER_OPTIONS: readonly {
  readonly key: CatalogFilterKey;
  readonly labelId: string;
}[] = [
  { key: 'all', labelId: 'lanes-catalog-filter-all' },
  { key: 'persona', labelId: 'lanes-catalog-filter-persona' },
  { key: 'story', labelId: 'lanes-catalog-filter-story' },
  { key: 'lore-rules', labelId: 'lanes-catalog-filter-lore-rules' },
  { key: 'tweak', labelId: 'lanes-catalog-filter-tweak' },
];

export function matchesCatalogFilter(
  layer: Readonly<PromptLayerDef>,
  filter: CatalogFilterKey,
): boolean {
  if (filter === 'all') {
    return layer.archetype !== 'recipe';
  }
  if (filter === 'persona') {
    return layer.archetype === 'persona';
  }
  if (filter === 'story') {
    return layer.archetype === 'story';
  }
  if (filter === 'lore-rules') {
    return (
      layer.archetype === 'lore' ||
      layer.archetype === 'rules' ||
      layer.archetype === 'preset' ||
      layer.archetype === undefined
    );
  }
  return layer.archetype === 'tweak';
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

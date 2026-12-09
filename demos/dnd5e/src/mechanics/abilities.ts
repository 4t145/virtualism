export const DND_ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

export type DndAbility = (typeof DND_ABILITIES)[number];

/** Standard D&D 5e SRD 5.1 ability score modifier: `floor((score - 10) / 2)`. */
export function computeDndAbilityModifier(abilityScore: number): number {
  const mod = Math.floor((abilityScore - 10) / 2);
  return mod === 0 ? 0 : mod;
}

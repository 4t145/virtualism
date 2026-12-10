import { DomainError } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  createTavernStudioService,
  type StudioCapabilityPanelProps,
} from '../studio-extensions.ts';

describe('shared/studio-extensions (TavernStudioService)', () => {
  it('registers capabilities reversibly, resolves LIFO overrides cleanly, and computes enablesActorScoping', () => {
    const service = createTavernStudioService();
    const PanelA = (_props: StudioCapabilityPanelProps) => null;
    const PanelB = (_props: StudioCapabilityPanelProps) => null;

    expect(service.getSnapshot().revision).toBe(0);
    expect(service.listCapabilities()).toEqual([]);
    expect(service.hasActorScopingEnabled({ cast: { actors: {} } })).toBe(false);

    const disposeCast = service.registerCapability({
      capabilityId: 'cast',
      label: () => 'Cast',
      description: () => 'Actors & persona',
      defaultValue: () => ({ actors: {} }),
      enablesActorScoping: true,
      PanelComponent: PanelA,
    });

    const disposeOpenings = service.registerCapability({
      capabilityId: 'openings',
      label: () => 'Openings',
      defaultValue: () => ({ items: {} }),
      recommendedKind: 'vrecipe',
    });

    expect(service.getSnapshot().revision).toBe(2);
    expect(service.getSnapshot().capabilityIds).toEqual(['cast', 'openings']);
    expect(service.getCapability('cast')?.PanelComponent).toBe(PanelA);
    expect(service.getCapability('openings')?.recommendedKind).toBe('vrecipe');
    expect(service.hasActorScopingEnabled({ openings: { items: {} } })).toBe(false);
    expect(service.hasActorScopingEnabled({ cast: { actors: {} } })).toBe(true);

    // LIFO override preserves picker ordering while switching active registration
    const disposeOverride = service.registerCapability({
      capabilityId: 'cast',
      label: () => 'Custom Cast Pro',
      defaultValue: () => ({ actors: {} }),
      enablesActorScoping: true,
      PanelComponent: PanelB,
    });

    expect(service.getSnapshot().capabilityIds).toEqual(['cast', 'openings']);
    expect(service.getCapability('cast')?.label()).toBe('Custom Cast Pro');
    expect(service.getCapability('cast')?.PanelComponent).toBe(PanelB);

    // Disposing override reverts cleanly to PanelA
    disposeOverride();
    expect(service.getCapability('cast')?.label()).toBe('Cast');
    expect(service.getCapability('cast')?.PanelComponent).toBe(PanelA);

    // Idempotent second disposal leaves state intact
    const revBefore = service.getSnapshot().revision;
    disposeOverride();
    expect(service.getSnapshot().revision).toBe(revBefore);

    // Disposing original removes capability and disables actor scoping
    disposeCast();
    expect(service.getCapability('cast')).toBeUndefined();
    expect(service.hasActorScopingEnabled({ cast: { actors: {} } })).toBe(false);
    expect(service.getSnapshot().capabilityIds).toEqual(['openings']);

    disposeOpenings();
    expect(service.listCapabilities()).toEqual([]);
  });

  it('rejects blank capabilityId with structured DomainError', () => {
    const service = createTavernStudioService();
    expect(() =>
      service.registerCapability({
        capabilityId: '   ',
        label: () => 'Blank',
        defaultValue: () => true,
      }),
    ).toThrow(DomainError);
  });
});

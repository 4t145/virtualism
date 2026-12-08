// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { A2UIComponentNode, A2UISurfaceSnapshot, A2UIUserAction } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTavernI18nService } from '../../shared/i18n.ts';
import a2uiEnUs from './i18n/en-US.ftl';
import a2uiZhCn from './i18n/zh-CN.ftl';
import {
  A2UI_BUILTIN_COMPONENT_NAMES,
  createTavernA2UIService,
  formatA2UITurnActionPrompt,
  resolveA2UINodeProps,
  writeSafeJsonPointer,
} from './model/catalog.ts';
import { registerBuiltInA2UICatalog } from './ui/builtin-catalog.tsx';
import { A2UISurfaceRenderer } from './ui/surface-renderer.tsx';

function createTestL10n(locale: 'en-US' | 'zh-CN' = 'en-US') {
  const ctrl = createTavernI18nService({ initialLocale: locale });
  ctrl.service.registerResources({
    namespace: 'entities.a2ui-surface',
    resources: { 'en-US': a2uiEnUs, 'zh-CN': a2uiZhCn },
  });
  return ctrl;
}

describe('entities/a2ui-surface', () => {
  it('resolves $bind and $state pointers safely and blocks prototype pollution pointers', () => {
    const dataModel = { bid: 25, nested: { note: 'offer' } };
    const publicState = { actors: { elena: { hp: 18, maxHp: 20 } } };

    const resolved = resolveA2UINodeProps(
      {
        value: { $bind: '/bid' },
        hp: { $state: '/actors/elena/hp' },
        evilProto: { $state: '/__proto__/polluted' },
        evilCtor: { $bind: '/constructor/name' },
        badEscape: { $bind: '/nested/~2note' },
        payload: { offered: { $bind: '/bid' }, currentHp: { $state: '/actors/elena/hp' } },
      },
      dataModel,
      publicState,
    );

    expect(resolved.bindPointers['value']).toBe('/bid');
    expect(resolved.props['value']).toBe(25);
    expect(resolved.props['hp']).toBe(18);
    expect(resolved.props['evilProto']).toBeUndefined();
    expect(resolved.props['evilCtor']).toBeUndefined();
    expect(resolved.props['badEscape']).toBeUndefined();
    expect(resolved.props['payload']).toEqual({ offered: 25, currentHp: 18 });

    const updated = writeSafeJsonPointer(dataModel, '/nested/note', 'counter-offer');
    expect(updated).toEqual({ bid: 25, nested: { note: 'counter-offer' } });

    const rejectedProto = writeSafeJsonPointer(dataModel, '/__proto__/x', 1);
    expect(Object.is(rejectedProto, dataModel)).toBe(true);
  });

  it('formats turn actions with deterministic canonical <ui_action> XML', () => {
    const prompt = formatA2UITurnActionPrompt({
      mode: 'turn',
      surfaceId: 'shop-1',
      actionId: 'buy-potion',
      playerPrompt: 'I purchase the healing draught.',
      payload: { qty: 2, item: 'potion' },
    });

    expect(prompt).toBe(
      'I purchase the healing draught.\n<ui_action surface="shop-1" action="buy-potion">{"item":"potion","qty":2}</ui_action>',
    );
  });

  it('renders built-in catalog primitives, handles two-way $bind & local/turn actions, and degrades invalid nodes gracefully', () => {
    const catalog = createTavernA2UIService();
    const disposeBuiltIns = registerBuiltInA2UICatalog(catalog);
    expect(catalog.listComponentNames()).toHaveLength(A2UI_BUILTIN_COMPONENT_NAMES.length);

    const i18n = createTestL10n('en-US');
    const actions: A2UIUserAction[] = [];
    const dataUpdates: Array<{ surfaceId: string; dataModel: unknown }> = [];

    const surface: A2UISurfaceSnapshot = {
      surfaceId: 'tavern-hud',
      slot: 'hud',
      rootId: 'root',
      dataModel: { note: 'Bring lantern', accept: true },
      components: {
        root: {
          id: 'root',
          component: 'Card',
          props: { title: 'Expedition Ledger' },
          children: ['stat', 'field', 'badStat', 'localBtn', 'turnBtn'],
        },
        stat: {
          id: 'stat',
          component: 'StatBar',
          props: {
            label: 'Elena HP',
            value: { $state: '/actors/elena/hp' },
            max: { $state: '/actors/elena/maxHp' },
          },
        },
        field: {
          id: 'field',
          component: 'TextField',
          props: { label: 'Field Note', value: { $bind: '/note' } },
        },
        // Intentionally invalid StatBar (missing numeric value) degrades without crashing sibling nodes
        badStat: {
          id: 'badStat',
          component: 'StatBar',
          props: { label: 'Broken Stat', value: 'not-a-number' },
        },
        localBtn: {
          id: 'localBtn',
          component: 'Button',
          props: {
            label: 'Equip Lantern',
            action: {
              mode: 'local',
              actionId: 'equip-lantern',
              stateMerge: { equipped: 'lantern' },
              summaryForNextTurn: 'Player equipped brass lantern.',
            },
          },
        },
        turnBtn: {
          id: 'turnBtn',
          component: 'Button',
          props: {
            label: 'Submit Note',
            action: {
              mode: 'turn',
              actionId: 'send-note',
              playerPrompt: 'I hand over my notes.',
              payload: { note: { $bind: '/note' } },
            },
          },
        },
      },
    };

    render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <A2UISurfaceRenderer
          surface={surface}
          publicWorldState={{ actors: { elena: { hp: 16, maxHp: 20 } } }}
          catalog={catalog}
          onDataModelChange={(surfaceId, nextDataModel) => {
            dataUpdates.push({ surfaceId, dataModel: nextDataModel });
          }}
          onAction={(action) => actions.push(action)}
        />
      </LocalizationProvider>,
    );

    expect(screen.getByText('Expedition Ledger')).toBeTruthy();
    expect(screen.getByText('16 / 20')).toBeTruthy();
    expect(screen.getByText(/Invalid props for "StatBar"/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Field Note'), { target: { value: 'Pack rope' } });
    expect(dataUpdates[0]).toEqual({
      surfaceId: 'tavern-hud',
      dataModel: { note: 'Pack rope', accept: true },
    });

    fireEvent.click(screen.getByText('Equip Lantern'));
    fireEvent.click(screen.getByText('Submit Note'));
    expect(actions).toHaveLength(2);
    expect(actions[0]?.mode).toBe('local');
    expect(actions[1]).toEqual({
      mode: 'turn',
      surfaceId: 'tavern-hud',
      actionId: 'send-note',
      playerPrompt: 'I hand over my notes.',
      payload: { note: 'Bring lantern' },
    });

    disposeBuiltIns();
    i18n.dispose();
  });

  it('prevents component cycles, enforces depth limit 12, and supports dynamic plugin catalog components', () => {
    const catalog = createTavernA2UIService();
    const disposeBuiltIns = registerBuiltInA2UICatalog(catalog);
    const i18n = createTestL10n('en-US');

    // Cycle surface: a -> b -> a
    const cycleSurface: A2UISurfaceSnapshot = {
      surfaceId: 'cycle-surf',
      slot: 'inline',
      rootId: 'a',
      dataModel: {},
      components: {
        a: { id: 'a', component: 'Column', children: ['b'] },
        b: { id: 'b', component: 'Column', children: ['a'] },
      },
    };

    const { rerender } = render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <A2UISurfaceRenderer
          surface={cycleSurface}
          publicWorldState={{}}
          catalog={catalog}
          onAction={() => undefined}
        />
      </LocalizationProvider>,
    );
    expect(screen.getByText(/cycle detected/i)).toBeTruthy();

    // Deep chain > 12 levels
    const deepComponents: Record<string, A2UIComponentNode> = {};
    for (let i = 0; i <= 13; i += 1) {
      deepComponents[`n${i}`] = {
        id: `n${i}`,
        component: 'Column',
        ...(i < 13 ? { children: [`n${i + 1}`] } : {}),
      };
    }

    rerender(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <A2UISurfaceRenderer
          surface={{
            surfaceId: 'deep-surf',
            slot: 'inline',
            rootId: 'n0',
            dataModel: {},
            components: deepComponents,
          }}
          publicWorldState={{}}
          catalog={catalog}
          onAction={() => undefined}
        />
      </LocalizationProvider>,
    );
    expect(screen.getByText(/maximum tree depth exceeded/i)).toBeTruthy();

    // Dynamic plugin component registration and disposal
    const disposeCustom = catalog.registerCatalogComponent(
      'RuneSigil',
      z.object({ rune: z.string().min(1) }),
      (props) => <span data-testid="custom-rune">{props.rune}</span>,
    );

    rerender(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <A2UISurfaceRenderer
          surface={{
            surfaceId: 'custom-surf',
            slot: 'inline',
            rootId: 'r1',
            dataModel: {},
            components: {
              r1: { id: 'r1', component: 'RuneSigil', props: { rune: 'ANSUZ' } },
            },
          }}
          publicWorldState={{}}
          catalog={catalog}
          onAction={() => undefined}
        />
      </LocalizationProvider>,
    );
    expect(screen.getByTestId('custom-rune').textContent).toBe('ANSUZ');

    disposeCustom();
    expect(catalog.getComponent('RuneSigil')).toBeUndefined();

    disposeBuiltIns();
    i18n.dispose();
  });
});

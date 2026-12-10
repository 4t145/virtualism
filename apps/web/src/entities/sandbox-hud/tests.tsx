// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { parseCharacterId } from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import {
  composeSandboxSrcDoc,
  parseSandboxInboundMessage,
  SANDBOX_HUD_SURFACE_ID,
  SandboxUiFrame,
} from '../sandbox-hud.ts';
import sandboxHudEnUs from './i18n/en-US.ftl';
import sandboxHudZhCn from './i18n/zh-CN.ftl';

afterEach(() => {
  cleanup();
});

describe('entities/sandbox-hud', () => {
  it('composes srcDoc with window.Virtualism bridge and strictly validates inbound postMessage payloads with Zod', () => {
    const snippetDoc = composeSandboxSrcDoc('<div id="hp">10</div>');
    expect(snippetDoc).toContain('<!doctype html>');
    expect(snippetDoc).toContain('window.Virtualism=Object.freeze');
    expect(snippetDoc.indexOf('window.Virtualism')).toBeLessThan(
      snippetDoc.indexOf('<div id="hp">10</div>'),
    );

    const fullHtmlDoc = composeSandboxSrcDoc(
      '<!doctype html><html><head><title>HUD</title></head><body><main>OK</main></body></html>',
    );
    expect(fullHtmlDoc.indexOf('window.Virtualism')).toBeGreaterThan(fullHtmlDoc.indexOf('<head>'));
    expect(fullHtmlDoc.indexOf('window.Virtualism')).toBeLessThan(fullHtmlDoc.indexOf('<title>'));

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:local-action',
        actionId: 'drink_potion',
        stateMerge: { hp: { $delta: 10 } },
        summaryForNextTurn: 'Player drank a healing potion (+10 HP).',
      }),
    ).toEqual({
      type: 'virtualism:local-action',
      actionId: 'drink_potion',
      stateMerge: { hp: { $delta: 10 } },
      summaryForNextTurn: 'Player drank a healing potion (+10 HP).',
    });

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:prompt',
        prompt: 'Inspect the cracked lantern.',
      }),
    ).toEqual({
      type: 'virtualism:prompt',
      prompt: 'Inspect the cracked lantern.',
    });

    // Rejects unknown types, empty prompts, or non-object stateMerge
    expect(parseSandboxInboundMessage({ type: 'unknown', prompt: 'hi' })).toBeUndefined();
    expect(
      parseSandboxInboundMessage({ type: 'virtualism:prompt', prompt: '   ' }),
    ).toBeUndefined();
    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:local-action',
        actionId: 'bad',
        stateMerge: 'not-an-object',
        summaryForNextTurn: 'bad',
      }),
    ).toBeUndefined();
  });

  it('renders cross-origin-isolated <iframe sandbox="allow-scripts"> without allow-same-origin and bridges verified postMessage calls', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });

    const onLocalAction = vi.fn();
    const onSendPrompt = vi.fn();
    const elenaId = parseCharacterId('elena');

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{
              title: 'Tactical Compass',
              heightPx: 240,
              html: '<div id="hud">Compass</div>',
            }}
            publicWorldState={{ hp: 20, maxHp: 24 }}
            turn={3}
            actors={{
              [elenaId]: {
                id: elenaId,
                version: '1.0.0',
                name: 'Elena',
                persona: { coreIdentity: 'Warm tavern host' },
                presentation: { accentHue: 35 },
              },
            }}
            onLocalAction={onLocalAction}
            onSendPrompt={onSendPrompt}
          />
        </LocalizationProvider>,
      );

      expect(container.querySelector('[data-sandbox-ui-frame="true"]')).not.toBeNull();
      expect(
        container.querySelector('[data-sandbox-isolated-badge="true"]')?.textContent,
      ).toContain('Sandboxed UI');

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      // CRITICAL SECURITY INVARIANT: sandbox MUST be strictly "allow-scripts", NEVER "allow-same-origin"
      expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(iframe?.getAttribute('sandbox')).not.toContain('allow-same-origin');
      expect(iframe?.getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(iframe?.getAttribute('srcdoc')).toContain('window.Virtualism');

      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
        fireEvent.load(iframe);
      }

      expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'virtualism:state',
          publicWorldState: { hp: 20, maxHp: 24 },
          turn: 3,
        }),
        '*',
      );

      // Untrusted source is strictly ignored
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          data: { type: 'virtualism:prompt', prompt: 'Should be ignored' },
        }),
      );
      expect(onSendPrompt).not.toHaveBeenCalled();

      // Verified iframe source dispatches local-action and prompt cleanly
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:local-action',
            actionId: 'toggle_lantern',
            stateMerge: { lanternLit: true },
            summaryForNextTurn: 'Player lit the storm lantern.',
          },
        }),
      );
      expect(onLocalAction).toHaveBeenCalledWith({
        surfaceId: SANDBOX_HUD_SURFACE_ID,
        actionId: 'toggle_lantern',
        stateMerge: { lanternLit: true },
        summaryForNextTurn: 'Player lit the storm lantern.',
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:prompt',
            prompt: 'Step onto the rain-slicked pier.',
          },
        }),
      );
      expect(onSendPrompt).toHaveBeenCalledWith('Step onto the rain-slicked pier.');

      // Collapsing unmounts the iframe cleanly
      const toggleBtn = container.querySelector('[data-sandbox-ui-toggle="true"]');
      expect(toggleBtn).not.toBeNull();
      if (toggleBtn instanceof HTMLElement) {
        fireEvent.click(toggleBtn);
      }
      expect(container.querySelector('iframe')).toBeNull();
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
    }
  });
});

// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { formatCasAssetUri, parseCasSha256, SessionId } from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernA2UIService } from '../../entities/a2ui-surface.ts';
import mechanicRollEnUs from '../../entities/mechanic-roll/i18n/en-US.ftl';
import mechanicRollZhCn from '../../entities/mechanic-roll/i18n/zh-CN.ftl';
import narrativeTurnEnUs from '../../entities/narrative-turn/i18n/en-US.ftl';
import narrativeTurnZhCn from '../../entities/narrative-turn/i18n/zh-CN.ftl';
import type {
  NarrativeTurn,
  StoryGeneratedImageEntry,
  TurnToolInvocation,
} from '../../entities/narrative-turn.ts';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../../shared/live-session.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import type { RegenerateStoryImageInput } from '../../shared/story-ui.ts';
import { createTavernThemeService } from '../../shared/theme.ts';
import { type TavernShellContextValue, TavernShellProvider } from '../../shared/ui.ts';
import chatThreadEnUs from './i18n/en-US.ftl';
import chatThreadZhCn from './i18n/zh-CN.ftl';
import { splitMarkdownWithCasImages } from './model/story-images.ts';
import { partitionNarrativeToolCalls } from './model/tool-call-groups.ts';
import { buildVirtualTurnItems } from './model/virtual-items.ts';
import { TurnRow } from './ui/turn-row.tsx';

function extractFtlMessageIds(ftlSource: string): readonly string[] {
  const ids: string[] = [];
  for (const line of ftlSource.split('\n')) {
    const match = /^([a-z][a-z0-9-]*)\s*=/.exec(line);
    if (match?.[1] !== undefined) {
      ids.push(match[1]);
    }
  }
  return ids.sort();
}

function makeToolCall(
  callId: string,
  name: string,
  status: TurnToolInvocation['status'],
  extra?: Partial<TurnToolInvocation>,
): TurnToolInvocation {
  return {
    callId,
    step: 1,
    name,
    argumentsRaw: '{}',
    status,
    ...extra,
  };
}

function makeTurn(turn: number, toolCalls: readonly TurnToolInvocation[]): NarrativeTurn {
  return {
    turn,
    status: toolCalls.some((c) => c.status === 'running') ? 'streaming' : 'completed',
    reasoning: [],
    segments: [],
    roomEntries: [],
    toolCalls,
  };
}

function createTestHarness(locale: 'zh-CN' | 'en-US' = 'zh-CN') {
  const i18nCtrl = createTavernI18nService({ initialLocale: locale });
  const disposers = [
    i18nCtrl.service.registerResources({
      namespace: 'entities.narrative-turn',
      resources: { 'zh-CN': narrativeTurnZhCn, 'en-US': narrativeTurnEnUs },
    }),
    i18nCtrl.service.registerResources({
      namespace: 'entities.mechanic-roll',
      resources: { 'zh-CN': mechanicRollZhCn, 'en-US': mechanicRollEnUs },
    }),
    i18nCtrl.service.registerResources({
      namespace: 'widgets.chat-thread',
      resources: { 'zh-CN': chatThreadZhCn, 'en-US': chatThreadEnUs },
    }),
  ];
  const themeCtrl = createTavernThemeService();
  const a2ui = createTavernA2UIService();
  const liveSession = createTavernLiveSessionBridge();
  const rpc = createTavernRpcClient({
    async call() {
      return { ok: false, error: { code: 'UNUSED', message: 'unused', details: {} } };
    },
  });
  const sid = SessionId('sess-chat-thread-test');
  const shellValue: TavernShellContextValue = {
    theme: themeCtrl.service,
    i18n: i18nCtrl.service,
    a2ui,
    liveSession,
    rpc,
    remote: {} as TavernShellContextValue['remote'],
    activePanel: 'chat',
    previousWorkspacePanel: 'chat',
    activeSettingsSection: 'appearance',
    setActivePanel: () => undefined,
    openSettings: () => undefined,
    setSettingsSection: () => undefined,
    exitSettings: () => undefined,
    activeSessionId: sid,
    setActiveSessionId: () => undefined,
    renderSlot: () => null,
    SessionProvider: ({ children }) => <>{children}</>,
  };

  return {
    sid,
    i18nCtrl,
    shellValue,
    dispose() {
      for (const dispose of disposers) {
        dispose();
      }
      i18nCtrl.dispose();
    },
  };
}

describe('widgets/chat-thread tool call collapsing & virtual sizing', () => {
  afterEach(() => {
    cleanup();
  });

  it('maintains 100% Fluent message key parity for narrative-turn and chat-thread bundles', () => {
    expect(extractFtlMessageIds(narrativeTurnZhCn)).toEqual(
      extractFtlMessageIds(narrativeTurnEnUs),
    );
    expect(extractFtlMessageIds(chatThreadZhCn)).toEqual(extractFtlMessageIds(chatThreadEnUs));
  });

  it('renders a single tool call directly standalone without a collapsible group wrapper', () => {
    const harness = createTestHarness('en-US');
    try {
      const turn = makeTurn(1, [
        makeToolCall('dice-solo', 'resolve_mechanic', 'success', {
          resultJson: {
            mechanicId: 'dice_check',
            total: 17,
            dc: 14,
            outcome: 'success',
            rolls: [15],
          },
        }),
      ]);
      const view = render(
        <LocalizationProvider l10n={harness.i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={harness.shellValue}>
            <TurnRow sessionId={harness.sid} characters={{}} turn={turn} />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(view.container.querySelector('[data-narrative-tool-group="true"]')).toBeNull();
      expect(view.container.textContent).toContain('Dice Check');
      expect(view.container.textContent).toContain('Total 17');
    } finally {
      harness.dispose();
    }
  });

  it('collapses 2+ consecutive narrative tool calls by default, streams running cards while collapsed, and expands/collapses on click', () => {
    const harness = createTestHarness('zh-CN');
    try {
      const diceCall = makeToolCall('call-dice-1', 'resolve_mechanic', 'success', {
        resultJson: {
          mechanicId: 'dice_check',
          total: 18,
          dc: 12,
          outcome: 'success',
          rolls: [16],
        },
      });
      const memoryCall = makeToolCall('call-mem-1', 'resolve_mechanic', 'success', {
        resultJson: { mechanicId: 'recall_memory', matches: [{ id: 'm1' }, { id: 'm2' }] },
      });
      const commitRunningCall = makeToolCall('call-commit-1', 'commit_turn_effects', 'running');
      const commitSettledCall = makeToolCall('call-commit-1', 'commit_turn_effects', 'success', {
        resultJson: { notes: [] },
      });

      const streamingTurn = makeTurn(2, [diceCall, memoryCall, commitRunningCall]);
      const view = render(
        <LocalizationProvider l10n={harness.i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={harness.shellValue}>
            <TurnRow sessionId={harness.sid} characters={{}} turn={streamingTurn} />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const groupEl = view.container.querySelector('[data-narrative-tool-group="true"]');
      expect(groupEl).not.toBeNull();
      expect(groupEl?.getAttribute('data-narrative-tool-group-count')).toBe('3');
      const toggleBtn = view.container.querySelector(
        '[data-narrative-toggle-tool-group="turn-2:call-dice-1"]',
      );
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(toggleBtn?.textContent).toContain('2/3');

      // While collapsed and streaming, only the running card renders below the header
      expect(view.container.textContent).toContain('状态同步');
      expect(view.container.textContent).not.toContain('骰点检定');
      expect(view.container.textContent).not.toContain('记忆召回');

      // Once all 3 settle, all individual cards fold away into the compact summary header
      const settledTurn = makeTurn(2, [diceCall, memoryCall, commitSettledCall]);
      view.rerender(
        <LocalizationProvider l10n={harness.i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={harness.shellValue}>
            <TurnRow sessionId={harness.sid} characters={{}} turn={settledTurn} />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(toggleBtn?.textContent).toContain('3');
      expect(view.container.textContent).not.toContain('骰点检定');
      expect(view.container.textContent).not.toContain('记忆召回');
      expect(view.container.textContent).not.toContain('状态同步');

      // Click toggle -> expands and renders all 3 MechanicRollCards
      if (toggleBtn instanceof HTMLButtonElement) {
        fireEvent.click(toggleBtn);
      }
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');
      expect(view.container.textContent).toContain('骰点检定');
      expect(view.container.textContent).toContain('记忆召回');
      expect(view.container.textContent).toContain('状态同步');

      // Click toggle again -> collapses back cleanly
      if (toggleBtn instanceof HTMLButtonElement) {
        fireEvent.click(toggleBtn);
      }
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(view.container.textContent).not.toContain('骰点检定');
      expect(view.container.textContent).not.toContain('记忆召回');
      expect(view.container.textContent).not.toContain('状态同步');
    } finally {
      harness.dispose();
    }
  });

  it('keeps error calls and trailing singleton calls directly visible while grouping adjacent 2+ non-error calls', () => {
    const harness = createTestHarness('en-US');
    try {
      const turn = makeTurn(3, [
        makeToolCall('c-1', 'resolve_mechanic', 'success', {
          resultJson: {
            mechanicId: 'dice_check',
            total: 11,
            dc: 10,
            outcome: 'success',
            rolls: [9],
          },
        }),
        makeToolCall('c-2', 'resolve_mechanic', 'success', {
          resultJson: { mechanicId: 'recall_memory', matches: [{ id: 'm1' }] },
        }),
        makeToolCall('c-err', 'resolve_mechanic', 'error', {
          resultJson: { mechanicId: 'reveal_secret', unlocked: false, secretPath: 'vault.code' },
        }),
        makeToolCall('c-tail', 'commit_turn_effects', 'success', {
          resultJson: { notes: [] },
        }),
      ]);

      const view = render(
        <LocalizationProvider l10n={harness.i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={harness.shellValue}>
            <TurnRow sessionId={harness.sid} characters={{}} turn={turn} />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const groups = view.container.querySelectorAll('[data-narrative-tool-group="true"]');
      expect(groups).toHaveLength(1);
      expect(groups[0]?.getAttribute('data-narrative-tool-group-count')).toBe('2');

      // First two calls are collapsed away
      expect(view.container.textContent).not.toContain('Dice Check');
      expect(view.container.textContent).not.toContain('Memory Recall');
      // Error call and trailing singleton remain directly surfaced
      expect(view.container.textContent).toContain('Condition Check');
      expect(view.container.textContent).toContain('State Sync');
    } finally {
      harness.dispose();
    }
  });

  it('estimates compact virtual heights for collapsed narrative tool batches and active running cards', () => {
    const emptyTurn = makeTurn(1, []);
    const singleToolTurn = makeTurn(2, [makeToolCall('t-1', 'commit_turn_effects', 'success')]);
    const settledBatchTurn = makeTurn(3, [
      makeToolCall('b-1', 'resolve_mechanic', 'success'),
      makeToolCall('b-2', 'resolve_mechanic', 'success'),
      makeToolCall('b-3', 'resolve_mechanic', 'success'),
      makeToolCall('b-4', 'commit_turn_effects', 'success'),
    ]);
    const streamingBatchTurn = makeTurn(4, [
      makeToolCall('s-1', 'resolve_mechanic', 'success'),
      makeToolCall('s-2', 'resolve_mechanic', 'success'),
      makeToolCall('s-3', 'commit_turn_effects', 'running'),
    ]);
    const splitErrorTurn = makeTurn(5, [
      makeToolCall('e-1', 'resolve_mechanic', 'success'),
      makeToolCall('e-2', 'resolve_mechanic', 'success'),
      makeToolCall('e-err', 'resolve_mechanic', 'error'),
      makeToolCall('e-3', 'commit_turn_effects', 'success'),
      makeToolCall('e-4', 'render_a2ui', 'success'),
    ]);

    expect(partitionNarrativeToolCalls(5, splitErrorTurn.toolCalls).map((s) => s.kind)).toEqual([
      'group',
      'standalone',
      'group',
    ]);

    const items = buildVirtualTurnItems([
      emptyTurn,
      singleToolTurn,
      settledBatchTurn,
      streamingBatchTurn,
      splitErrorTurn,
    ]);

    const baseHeight = items[0]?.estimatedHeightPx ?? 0;
    const singleHeight = items[1]?.estimatedHeightPx ?? 0;
    const settledBatchHeight = items[2]?.estimatedHeightPx ?? 0;
    const streamingBatchHeight = items[3]?.estimatedHeightPx ?? 0;
    const splitErrorHeight = items[4]?.estimatedHeightPx ?? 0;

    // Single tool contributes 1 card height (72px)
    expect(singleHeight - baseHeight).toBe(72);
    // 4 consecutive settled calls collapse to 1 compact group header (44px) instead of 4 * 72 = 288px
    expect(settledBatchHeight - baseHeight).toBe(44);
    // 2 settled + 1 running inside a batch = 1 group header (44px) + 1 running card (72px) = 116px
    expect(streamingBatchHeight - baseHeight).toBe(116);
    // group (44) + error standalone (72) + group (44) = 160px
    expect(splitErrorHeight - baseHeight).toBe(160);
  });

  it('splits standalone CAS story images outside code blocks and supports 1-click same-prompt regen, inline edit-prompt regen, error alerts, and legacy images without prompt metadata', async () => {
    const uriA = formatCasAssetUri(parseCasSha256('a'.repeat(64)));
    const uriB = formatCasAssetUri(parseCasSha256('b'.repeat(64)));
    const uriLegacy = formatCasAssetUri(parseCasSha256('c'.repeat(64)));

    // Pure parser preserves inline/fenced code spans while splitting live CAS embeds
    const parsedBlocks = splitMarkdownWithCasImages(
      [
        'Rain falls softly.',
        `![Harbor Pier](${uriA})`,
        `Inline example \`![Ignore](${uriA})\` stays code.`,
        '```md',
        `![Fenced](${uriA})`,
        '```',
      ].join('\n'),
    );
    expect(parsedBlocks.filter((b) => b.kind === 'cas-image')).toEqual([
      { kind: 'cas-image', uri: uriA, alt: 'Harbor Pier' },
    ]);

    const harness = createTestHarness('zh-CN');
    try {
      const regenCalls: RegenerateStoryImageInput[] = [];
      let shouldFailNext = false;
      const onRegenerateImage = vi.fn(
        async (input: Readonly<RegenerateStoryImageInput>): Promise<StoryGeneratedImageEntry> => {
          regenCalls.push(input);
          if (shouldFailNext) {
            shouldFailNext = false;
            throw new Error('COMFYUI_OFFLINE');
          }
          return {
            rootUri: uriA,
            uri: uriB,
            turn: input.turn ?? 1,
            prompt: input.prompt,
            ...(input.negativePrompt !== undefined ? { negativePrompt: input.negativePrompt } : {}),
            aspectRatio: input.aspectRatio ?? '16:9',
            ...(input.label !== undefined ? { label: input.label } : {}),
            regenCount: 1,
          };
        },
      );

      const initialEntry: StoryGeneratedImageEntry = {
        rootUri: uriA,
        uri: uriA,
        turn: 1,
        prompt: 'Lantern harbor pier in rain',
        negativePrompt: 'blurry',
        aspectRatio: '16:9',
        label: 'Harbor Pier',
        regenCount: 0,
      };
      const turnWithKnownImage: NarrativeTurn = {
        turn: 1,
        status: 'completed',
        reasoning: [],
        segments: [
          {
            kind: 'narration',
            id: 'seg-img-1',
            markdown: `Mist drifts over the water.\n![Harbor Pier](${uriA})\nA distant bell tolls.`,
            closed: true,
          },
        ],
        roomEntries: [],
        toolCalls: [],
        generatedImages: [initialEntry],
      };

      const view = render(
        <LocalizationProvider l10n={harness.i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={harness.shellValue}>
            <TurnRow
              sessionId={harness.sid}
              characters={{}}
              turn={turnWithKnownImage}
              generatedImages={{ [uriA]: initialEntry }}
              onRegenerateImage={onRegenerateImage}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. Same-prompt 1-click regenerate button is enabled and forwards full prompt metadata
      const sameBtn = view.container.querySelector('[data-regen-story-image="same"]');
      expect(sameBtn).toBeInstanceOf(HTMLButtonElement);
      expect((sameBtn as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(sameBtn as HTMLButtonElement);

      await waitFor(() => {
        expect(regenCalls).toHaveLength(1);
      });
      expect(regenCalls[0]).toEqual({
        targetUri: uriA,
        turn: 1,
        prompt: 'Lantern harbor pier in rain',
        negativePrompt: 'blurry',
        aspectRatio: '16:9',
        label: 'Harbor Pier',
      });

      // 2. Clicking Edit Prompt opens pre-filled editor; editing prompt, negativePrompt, and aspectRatio submits updated payload
      const editBtn = view.container.querySelector('[data-regen-story-image="edit"]');
      expect(editBtn).toBeInstanceOf(HTMLButtonElement);
      fireEvent.click(editBtn as HTMLButtonElement);

      const promptInput = view.container.querySelector(
        '[data-story-image-prompt-input="true"]',
      ) as HTMLTextAreaElement | null;
      const negativeInput = view.container.querySelector(
        '[data-story-image-negative-input="true"]',
      ) as HTMLInputElement | null;
      const ratio34Btn = view.container.querySelector('[data-story-image-aspect="3:4"]');
      expect(promptInput?.value).toBe('Lantern harbor pier in rain');
      expect(negativeInput?.value).toBe('blurry');
      expect(ratio34Btn).toBeInstanceOf(HTMLButtonElement);

      fireEvent.change(promptInput as HTMLTextAreaElement, {
        target: { value: 'Golden sunrise over calm harbor' },
      });
      fireEvent.change(negativeInput as HTMLInputElement, {
        target: { value: 'fog, dark shadows' },
      });
      fireEvent.click(ratio34Btn as HTMLButtonElement);

      // Trigger failure first -> dismissible role="alert" displays backend error
      shouldFailNext = true;
      const confirmBtn = view.container.querySelector('[data-confirm-edit-regen-image="true"]');
      expect(confirmBtn).toBeInstanceOf(HTMLButtonElement);
      fireEvent.click(confirmBtn as HTMLButtonElement);

      await waitFor(() => {
        const alert = view.container.querySelector(
          '[role="alert"][data-story-image-regen-error="true"]',
        );
        expect(alert?.textContent).toContain('COMFYUI_OFFLINE');
      });
      const dismissBtn = view.container.querySelector('[data-dismiss-story-image-error="true"]');
      expect(dismissBtn).toBeInstanceOf(HTMLButtonElement);
      fireEvent.click(dismissBtn as HTMLButtonElement);
      expect(view.container.querySelector('[data-story-image-regen-error="true"]')).toBeNull();

      // Retry confirm -> succeeds and closes inline editor
      fireEvent.click(confirmBtn as HTMLButtonElement);
      await waitFor(() => {
        expect(regenCalls).toHaveLength(3);
        expect(view.container.querySelector('[data-story-image-editor]')).toBeNull();
      });
      expect(regenCalls[2]).toEqual({
        targetUri: uriA,
        turn: 1,
        prompt: 'Golden sunrise over calm harbor',
        negativePrompt: 'fog, dark shadows',
        aspectRatio: '3:4',
        label: 'Harbor Pier',
      });

      // 3. Legacy CAS image with NO generate_image metadata disables same-prompt button,
      // while Edit Prompt lets the user enter a fresh prompt and regenerate!
      const legacyTurn: NarrativeTurn = {
        turn: 2,
        status: 'completed',
        reasoning: [],
        segments: [
          {
            kind: 'narration',
            id: 'seg-legacy',
            markdown: `![Old Sketch](${uriLegacy})`,
            closed: true,
          },
        ],
        roomEntries: [],
        toolCalls: [],
      };
      view.rerender(
        <LocalizationProvider l10n={harness.i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={harness.shellValue}>
            <TurnRow
              sessionId={harness.sid}
              characters={{}}
              turn={legacyTurn}
              generatedImages={{}}
              onRegenerateImage={onRegenerateImage}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const legacySameBtn = view.container.querySelector(
        '[data-regen-story-image="same"]',
      ) as HTMLButtonElement | null;
      const legacyEditBtn = view.container.querySelector(
        '[data-regen-story-image="edit"]',
      ) as HTMLButtonElement | null;
      expect(legacySameBtn?.disabled).toBe(true);
      expect(legacyEditBtn?.disabled).toBe(false);

      fireEvent.click(legacyEditBtn as HTMLButtonElement);
      const legacyPromptInput = view.container.querySelector(
        '[data-story-image-prompt-input="true"]',
      ) as HTMLTextAreaElement | null;
      expect(legacyPromptInput?.value).toBe('');
      fireEvent.change(legacyPromptInput as HTMLTextAreaElement, {
        target: { value: 'Fresh watercolor sketch of old tavern' },
      });
      const legacyConfirm = view.container.querySelector(
        '[data-confirm-edit-regen-image="true"]',
      ) as HTMLButtonElement | null;
      expect(legacyConfirm?.disabled).toBe(false);
      fireEvent.click(legacyConfirm as HTMLButtonElement);
      await waitFor(() => {
        expect(regenCalls).toHaveLength(4);
      });
      expect(regenCalls[3]).toEqual({
        targetUri: uriLegacy,
        turn: 2,
        prompt: 'Fresh watercolor sketch of old tavern',
        aspectRatio: '16:9',
        label: 'Old Sketch',
      });
    } finally {
      harness.dispose();
    }
  });
});

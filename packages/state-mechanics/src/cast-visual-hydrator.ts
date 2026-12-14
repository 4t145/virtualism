import type AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model';
import { createUserMessage, type ImageBlock, type UserMessage } from '@deepseek-ai/dsh-llm';
import type {
  StoryPreStepVisualHydrator,
  StoryPreStepVisualHydratorInput,
} from '@virtualism/prompt-composer';
import {
  type AssetUri,
  compareUtf16,
  extractCasSha256,
  isCasAssetUri,
  isPlainObject,
  type VirtualismAssetsServiceFace,
} from '@virtualism/shared';
import type { StudioAttachmentsFace } from './studio-agent.ts';

export const MAX_HYDRATED_STORY_CAST_PORTRAITS = 6;

type RasterImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface CastVisualHydratorDeps {
  readonly assets: Pick<VirtualismAssetsServiceFace, 'readCasAsset' | 'readAsset'>;
  readonly getAttachments?: () => unknown;
  readonly getLlm?: () => unknown;
  readonly getAgentDefaultModel?: () => AgentDefaultModelConfig | undefined;
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function isRasterImageMediaType(mimeType: string): mimeType is RasterImageMediaType {
  return (
    mimeType === 'image/png' ||
    mimeType === 'image/jpeg' ||
    mimeType === 'image/webp' ||
    mimeType === 'image/gif'
  );
}

function isImageAttachmentRef(value: unknown): value is ImageBlock['attachment'] {
  return (
    isPlainObject(value) &&
    typeof value['attachmentId'] === 'string' &&
    typeof value['mediaType'] === 'string'
  );
}

function resolveAttachmentsFace(raw: unknown): StudioAttachmentsFace | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const saveImagesFn: unknown = Reflect.get(raw, 'saveImages');
  if (typeof saveImagesFn !== 'function') {
    return undefined;
  }
  return {
    async saveImages(inputs) {
      const result: unknown = await Reflect.apply(saveImagesFn, raw, [inputs]);
      if (!Array.isArray(result)) {
        return [];
      }
      return result.filter(isImageAttachmentRef);
    },
  };
}

async function checkModelSupportsImageInput(
  rawLlm: unknown,
  provider: string,
  model: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (typeof rawLlm !== 'object' || rawLlm === null) {
    return false;
  }
  const resolveModelInfoFn: unknown = Reflect.get(rawLlm, 'resolveModelInfo');
  if (typeof resolveModelInfoFn !== 'function') {
    return false;
  }
  try {
    const info: unknown = await Reflect.apply(resolveModelInfoFn, rawLlm, [
      provider,
      model,
      signal,
    ]);
    if (!isPlainObject(info) || !Array.isArray(info['inputModalities'])) {
      return false;
    }
    return info['inputModalities'].some((item) => item === 'image');
  } catch (err: unknown) {
    if (signal.aborted) {
      throw err;
    }
    return false;
  }
}

function hasExistingCastVisualRosterMessage(
  input: Readonly<StoryPreStepVisualHydratorInput>,
): boolean {
  for (const event of input.committedEvents) {
    if (
      event.type === 'user/message' &&
      event.data.source.kind === 'virtualism:cast-visual-roster'
    ) {
      return true;
    }
  }
  for (const msg of input.messages) {
    if (msg.source.kind === 'virtualism:cast-visual-roster') {
      return true;
    }
  }
  return false;
}

/**
 * Creates a once-per-session multimodal pre-step hydrator for narrative gameplay sessions.
 * When the active conversation LLM advertises `'image'` in `inputModalities` and the locked
 * scenario has cast portraits (`presentation.avatar` / `sprites`), prepends one immutable
 * `virtualism:cast-visual-roster` message on the first turn so narrative prose descriptions
 * and visual prompts stay visually aligned with the cast artwork while preserving 100%
 * Prefix KV-Cache stability on all subsequent turns.
 */
export function createCastVisualHydrator(
  deps: Readonly<CastVisualHydratorDeps>,
): StoryPreStepVisualHydrator {
  return async (
    input: Readonly<StoryPreStepVisualHydratorInput>,
  ): Promise<UserMessage | undefined> => {
    input.signal.throwIfAborted();

    if (hasExistingCastVisualRosterMessage(input)) {
      return undefined;
    }

    const candidates: Array<{
      readonly id: string;
      readonly name: string;
      readonly uri: AssetUri;
    }> = [];
    const sortedCharacters = Object.values(input.lock.characterSnapshots).sort((a, b) =>
      compareUtf16(a.id, b.id),
    );
    for (const actor of sortedCharacters) {
      let uri = actor.presentation.avatar;
      if (uri === undefined && actor.presentation.sprites !== undefined) {
        const firstSpriteKey = Object.keys(actor.presentation.sprites).sort(compareUtf16)[0];
        if (firstSpriteKey !== undefined) {
          uri = actor.presentation.sprites[firstSpriteKey];
        }
      }
      if (uri !== undefined) {
        candidates.push({ id: actor.id, name: actor.name, uri });
      }
      if (candidates.length >= MAX_HYDRATED_STORY_CAST_PORTRAITS) {
        break;
      }
    }

    if (candidates.length === 0) {
      return undefined;
    }

    const attachments = resolveAttachmentsFace(deps.getAttachments?.());
    if (attachments === undefined) {
      return undefined;
    }

    const fallbackSelection = deps.getAgentDefaultModel?.()?.currentSelection();
    const provider = input.agentOptions?.provider ?? fallbackSelection?.provider;
    const model = input.agentOptions?.model ?? fallbackSelection?.model;
    if (provider === undefined || model === undefined) {
      return undefined;
    }

    const supportsVision = await checkModelSupportsImageInput(
      deps.getLlm?.(),
      provider,
      model,
      input.signal,
    );
    input.signal.throwIfAborted();
    if (!supportsVision) {
      return undefined;
    }

    const blocks: Array<{ readonly type: 'text'; readonly text: string } | ImageBlock> = [
      {
        type: 'text',
        text: '<cast_visual_references>\nCanonical visual reference portraits for cast characters (keep narrative descriptions of hair, eye color, attire, and visual traits consistent with these portraits):',
      },
    ];
    let attachedCount = 0;

    for (const candidate of candidates) {
      const blob =
        deps.assets.readAsset !== undefined
          ? await deps.assets.readAsset(candidate.uri, input.signal)
          : isCasAssetUri(candidate.uri)
            ? await deps.assets.readCasAsset(extractCasSha256(candidate.uri), input.signal)
            : undefined;
      input.signal.throwIfAborted();
      if (blob === undefined || !isRasterImageMediaType(blob.mimeType)) {
        continue;
      }

      try {
        const saved = await attachments.saveImages([
          {
            data: blob.bytes,
            mediaType: blob.mimeType,
            name: `${candidate.id}-portrait`,
          },
        ]);
        input.signal.throwIfAborted();
        const attachment = saved[0];
        if (attachment === undefined) {
          continue;
        }
        blocks.push({
          type: 'text',
          text: `<actor_portrait id="${escapeXmlAttr(candidate.id)}" name="${escapeXmlAttr(candidate.name)}" uri="${escapeXmlAttr(candidate.uri)}" />`,
        });
        blocks.push({
          type: 'image',
          attachment,
        });
        attachedCount += 1;
      } catch (err: unknown) {
        if (input.signal.aborted) {
          throw err;
        }
      }
    }

    if (attachedCount === 0) {
      return undefined;
    }

    blocks.push({
      type: 'text',
      text: '</cast_visual_references>',
    });

    return createUserMessage({
      content: blocks,
      source: {
        kind: 'virtualism:cast-visual-roster',
        turn: input.turn,
      },
    });
  };
}

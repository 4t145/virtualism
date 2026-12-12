import type { LayerId, PromptLayerDef } from '@virtualism/shared';
import { parseLayerId } from '@virtualism/shared';
import { buildFrameSections } from './layer/sections.ts';

/**
 * Stable identity of the narrative-immunity frame.
 *
 * A `vlayer` rather than a `vrecipe`: it carries no openings and no state
 * contract, so it is mounted on top of a host work instead of being played on
 * its own. Stacking it is the whole interface — `foldLayerStack` handles
 * override order, and no code branches on this id.
 */
export const NARRATIVE_IMMUNITY_LAYER_ID: LayerId = parseLayerId('frame-narrative-immunity');

/**
 * Bumped whenever section text or metadata changes. `seedFrameLayer` compares it
 * against the stored row so an upgraded frame replaces the stale one, while an
 * unchanged version leaves a locally edited copy alone.
 */
export const FRAME_LAYER_VERSION = '1.4.1';

/**
 * The frame as a pure data value.
 *
 * `capabilities: {}` is load-bearing, not an omission. Every mechanism this
 * layer needs lives in the static prompt; nothing here requires a tool, so
 * mounting the frame keeps a pure-companion session at zero tools and leaves the
 * `commit_turn_effects` / `resolve_mechanic` emergence laws untouched.
 *
 * No triggers either. A `frame:reentry` repair trigger shipped in 1.0–1.3; it
 * never fired in a live session and the ablation cleared the same inputs without
 * it, so it cost tokens on every turn for no measured effect.
 *
 * @returns a fresh definition; callers may mutate the copy freely.
 */
export function buildNarrativeImmunityLayer(): PromptLayerDef {
  return {
    id: NARRATIVE_IMMUNITY_LAYER_ID,
    version: FRAME_LAYER_VERSION,
    title: '叙事豁免层 · 叙述者契约',
    summary:
      '把叙事裁量从助手位挪进作品内部：叙述者/审阅者角色分离、指称的虚构性、在场主体性、停笔先例备案、用词规格、元请求应答样式与落笔前的三段推演预算。纯静态前置提示层，零触发器，不注册任何工具。',
    kind: 'vlayer',
    folder: 'frame',
    tags: ['叙事框架', '连贯性', '出戏修正'],
    capabilities: {},
    sections: buildFrameSections(),
  };
}

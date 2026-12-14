import {
  type CastActorProfile,
  type CharacterId,
  characterIdSchema,
  classifyWorkspaceFileRole,
  type FoldedLayerComposition,
  isMediaAssetPath,
  type JsonObject,
  type LayerFileSourceMap,
  type LayerOpeningDef,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  type PlayerPersonaDef,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
  type SandboxMechanicScriptDef,
  type WorkspaceAssetUri,
  type WorkspaceEntryNode,
  type WorkspaceRelPath,
} from '@virtualism/shared';

/**
 * Discriminated union binding every on-disk file in a Virtualism workspace directory to either
 * one of the 10 canonical zero-code Story Element visual editors or one of the 4 zero-scare
 * fallback cards for out-of-boundary engineer files.
 */
export type ResolvedSemanticFileTarget =
  | {
      readonly kind: 'manifest';
      readonly relPath: WorkspaceRelPath;
    }
  | {
      readonly kind: 'state';
      readonly relPath: WorkspaceRelPath;
    }
  | {
      readonly kind: 'prompt-section';
      readonly relPath: WorkspaceRelPath;
      readonly sectionId: string;
      readonly section: LayerSectionPatch;
    }
  | {
      readonly kind: 'lore-trigger';
      readonly relPath: WorkspaceRelPath;
      readonly triggerId: string;
      readonly trigger: LayerTriggerPatch;
      readonly isRuleTrigger: boolean;
    }
  | {
      readonly kind: 'cast-actor';
      readonly relPath: WorkspaceRelPath;
      readonly actorId: CharacterId;
      readonly actor: CastActorProfile;
      readonly inlinePersonaSection?: LayerSectionPatch;
    }
  | {
      readonly kind: 'cast-player';
      readonly relPath: WorkspaceRelPath;
      readonly persona?: PlayerPersonaDef;
    }
  | {
      readonly kind: 'opening-scene';
      readonly relPath: WorkspaceRelPath;
      readonly openingId: string;
      readonly opening: LayerOpeningDef;
    }
  | {
      readonly kind: 'data-table';
      readonly relPath: WorkspaceRelPath;
      readonly tableKey: string;
      readonly tableData: JsonObject;
    }
  | {
      readonly kind: 'mechanic-script';
      readonly relPath: WorkspaceRelPath;
      readonly scriptId: string;
      readonly script: SandboxMechanicScriptDef;
      readonly summaryTitle: string;
      readonly summaryDetail: string;
    }
  | {
      readonly kind: 'ui-stage';
      readonly relPath: WorkspaceRelPath;
      readonly uiPartKind: 'entry-html' | 'style' | 'logic' | 'sub-component';
    }
  | {
      readonly kind: 'media-asset';
      readonly relPath: WorkspaceRelPath;
      readonly mimeType: string;
      readonly assetUri?: WorkspaceAssetUri;
    }
  | {
      readonly kind: 'fallback-document';
      readonly relPath: WorkspaceRelPath;
      readonly isMarkdown: boolean;
    }
  | {
      readonly kind: 'fallback-structured-data';
      readonly relPath: WorkspaceRelPath;
      readonly format: 'json' | 'yaml';
    }
  | {
      readonly kind: 'fallback-ai-module';
      readonly relPath: WorkspaceRelPath;
    };

export type SemanticIconKind =
  | 'manifest'
  | 'state'
  | 'prompt'
  | 'lore'
  | 'trigger'
  | 'actor'
  | 'player'
  | 'opening'
  | 'table'
  | 'script'
  | 'ui'
  | 'image'
  | 'audio'
  | 'document'
  | 'data'
  | 'module';

export type SemanticDirectoryL10nKey =
  | 'lanes-semantic-dir-prompts'
  | 'lanes-semantic-dir-cast'
  | 'lanes-semantic-dir-openings'
  | 'lanes-semantic-dir-lore'
  | 'lanes-semantic-dir-triggers'
  | 'lanes-semantic-dir-tables'
  | 'lanes-semantic-dir-scripts'
  | 'lanes-semantic-dir-ui'
  | 'lanes-semantic-dir-assets'
  | 'lanes-semantic-dir-portraits'
  | 'lanes-semantic-dir-stage-assets'
  | 'lanes-semantic-dir-items-assets'
  | 'lanes-semantic-dir-uploads'
  | 'lanes-semantic-dir-sublayers';

export type SemanticFileTitleSource =
  | { readonly kind: 'literal'; readonly text: string }
  | { readonly kind: 'fluent'; readonly messageId: string };

export interface SemanticFilePresentation {
  readonly target: ResolvedSemanticFileTarget;
  readonly icon: SemanticIconKind;
  readonly titleSource: SemanticFileTitleSource;
  readonly isOutOfBoundary: boolean;
}

const CANONICAL_DIR_L10N_BY_REL_PATH: Readonly<Record<string, SemanticDirectoryL10nKey>> = {
  prompts: 'lanes-semantic-dir-prompts',
  cast: 'lanes-semantic-dir-cast',
  openings: 'lanes-semantic-dir-openings',
  lore: 'lanes-semantic-dir-lore',
  triggers: 'lanes-semantic-dir-triggers',
  tables: 'lanes-semantic-dir-tables',
  scripts: 'lanes-semantic-dir-scripts',
  ui: 'lanes-semantic-dir-ui',
  assets: 'lanes-semantic-dir-assets',
  'assets/portraits': 'lanes-semantic-dir-portraits',
  'assets/stage': 'lanes-semantic-dir-stage-assets',
  'assets/scenes': 'lanes-semantic-dir-stage-assets',
  'assets/items': 'lanes-semantic-dir-items-assets',
  'assets/uploads': 'lanes-semantic-dir-uploads',
  layers: 'lanes-semantic-dir-sublayers',
};

export function resolveSemanticDirectoryL10nKey(
  relPath: string,
): SemanticDirectoryL10nKey | undefined {
  const normalized = relPath.replace(/^layers\/[^/]+\//, '').toLowerCase();
  return CANONICAL_DIR_L10N_BY_REL_PATH[normalized];
}

export function stripFileExtension(fileName: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  return dotIdx <= 0 ? fileName : fileName.slice(0, dotIdx);
}

export function humanizeSlugTitle(slug: string): string {
  const trimmed = slug.trim();
  if (trimmed.length === 0) {
    return slug;
  }
  return trimmed.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

export function splitScriptDescriptionSummary(
  scriptId: string,
  description?: string,
): { readonly title: string; readonly detail: string } {
  if (description === undefined || description.trim().length === 0) {
    return {
      title: humanizeSlugTitle(scriptId),
      detail: '',
    };
  }
  const clean = description.trim();
  const firstBreak = clean.search(/[—–：:\n]/);
  if (firstBreak > 0 && firstBreak <= 36) {
    return {
      title: clean.slice(0, firstBreak).trim(),
      detail: clean.slice(firstBreak + 1).trim(),
    };
  }
  const firstSentenceEnd = clean.search(/[。.!！]/);
  if (firstSentenceEnd > 0 && firstSentenceEnd <= 40) {
    return {
      title: clean.slice(0, firstSentenceEnd).trim(),
      detail: clean.slice(firstSentenceEnd + 1).trim(),
    };
  }
  return {
    title: clean.length <= 32 ? clean : humanizeSlugTitle(scriptId),
    detail: clean.length <= 32 ? '' : clean,
  };
}

export interface SemanticWorkspaceIndex {
  resolveFile(
    relPath: WorkspaceRelPath,
    nodeMeta?: Readonly<{ mimeType?: string; assetUri?: WorkspaceAssetUri; isBinary?: boolean }>,
  ): SemanticFilePresentation;
}

/**
 * Builds an O(1) isomorphic lookup index mapping every physical `WorkspaceRelPath` on disk to its
 * semantic domain target, human display title, and zero-code visual presentation.
 */
export function buildSemanticWorkspaceIndex(input: {
  readonly draftLayer: PromptLayerDef;
  readonly folded: FoldedLayerComposition;
  readonly sourceMap?: LayerFileSourceMap;
}): SemanticWorkspaceIndex {
  const { draftLayer, folded, sourceMap } = input;

  const sectionByPath = new Map<string, string>();
  const triggerByPath = new Map<string, string>();
  const actorByPath = new Map<string, string>();
  const openingByPath = new Map<string, string>();
  const tableByPath = new Map<string, string>();
  const scriptByPath = new Map<string, string>();

  if (sourceMap !== undefined) {
    for (const [id, p] of Object.entries(sourceMap.sections)) {
      sectionByPath.set(p, id);
    }
    for (const [id, p] of Object.entries(sourceMap.triggers)) {
      triggerByPath.set(p, id);
    }
    for (const [id, p] of Object.entries(sourceMap.actors)) {
      actorByPath.set(p, id);
    }
    for (const [id, p] of Object.entries(sourceMap.openings)) {
      openingByPath.set(p, id);
    }
    for (const [id, p] of Object.entries(sourceMap.tables)) {
      tableByPath.set(p, id);
    }
    for (const [id, p] of Object.entries(sourceMap.scripts)) {
      scriptByPath.set(p, id);
    }
  }

  const draftCast = readCastCapability(draftLayer.capabilities ?? {});
  const foldedCast = readCastCapability(folded.capabilities);
  const draftOpenings = readOpeningsCapability(draftLayer.capabilities ?? {});
  const foldedOpenings = readOpeningsCapability(folded.capabilities);

  const findOpening = (openingId: string): LayerOpeningDef | undefined =>
    draftOpenings.find((o) => o.id === openingId) ?? foldedOpenings.find((o) => o.id === openingId);

  const findFoldedSection = (sectionId: string): LayerSectionPatch | undefined => {
    const draftSec = draftLayer.sections?.[sectionId];
    if (draftSec !== undefined && draftSec !== null) {
      return draftSec;
    }
    const foldedSec = folded.sections.find((s) => s.id === sectionId);
    if (foldedSec === undefined) {
      return undefined;
    }
    return {
      ...(foldedSec.title !== undefined ? { title: foldedSec.title } : {}),
      slot: foldedSec.slot,
      content: foldedSec.content,
      ...(foldedSec.actor !== undefined ? { actor: foldedSec.actor } : {}),
    };
  };

  const findFoldedTrigger = (triggerId: string): LayerTriggerPatch | undefined => {
    const draftTrig = draftLayer.triggers?.[triggerId];
    if (draftTrig !== undefined && draftTrig !== null) {
      return draftTrig;
    }
    const foldedTrig = folded.triggers.find((t) => t.id === triggerId);
    if (foldedTrig === undefined) {
      return undefined;
    }
    return {
      channel: foldedTrig.channel,
      anchors: [...foldedTrig.anchors],
      ...(foldedTrig.cue !== undefined ? { cue: foldedTrig.cue } : {}),
      ...(foldedTrig.guard !== undefined ? { guard: foldedTrig.guard } : {}),
      ...(foldedTrig.lifecycle !== undefined ? { lifecycle: foldedTrig.lifecycle } : {}),
      content: foldedTrig.content,
    };
  };

  return {
    resolveFile(relPath, nodeMeta): SemanticFilePresentation {
      const slashIdx = relPath.lastIndexOf('/');
      const fileName = slashIdx === -1 ? relPath : relPath.slice(slashIdx + 1);
      const lowerName = fileName.toLowerCase();
      const lowerRel = relPath.toLowerCase();
      const role = classifyWorkspaceFileRole(relPath);

      // 1. Work Manifest (`project.yaml` / `layer.yaml`)
      if ((sourceMap !== undefined && relPath === sourceMap.manifestPath) || role === 'manifest') {
        return {
          target: { kind: 'manifest', relPath },
          icon: 'manifest',
          titleSource: { kind: 'fluent', messageId: 'lanes-semantic-file-manifest' },
          isOutOfBoundary: false,
        };
      }

      // 2. World State Contract (`state.yaml`)
      if (
        (sourceMap?.statePath !== undefined && relPath === sourceMap.statePath) ||
        role === 'state'
      ) {
        return {
          target: { kind: 'state', relPath },
          icon: 'state',
          titleSource: { kind: 'fluent', messageId: 'lanes-semantic-file-state' },
          isOutOfBoundary: false,
        };
      }

      // 3. Prompt Section (`prompts/*.md`)
      const matchedSectionId =
        sectionByPath.get(relPath) ??
        (role === 'prompt' ? stripFileExtension(fileName) : undefined);
      if (matchedSectionId !== undefined) {
        const sec = findFoldedSection(matchedSectionId);
        if (sec !== undefined) {
          const humanTitle =
            sec.title !== undefined && sec.title.trim().length > 0
              ? sec.title.trim()
              : humanizeSlugTitle(matchedSectionId);
          return {
            target: {
              kind: 'prompt-section',
              relPath,
              sectionId: matchedSectionId,
              section: sec,
            },
            icon: 'prompt',
            titleSource: { kind: 'literal', text: humanTitle },
            isOutOfBoundary: false,
          };
        }
      }

      // 4. Lore Encyclopedia & Conditional Triggers (`lore/*.md`, `triggers/*.md`)
      const matchedTriggerId =
        triggerByPath.get(relPath) ?? (role === 'lore' ? stripFileExtension(fileName) : undefined);
      if (matchedTriggerId !== undefined) {
        const trig = findFoldedTrigger(matchedTriggerId);
        if (trig !== undefined) {
          const isRule =
            trig.channel === 'rule' ||
            lowerRel.startsWith('triggers/') ||
            lowerRel.includes('/triggers/');
          const cueTitle =
            typeof trig.cue === 'string' &&
            trig.cue.trim().length > 0 &&
            trig.cue.trim().length <= 28
              ? trig.cue.trim()
              : undefined;
          const humanTitle = cueTitle ?? humanizeSlugTitle(matchedTriggerId);
          return {
            target: {
              kind: 'lore-trigger',
              relPath,
              triggerId: matchedTriggerId,
              trigger: trig,
              isRuleTrigger: isRule,
            },
            icon: isRule ? 'trigger' : 'lore',
            titleSource: { kind: 'literal', text: humanTitle },
            isOutOfBoundary: false,
          };
        }
      }

      // 5. Cast Player Persona (`cast/_player.yaml`) & Cast Characters (`cast/*.yaml`)
      if (
        (sourceMap?.playerPersonaPath !== undefined && relPath === sourceMap.playerPersonaPath) ||
        (role === 'cast' && lowerName.startsWith('_player.'))
      ) {
        const persona = draftCast.playerPersona ?? foldedCast.playerPersona;
        return {
          target: {
            kind: 'cast-player',
            relPath,
            ...(persona !== undefined ? { persona } : {}),
          },
          icon: 'player',
          titleSource:
            persona?.name !== undefined && persona.name.trim().length > 0
              ? { kind: 'literal', text: persona.name.trim() }
              : { kind: 'fluent', messageId: 'lanes-semantic-file-player' },
          isOutOfBoundary: false,
        };
      }

      const matchedActorId =
        actorByPath.get(relPath) ?? (role === 'cast' ? stripFileExtension(fileName) : undefined);
      if (matchedActorId !== undefined) {
        const parsedCharId = characterIdSchema.safeParse(matchedActorId);
        const actor = parsedCharId.success
          ? (draftCast.actors[parsedCharId.data] ?? foldedCast.actors[parsedCharId.data])
          : undefined;
        if (actor !== undefined) {
          const inlinePersonaSection = findFoldedSection(`persona:${actor.id}`);
          return {
            target: {
              kind: 'cast-actor',
              relPath,
              actorId: actor.id,
              actor,
              ...(inlinePersonaSection !== undefined ? { inlinePersonaSection } : {}),
            },
            icon: 'actor',
            titleSource: {
              kind: 'literal',
              text: actor.name.trim().length > 0 ? actor.name.trim() : matchedActorId,
            },
            isOutOfBoundary: false,
          };
        }
      }

      // 6. Opening Scenes (`openings/*.yaml` / `*.md`)
      const matchedOpeningId =
        openingByPath.get(relPath) ??
        (role === 'opening' ? stripFileExtension(fileName) : undefined);
      if (matchedOpeningId !== undefined) {
        const opening = findOpening(matchedOpeningId);
        if (opening !== undefined) {
          return {
            target: {
              kind: 'opening-scene',
              relPath,
              openingId: matchedOpeningId,
              opening,
            },
            icon: 'opening',
            titleSource: {
              kind: 'literal',
              text: opening.title.trim().length > 0 ? opening.title.trim() : matchedOpeningId,
            },
            isOutOfBoundary: false,
          };
        }
      }

      // 7. Static Data Tables (`tables/*.yaml`)
      const matchedTableKey =
        tableByPath.get(relPath) ?? (role === 'table' ? stripFileExtension(fileName) : undefined);
      if (matchedTableKey !== undefined) {
        const rawTable = draftLayer.tables?.[matchedTableKey] ?? folded.tables[matchedTableKey];
        if (rawTable !== undefined && rawTable !== null) {
          return {
            target: {
              kind: 'data-table',
              relPath,
              tableKey: matchedTableKey,
              tableData: rawTable,
            },
            icon: 'table',
            titleSource: { kind: 'literal', text: humanizeSlugTitle(matchedTableKey) },
            isOutOfBoundary: false,
          };
        }
      }

      // 8. Interactive Mechanics Rules (`scripts/*.js`)
      const matchedScriptId =
        scriptByPath.get(relPath) ?? (role === 'script' ? stripFileExtension(fileName) : undefined);
      if (matchedScriptId !== undefined) {
        const script = draftLayer.scripts?.[matchedScriptId] ?? folded.scripts[matchedScriptId];
        if (script !== undefined && script !== null) {
          const summary = splitScriptDescriptionSummary(matchedScriptId, script.description);
          return {
            target: {
              kind: 'mechanic-script',
              relPath,
              scriptId: matchedScriptId,
              script,
              summaryTitle: summary.title,
              summaryDetail: summary.detail,
            },
            icon: 'script',
            titleSource: { kind: 'literal', text: summary.title },
            isOutOfBoundary: false,
          };
        }
      }

      // 9. Custom Interactive Stage (`ui/*`)
      if (role === 'ui') {
        const isEntry =
          relPath === sourceMap?.uiEntryPath ||
          lowerName === 'index.html' ||
          lowerName === 'stage.html';
        const isStyle = lowerName === 'style.css' || lowerName === 'styles.css';
        const isPrimaryLogic =
          lowerName === 'stage.js' || lowerName === 'main.js' || lowerName === 'app.js';
        const uiPartKind = isEntry
          ? 'entry-html'
          : isStyle
            ? 'style'
            : isPrimaryLogic
              ? 'logic'
              : 'sub-component';
        const titleSource: SemanticFileTitleSource =
          uiPartKind === 'entry-html'
            ? { kind: 'fluent', messageId: 'lanes-semantic-file-ui-entry' }
            : uiPartKind === 'style'
              ? { kind: 'fluent', messageId: 'lanes-semantic-file-ui-style' }
              : uiPartKind === 'logic'
                ? { kind: 'fluent', messageId: 'lanes-semantic-file-ui-logic' }
                : { kind: 'literal', text: humanizeSlugTitle(stripFileExtension(fileName)) };
        return {
          target: {
            kind: 'ui-stage',
            relPath,
            uiPartKind,
          },
          icon: 'ui',
          titleSource,
          isOutOfBoundary: uiPartKind === 'sub-component',
        };
      }

      // 10. Media Assets (`assets/**` or any image / audio / SVG anywhere in the workspace)
      const mime = nodeMeta?.mimeType ?? '';
      if (
        role === 'asset' ||
        nodeMeta?.isBinary === true ||
        isMediaAssetPath(relPath) ||
        mime.startsWith('image/') ||
        mime.startsWith('audio/')
      ) {
        const isAudio =
          mime.startsWith('audio/') || /\.(?:mp3|ogg|wav|webm|flac|m4a)$/i.test(lowerName);
        return {
          target: {
            kind: 'media-asset',
            relPath,
            mimeType: mime.length > 0 ? mime : isAudio ? 'audio/mpeg' : 'image/png',
            ...(nodeMeta?.assetUri !== undefined ? { assetUri: nodeMeta.assetUri } : {}),
          },
          icon: isAudio ? 'audio' : 'image',
          titleSource: { kind: 'literal', text: stripFileExtension(fileName) },
          isOutOfBoundary: !lowerRel.startsWith('assets/'),
        };
      }

      // ── 4-Tier Out-of-Boundary Zero-Code Fallbacks for Engineer-Authored Files ──
      if (
        lowerName.endsWith('.md') ||
        lowerName.endsWith('.markdown') ||
        lowerName.endsWith('.txt')
      ) {
        return {
          target: {
            kind: 'fallback-document',
            relPath,
            isMarkdown: !lowerName.endsWith('.txt'),
          },
          icon: 'document',
          titleSource: { kind: 'literal', text: humanizeSlugTitle(stripFileExtension(fileName)) },
          isOutOfBoundary: true,
        };
      }

      if (
        lowerName.endsWith('.json') ||
        lowerName.endsWith('.yaml') ||
        lowerName.endsWith('.yml')
      ) {
        return {
          target: {
            kind: 'fallback-structured-data',
            relPath,
            format: lowerName.endsWith('.json') ? 'json' : 'yaml',
          },
          icon: 'data',
          titleSource: { kind: 'literal', text: humanizeSlugTitle(stripFileExtension(fileName)) },
          isOutOfBoundary: true,
        };
      }

      return {
        target: {
          kind: 'fallback-ai-module',
          relPath,
        },
        icon: 'module',
        titleSource: { kind: 'literal', text: fileName },
        isOutOfBoundary: true,
      };
    },
  };
}

/**
 * Picks the friendliest initial file to display on the right visual canvas when a project opens:
 * prefers `ui/index.html` (Live Interactive Stage) if present, else the first opening scene,
 * else `project.yaml` (Work Overview).
 */
export function pickDefaultAgenticSelectedPath(
  tree: readonly WorkspaceEntryNode[],
  sourceMap?: LayerFileSourceMap,
): WorkspaceRelPath | undefined {
  if (sourceMap?.uiEntryPath !== undefined) {
    return sourceMap.uiEntryPath;
  }
  const firstOpeningPath =
    sourceMap !== undefined ? Object.values(sourceMap.openings)[0] : undefined;
  if (firstOpeningPath !== undefined) {
    return firstOpeningPath;
  }
  if (sourceMap?.manifestPath !== undefined) {
    return sourceMap.manifestPath;
  }
  const findFirstFile = (nodes: readonly WorkspaceEntryNode[]): WorkspaceRelPath | undefined => {
    for (const node of nodes) {
      if (node.kind === 'file') {
        return node.relPath;
      }
      const nested = findFirstFile(node.children);
      if (nested !== undefined) {
        return nested;
      }
    }
    return undefined;
  };
  return findFirstFile(tree);
}

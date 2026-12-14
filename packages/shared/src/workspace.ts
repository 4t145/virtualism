import type { LayerId, WorkspaceAssetUri, WorkspaceRelPath, WorkspaceScope } from './ids.ts';
import type { PromptLayerDef } from './layer.ts';
import type { MediaAssetSummary } from './studio-mentions.ts';

export type WorkspaceFileRole =
  | 'manifest'
  | 'state'
  | 'prompt'
  | 'lore'
  | 'cast'
  | 'opening'
  | 'table'
  | 'script'
  | 'ui'
  | 'asset'
  | 'other';

export const WORKSPACE_Unit_TEMPLATES = [
  'blank',
  'companion',
  'scifi',
  'ancient',
  'dnd',
  'interactive-stage',
] as const;
export type WorkspaceUnitTemplate = (typeof WORKSPACE_Unit_TEMPLATES)[number];

const BINARY_RASTER_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
};

const TEXT_OR_SVG_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function extractLowerExtension(relPath: string): string {
  const slashIdx = relPath.lastIndexOf('/');
  const fileName = slashIdx === -1 ? relPath : relPath.slice(slashIdx + 1);
  const dotIdx = fileName.lastIndexOf('.');
  return dotIdx === -1 ? '' : fileName.slice(dotIdx).toLowerCase();
}

export function isBinaryMediaPath(relPath: string): boolean {
  const ext = extractLowerExtension(relPath);
  return Object.hasOwn(BINARY_RASTER_MIME_BY_EXT, ext);
}

export function isMediaAssetPath(relPath: string): boolean {
  const ext = extractLowerExtension(relPath);
  return Object.hasOwn(BINARY_RASTER_MIME_BY_EXT, ext) || ext === '.svg';
}

export function inferWorkspaceMimeType(relPath: string): string {
  const ext = extractLowerExtension(relPath);
  return (
    BINARY_RASTER_MIME_BY_EXT[ext] ?? TEXT_OR_SVG_MIME_BY_EXT[ext] ?? 'application/octet-stream'
  );
}

/**
 * Classifies a relative path inside a project or module directory into its semantic authoring role.
 */
export function classifyWorkspaceFileRole(relPath: WorkspaceRelPath | string): WorkspaceFileRole {
  const normalized = relPath.replaceAll('\\', '/').replace(/^\.\//, '');
  const lower = normalized.toLowerCase();

  // Strip optional nested `layers/<subLayerId>/` prefix so local sub-layers share the exact same role rules.
  const subLayerMatch = /^layers\/[^/]+\/(.+)$/.exec(lower);
  const effective = subLayerMatch?.[1] ?? lower;

  if (
    effective === 'project.yaml' ||
    effective === 'project.yml' ||
    effective === 'layer.yaml' ||
    effective === 'layer.yml'
  ) {
    return 'manifest';
  }
  if (effective === 'state.yaml' || effective === 'state.yml' || effective === 'state.json') {
    return 'state';
  }
  if (effective.startsWith('prompts/')) {
    return 'prompt';
  }
  if (effective.startsWith('lore/') || effective.startsWith('triggers/')) {
    return 'lore';
  }
  if (effective.startsWith('cast/')) {
    return 'cast';
  }
  if (effective.startsWith('openings/')) {
    return 'opening';
  }
  if (effective.startsWith('tables/')) {
    return 'table';
  }
  if (effective.startsWith('scripts/')) {
    return 'script';
  }
  if (effective.startsWith('ui/')) {
    return isMediaAssetPath(effective) ? 'asset' : 'ui';
  }
  if (effective.startsWith('assets/') || isMediaAssetPath(effective)) {
    return 'asset';
  }
  return 'other';
}

export interface WorkspaceDiagnostic {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly message: string;
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly relPath?: WorkspaceRelPath;
  readonly line?: number;
}

export type WorkspaceEntryNode =
  | {
      readonly kind: 'directory';
      readonly name: string;
      readonly relPath: WorkspaceRelPath;
      readonly children: readonly WorkspaceEntryNode[];
    }
  | {
      readonly kind: 'file';
      readonly name: string;
      readonly relPath: WorkspaceRelPath;
      readonly role: WorkspaceFileRole;
      readonly sizeBytes: number;
      readonly updatedAtMs: number;
      readonly isBinary: boolean;
      readonly mimeType?: string;
      readonly assetUri?: WorkspaceAssetUri;
    };

export interface LayerFileSourceMap {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly manifestPath: WorkspaceRelPath;
  readonly statePath?: WorkspaceRelPath;
  readonly sections: Readonly<Record<string, WorkspaceRelPath>>;
  readonly triggers: Readonly<Record<string, WorkspaceRelPath>>;
  readonly actors: Readonly<Record<string, WorkspaceRelPath>>;
  readonly playerPersonaPath?: WorkspaceRelPath;
  readonly openings: Readonly<Record<string, WorkspaceRelPath>>;
  readonly tables: Readonly<Record<string, WorkspaceRelPath>>;
  readonly scripts: Readonly<Record<string, WorkspaceRelPath>>;
  readonly uiFiles: readonly WorkspaceRelPath[];
  readonly uiEntryPath?: WorkspaceRelPath;
}

export interface WorkspaceUnitSnapshot {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly revision: number;
  readonly tree: readonly WorkspaceEntryNode[];
  readonly compiledLayers: readonly PromptLayerDef[];
  readonly sourceMap: LayerFileSourceMap;
  readonly diagnostics: readonly WorkspaceDiagnostic[];
}

export interface WorkspaceRevisionSnapshot {
  readonly workspaceRevision: number;
  readonly unitRevisions: Readonly<Record<string, number>>;
}

export type WorkspaceReadFileResult =
  | {
      readonly kind: 'text';
      readonly relPath: WorkspaceRelPath;
      readonly role: WorkspaceFileRole;
      readonly content: string;
      readonly sizeBytes: number;
      readonly updatedAtMs: number;
      readonly mimeType: string;
    }
  | {
      readonly kind: 'binary';
      readonly relPath: WorkspaceRelPath;
      readonly role: WorkspaceFileRole;
      readonly mimeType: string;
      readonly sizeBytes: number;
      readonly updatedAtMs: number;
      readonly assetUri: WorkspaceAssetUri;
    };

export interface WriteWorkspaceTextFileInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly relPath: WorkspaceRelPath;
  readonly content: string;
  readonly overwrite?: boolean;
}

export interface WriteWorkspaceTextFileOutput {
  readonly relPath: WorkspaceRelPath;
  readonly sizeBytes: number;
  readonly updatedAtMs: number;
  readonly snapshot: WorkspaceUnitSnapshot;
}

export interface UploadWorkspaceBinaryFileInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly relPath: WorkspaceRelPath;
  readonly bytes: Uint8Array;
  readonly mimeType?: string;
  readonly overwrite?: boolean;
}

export interface UploadWorkspaceBinaryFileOutput {
  readonly relPath: WorkspaceRelPath;
  readonly asset: MediaAssetSummary;
  readonly snapshot: WorkspaceUnitSnapshot;
}

export interface MoveWorkspaceEntryInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly fromPath: WorkspaceRelPath;
  readonly toPath: WorkspaceRelPath;
  readonly overwrite?: boolean;
}

export interface CreateWorkspaceUnitInput {
  readonly scope: WorkspaceScope;
  readonly id?: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly folder?: string;
  readonly tags?: readonly string[];
  readonly includes?: readonly LayerId[];
  readonly template?: WorkspaceUnitTemplate;
}

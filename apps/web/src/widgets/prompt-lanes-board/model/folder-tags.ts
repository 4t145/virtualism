import {
  compareUtf16,
  isPlayableLayer,
  type LayerKind,
  normalizeFolderPath,
  type PromptLayerDef,
} from '@virtualism/shared';

export type LibraryKindFilter = 'all' | LayerKind;

export type LibraryFolderSelection =
  | { readonly kind: 'all' }
  | { readonly kind: 'root' }
  | { readonly kind: 'folder'; readonly path: string };

export interface FolderTreeNode {
  readonly name: string;
  readonly path: string;
  readonly depth: number;
  readonly directCount: number;
  readonly totalCount: number;
  readonly children: readonly FolderTreeNode[];
}

export interface FolderTreeSummary {
  readonly roots: readonly FolderTreeNode[];
  readonly allCount: number;
  readonly rootCount: number;
  readonly allFolderPaths: readonly string[];
}

export interface TagCountEntry {
  readonly tag: string;
  readonly count: number;
}

export interface LayerCatalogFilterCriteria {
  readonly kind?: LibraryKindFilter;
  readonly folder?: LibraryFolderSelection;
  readonly folderExactOnly?: boolean;
  readonly tags?: readonly string[];
  readonly searchQuery?: string;
}

/**
 * Resolves the canonical `LayerKind` (`'vlayer' | 'vrecipe'`) for a layer definition.
 */
export function resolveLayerKind(layer: Readonly<PromptLayerDef>): LayerKind {
  return layer.kind ?? (isPlayableLayer(layer) ? 'vrecipe' : 'vlayer');
}

export function tryNormalizeFolderPath(raw?: string): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  try {
    return normalizeFolderPath(raw);
  } catch {
    return undefined;
  }
}

interface MutableFolderNode {
  readonly name: string;
  readonly path: string;
  readonly depth: number;
  directCount: number;
  readonly childrenMap: Map<string, MutableFolderNode>;
}

/**
 * Builds a deterministic hierarchical directory tree from `layer.folder` values
 * plus optional user-created empty folders, computing both direct and recursive item counts.
 */
export function buildFolderTree(
  layers: readonly PromptLayerDef[],
  customFolders?: readonly string[],
): FolderTreeSummary {
  const rootMap = new Map<string, MutableFolderNode>();
  const allFolderPathSet = new Set<string>();
  let rootCount = 0;

  const ensureFolderPath = (normalizedPath: string): MutableFolderNode | undefined => {
    const segments = normalizedPath.split('/').filter((seg) => seg.length > 0);
    if (segments.length === 0) {
      return undefined;
    }
    let currentMap = rootMap;
    let currentPath = '';
    let lastNode: MutableFolderNode | undefined;

    for (let depth = 0; depth < segments.length; depth += 1) {
      const segment = segments[depth];
      if (segment === undefined) {
        continue;
      }
      currentPath = currentPath.length > 0 ? `${currentPath}/${segment}` : segment;
      allFolderPathSet.add(currentPath);
      let existing = currentMap.get(segment);
      if (existing === undefined) {
        existing = {
          name: segment,
          path: currentPath,
          depth,
          directCount: 0,
          childrenMap: new Map(),
        };
        currentMap.set(segment, existing);
      }
      lastNode = existing;
      currentMap = existing.childrenMap;
    }
    return lastNode;
  };

  for (const rawFolder of customFolders ?? []) {
    const normalized = tryNormalizeFolderPath(rawFolder);
    if (normalized !== undefined) {
      ensureFolderPath(normalized);
    }
  }

  for (const layer of layers) {
    const normalized = tryNormalizeFolderPath(layer.folder);
    if (normalized === undefined) {
      rootCount += 1;
      continue;
    }
    const node = ensureFolderPath(normalized);
    if (node !== undefined) {
      node.directCount += 1;
    }
  }

  const freezeNode = (node: MutableFolderNode): FolderTreeNode => {
    const children = [...node.childrenMap.values()]
      .sort((a, b) => compareUtf16(a.name, b.name))
      .map(freezeNode);
    let totalCount = node.directCount;
    for (const child of children) {
      totalCount += child.totalCount;
    }
    return {
      name: node.name,
      path: node.path,
      depth: node.depth,
      directCount: node.directCount,
      totalCount,
      children,
    };
  };

  const roots = [...rootMap.values()].sort((a, b) => compareUtf16(a.name, b.name)).map(freezeNode);
  const allFolderPaths = [...allFolderPathSet].sort(compareUtf16);

  return {
    roots,
    allCount: layers.length,
    rootCount,
    allFolderPaths,
  };
}

/**
 * Aggregates `#tag` frequency counts across a catalog of layers, sorted by descending
 * count then deterministic UTF-16 lexicographical order.
 */
export function collectCatalogTags(layers: readonly PromptLayerDef[]): readonly TagCountEntry[] {
  const counts = new Map<string, number>();
  for (const layer of layers) {
    if (layer.tags === undefined) {
      continue;
    }
    for (const tag of layer.tags) {
      const trimmed = tag.trim();
      if (trimmed.length === 0) {
        continue;
      }
      counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([tag, count]): TagCountEntry => ({ tag, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : compareUtf16(a.tag, b.tag)));
}

export function isFolderInSubtree(
  layerFolder: string | undefined,
  targetFolderPath: string,
  exactOnly = false,
): boolean {
  const normalizedLayer = tryNormalizeFolderPath(layerFolder);
  if (normalizedLayer === undefined) {
    return false;
  }
  if (normalizedLayer === targetFolderPath) {
    return true;
  }
  if (exactOnly) {
    return false;
  }
  return normalizedLayer.startsWith(`${targetFolderPath}/`);
}

/**
 * Evaluates unified kind (`vrecipe` / `vlayer`), folder tree scope, multi-`#tag` AND filter,
 * and free-text search matching for Library & Layer Picker filtering.
 */
export function matchesKindAndFolderAndTags(
  layer: Readonly<PromptLayerDef>,
  criteria: Readonly<LayerCatalogFilterCriteria>,
): boolean {
  const kindFilter = criteria.kind ?? 'all';
  if (kindFilter !== 'all' && resolveLayerKind(layer) !== kindFilter) {
    return false;
  }

  const folder = criteria.folder;
  if (folder !== undefined && folder.kind !== 'all') {
    const normalizedFolder = tryNormalizeFolderPath(layer.folder);
    if (folder.kind === 'root') {
      if (normalizedFolder !== undefined) {
        return false;
      }
    } else if (!isFolderInSubtree(normalizedFolder, folder.path, criteria.folderExactOnly)) {
      return false;
    }
  }

  const requiredTags = criteria.tags;
  if (requiredTags !== undefined && requiredTags.length > 0) {
    const layerTagSet = new Set(layer.tags ?? []);
    for (const reqTag of requiredTags) {
      if (!layerTagSet.has(reqTag)) {
        return false;
      }
    }
  }

  const query = criteria.searchQuery?.trim().toLowerCase() ?? '';
  if (query.length > 0) {
    const matchesTitle = layer.title.toLowerCase().includes(query);
    const matchesId = layer.id.toLowerCase().includes(query);
    const matchesSummary = layer.summary?.toLowerCase().includes(query) ?? false;
    const matchesFolder = layer.folder?.toLowerCase().includes(query) ?? false;
    const matchesTag = (layer.tags ?? []).some((tag) => tag.toLowerCase().includes(query));
    if (!matchesTitle && !matchesId && !matchesSummary && !matchesFolder && !matchesTag) {
      return false;
    }
  }

  return true;
}

/**
 * Computes grouped folder-move operations needed to rename `oldFolderPath` (and any
 * nested subfolders beneath it) to `newFolderPath` without mutating any `layer.id`.
 */
export function planFolderSubtreeRename(
  layers: readonly PromptLayerDef[],
  oldFolderPath: string,
  newFolderPath: string | undefined,
): readonly {
  readonly targetFolder: string;
  readonly layerIds: readonly PromptLayerDef['id'][];
}[] {
  const grouped = new Map<string, PromptLayerDef['id'][]>();
  const oldPrefix = `${oldFolderPath}/`;

  for (const layer of layers) {
    const current = tryNormalizeFolderPath(layer.folder);
    if (current === undefined) {
      continue;
    }
    let nextFolder: string | undefined;
    if (current === oldFolderPath) {
      nextFolder = newFolderPath;
    } else if (current.startsWith(oldPrefix)) {
      const suffix = current.slice(oldPrefix.length);
      nextFolder =
        newFolderPath !== undefined && newFolderPath.length > 0
          ? `${newFolderPath}/${suffix}`
          : suffix;
    } else {
      continue;
    }

    const bucketKey = nextFolder ?? '';
    const list = grouped.get(bucketKey);
    if (list !== undefined) {
      list.push(layer.id);
    } else {
      grouped.set(bucketKey, [layer.id]);
    }
  }

  return [...grouped.entries()]
    .sort((a, b) => compareUtf16(a[0], b[0]))
    .map(([targetFolder, layerIds]) => ({ targetFolder, layerIds }));
}

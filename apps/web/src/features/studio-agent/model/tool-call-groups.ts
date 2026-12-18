import type { StudioToolCallView } from './studio-agent-store.ts';

export type StudioToolCategory =
  | 'read'
  | 'search'
  | 'edit'
  | 'delete'
  | 'validate'
  | 'image'
  | 'create'
  | 'other';

export const STUDIO_TOOL_CATEGORY_ORDER: readonly StudioToolCategory[] = [
  'read',
  'search',
  'edit',
  'delete',
  'validate',
  'image',
  'create',
  'other',
];

export interface StudioToolCategoryCount {
  readonly category: StudioToolCategory;
  readonly count: number;
}

export interface StudioToolCallGroupSummary {
  readonly totalCount: number;
  readonly completedCount: number;
  readonly runningCount: number;
  readonly hasRunning: boolean;
  readonly addedLines: number;
  readonly removedLines: number;
  readonly categories: readonly StudioToolCategoryCount[];
}

export interface StudioToolCallStandaloneSegment {
  readonly kind: 'standalone';
  readonly call: Readonly<StudioToolCallView>;
}

export interface StudioToolCallGroupSegment {
  readonly kind: 'group';
  readonly groupId: string;
  readonly calls: readonly Readonly<StudioToolCallView>[];
  readonly runningCalls: readonly Readonly<StudioToolCallView>[];
  readonly summary: StudioToolCallGroupSummary;
}

export type StudioToolCallSegment = StudioToolCallStandaloneSegment | StudioToolCallGroupSegment;

/**
 * Classifies a Studio AI Agent tool invocation into a concise summary bucket for collapsed group trays.
 */
export function classifyStudioToolCategory(toolName: string): StudioToolCategory {
  switch (toolName) {
    case 'studio_read_file':
    case 'studio_list_files':
    case 'studio_read_layer':
    case 'studio_inspect_workspace':
      return 'read';
    case 'studio_grep_files':
      return 'search';
    case 'studio_edit_file':
    case 'studio_write_file':
    case 'studio_move_file':
    case 'studio_design_frontend':
    case 'studio_upsert_layer':
      return 'edit';
    case 'studio_delete_file':
    case 'studio_delete_layer':
      return 'delete';
    case 'studio_validate_project':
    case 'studio_test_mechanic':
      return 'validate';
    case 'studio_generate_image':
      return 'image';
    case 'studio_create_project':
      return 'create';
    default:
      return 'other';
  }
}

/**
 * Errors and settled generated-image previews remain directly surfaced outside collapsed trays.
 */
export function isStandaloneStudioToolCall(call: Readonly<StudioToolCallView>): boolean {
  return (
    call.status === 'error' ||
    (call.name === 'studio_generate_image' &&
      call.status === 'success' &&
      call.generatedAssetUri !== undefined)
  );
}

function summarizeStudioToolGroup(
  calls: readonly Readonly<StudioToolCallView>[],
): StudioToolCallGroupSummary {
  const counts = new Map<StudioToolCategory, number>();
  let runningCount = 0;
  let addedLines = 0;
  let removedLines = 0;

  for (const call of calls) {
    const category = classifyStudioToolCategory(call.name);
    counts.set(category, (counts.get(category) ?? 0) + 1);
    if (call.status === 'running') {
      runningCount += 1;
    } else if (call.status === 'success') {
      addedLines += call.addedLines ?? 0;
      removedLines += call.removedLines ?? 0;
    }
  }

  const categories: StudioToolCategoryCount[] = [];
  for (const category of STUDIO_TOOL_CATEGORY_ORDER) {
    const count = counts.get(category) ?? 0;
    if (count > 0) {
      categories.push({ category, count });
    }
  }

  return {
    totalCount: calls.length,
    completedCount: calls.length - runningCount,
    runningCount,
    hasRunning: runningCount > 0,
    addedLines,
    removedLines,
    categories,
  };
}

/**
 * Pure React-free partitioner splitting a turn's ordered Studio tool calls into standalone items
 * (singletons, errors, settled image previews) and contiguous collapsible batches (`>= 2` calls).
 */
export function partitionStudioToolCalls(
  turnNumber: number,
  toolCalls: readonly Readonly<StudioToolCallView>[],
): readonly StudioToolCallSegment[] {
  const segments: StudioToolCallSegment[] = [];
  let pendingBatch: Readonly<StudioToolCallView>[] = [];

  const flushBatch = (): void => {
    if (pendingBatch.length === 0) {
      return;
    }
    const firstCall = pendingBatch[0];
    if (firstCall === undefined) {
      pendingBatch = [];
      return;
    }
    if (pendingBatch.length === 1) {
      segments.push({ kind: 'standalone', call: firstCall });
    } else {
      const calls = pendingBatch;
      const runningCalls = calls.filter((call) => call.status === 'running');
      segments.push({
        kind: 'group',
        groupId: `turn-${turnNumber}:${firstCall.callId}`,
        calls,
        runningCalls,
        summary: summarizeStudioToolGroup(calls),
      });
    }
    pendingBatch = [];
  };

  for (const call of toolCalls) {
    if (isStandaloneStudioToolCall(call)) {
      flushBatch();
      segments.push({ kind: 'standalone', call });
    } else {
      pendingBatch.push(call);
    }
  }
  flushBatch();

  return segments;
}

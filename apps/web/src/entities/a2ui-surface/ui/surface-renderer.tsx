import { useLocalization } from '@fluent/react';
import {
  type A2UISurfaceSnapshot,
  type A2UIUserAction,
  type JsonObject,
  type JsonValue,
  MAX_A2UI_TREE_DEPTH,
} from '@virtualism/shared';
import { type ReactNode, useSyncExternalStore } from 'react';
import type { TavernA2UIService } from '../../../shared/a2ui.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge } from '../../../shared/ui.ts';
import { resolveA2UINodeProps, writeSafeJsonPointer } from '../model/catalog.ts';

export interface A2UISurfaceRendererProps {
  readonly surface: A2UISurfaceSnapshot;
  readonly publicWorldState: Readonly<JsonObject>;
  readonly catalog: TavernA2UIService;
  readonly onDataModelChange?: (surfaceId: string, nextDataModel: Readonly<JsonObject>) => void;
  readonly onAction: (action: A2UIUserAction) => void;
}

/**
 * Controlled declarative A2UI renderer enforcing:
 * - `MAX_A2UI_TREE_DEPTH = 12` & `visited` cycle guard
 * - Per-node Zod props validation with non-fatal localized diagnostic degradation
 * - Safe RFC 6901 `$bind` (surface `dataModel`) and `$state` (public `worldState` only) resolution
 */
export function A2UISurfaceRenderer({
  surface,
  publicWorldState,
  catalog,
  onDataModelChange,
  onAction,
}: A2UISurfaceRendererProps) {
  const { l10n } = useLocalization();
  // Subscribe to dynamic plugin catalog registrations so late components render immediately.
  useSyncExternalStore(catalog.subscribe, catalog.getSnapshot, catalog.getSnapshot);

  if (surface.rootId === undefined || !Object.hasOwn(surface.components, surface.rootId)) {
    return (
      <div className="rounded-lg border border-border-subtle bg-surface-panel px-3 py-2 text-xs text-fg-muted">
        {formatFluentMessage(l10n, 'a2ui-empty-surface')}
      </div>
    );
  }

  const handleBindChange = (pointer: string, nextValue: JsonValue): void => {
    const nextDataModel = writeSafeJsonPointer(surface.dataModel, pointer, nextValue);
    if (!Object.is(nextDataModel, surface.dataModel)) {
      onDataModelChange?.(surface.surfaceId, nextDataModel);
    }
  };

  const renderNode = (nodeId: string, depth: number, ancestors: ReadonlySet<string>): ReactNode => {
    if (depth > MAX_A2UI_TREE_DEPTH) {
      return (
        <Badge key={`depth-${nodeId}`} variant="warning">
          {formatFluentMessage(l10n, 'a2ui-error-depth-limit', { nodeId })}
        </Badge>
      );
    }

    if (ancestors.has(nodeId)) {
      return (
        <Badge key={`cycle-${nodeId}`} variant="danger">
          {formatFluentMessage(l10n, 'a2ui-error-cycle', { nodeId })}
        </Badge>
      );
    }

    const node = Object.hasOwn(surface.components, nodeId) ? surface.components[nodeId] : undefined;
    if (node === undefined) {
      return null;
    }

    const registered = catalog.getComponent(node.component);
    if (registered === undefined) {
      return (
        <Badge key={`unknown-${node.id}`} variant="warning">
          {formatFluentMessage(l10n, 'a2ui-error-unknown-component', {
            component: node.component,
          })}
        </Badge>
      );
    }

    const { props: resolvedProps, bindPointers } = resolveA2UINodeProps(
      node.props,
      surface.dataModel,
      publicWorldState,
    );

    const parsedProps = registered.propsSchema.safeParse(resolvedProps);
    if (!parsedProps.success) {
      const reason = parsedProps.error.issues[0]?.message ?? parsedProps.error.message;
      return (
        <Badge key={`invalid-${node.id}`} variant="warning">
          {formatFluentMessage(l10n, 'a2ui-error-invalid-props', {
            component: node.component,
            reason,
          })}
        </Badge>
      );
    }

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(nodeId);

    const renderedChildren =
      node.children !== undefined && node.children.length > 0
        ? node.children.map((childId) => renderNode(childId, depth + 1, nextAncestors))
        : null;

    return (
      <div key={node.id} data-a2ui-node={node.id}>
        {registered.component(parsedProps.data, {
          surfaceId: surface.surfaceId,
          nodeId: node.id,
          children: renderedChildren,
          bindPointers,
          onBindChange: handleBindChange,
          onAction,
        })}
      </div>
    );
  };

  return (
    <div data-a2ui-surface={surface.surfaceId}>{renderNode(surface.rootId, 1, new Set())}</div>
  );
}

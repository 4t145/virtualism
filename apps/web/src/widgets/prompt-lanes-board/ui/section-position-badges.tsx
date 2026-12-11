import { useLocalization } from '@fluent/react';
import { inferSectionSlotFromLegacyOrder, type LayerSectionSlot } from '@virtualism/shared';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge } from '../../../shared/ui.ts';

export interface SectionPositionBadgesProps {
  readonly slot?: LayerSectionSlot;
  readonly legacyOrder?: number;
  readonly before?: readonly string[] | null;
  readonly after?: readonly string[] | null;
}

/**
 * Displays non-default semantic slot badges (`preamble` / `postamble`) and optional
 * relative anchor badges (`after` / `before`). Default `body` sections render zero badges.
 */
export function SectionPositionBadges({
  slot,
  legacyOrder,
  before,
  after,
}: SectionPositionBadgesProps) {
  const { l10n } = useLocalization();
  const effectiveSlot: LayerSectionSlot = slot ?? inferSectionSlotFromLegacyOrder(legacyOrder);
  const afterList = Array.isArray(after) ? after : [];
  const beforeList = Array.isArray(before) ? before : [];

  return (
    <>
      {effectiveSlot === 'preamble' && (
        <Badge variant="accent" data-section-slot-badge="preamble" className="text-[10px]">
          {formatFluentMessage(l10n, 'lanes-section-slot-badge-preamble')}
        </Badge>
      )}
      {effectiveSlot === 'postamble' && (
        <Badge variant="muted" data-section-slot-badge="postamble" className="text-[10px]">
          {formatFluentMessage(l10n, 'lanes-section-slot-badge-postamble')}
        </Badge>
      )}
      {afterList.length > 0 && (
        <Badge variant="muted" data-section-after-badge="true" className="font-mono text-[10px]">
          {formatFluentMessage(l10n, 'lanes-section-after-badge', {
            targets: afterList.join(', '),
          })}
        </Badge>
      )}
      {beforeList.length > 0 && (
        <Badge variant="muted" data-section-before-badge="true" className="font-mono text-[10px]">
          {formatFluentMessage(l10n, 'lanes-section-before-badge', {
            targets: beforeList.join(', '),
          })}
        </Badge>
      )}
    </>
  );
}

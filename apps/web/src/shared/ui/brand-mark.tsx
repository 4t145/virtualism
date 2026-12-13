import {
  BRAND_MARK_INK_PATH,
  BRAND_MARK_PLATE_PATH,
  BRAND_MARK_SINC_OPTICAL_PATH,
  BRAND_MARK_VIEWBOX,
  type BrandFaviconOptions,
  type BrandMarkVariant,
  buildBrandFaviconDataUrl,
} from './brand-mark/paths.ts';
import { BRAND_TACTILE_ICON_DATA_URL } from './brand-mark/tactile-data.ts';
import { cn } from './cn.ts';

export { type BrandFaviconOptions, type BrandMarkVariant, buildBrandFaviconDataUrl };

export interface BrandMarkProps {
  readonly variant?: BrandMarkVariant;
  readonly className?: string;
}

/**
 * Virtualism benchtop CRT oscilloscope brand emblem.
 * Defaults to the colored tactile Retina edition (`tactile`), while preserving the
 * 142-contour pure-vector monochrome editions (`monochrome` / `monochrome-inverted`) for future use.
 */
export function BrandMark({ variant = 'tactile', className }: BrandMarkProps) {
  if (variant === 'tactile') {
    return (
      <img
        src={BRAND_TACTILE_ICON_DATA_URL}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-vt-brand-mark="tactile"
        className={cn('shrink-0 select-none object-contain', className)}
      />
    );
  }

  const isInverted = variant === 'monochrome-inverted';
  const plateFill = isInverted ? 'var(--vt-brand-ink)' : 'var(--vt-brand-plate)';
  const inkFill = isInverted ? 'var(--vt-brand-plate)' : 'var(--vt-brand-ink)';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={BRAND_MARK_VIEWBOX}
      aria-hidden="true"
      data-vt-brand-mark={variant}
      className={cn('shrink-0 select-none', className)}
    >
      <path fill={plateFill} d={BRAND_MARK_PLATE_PATH} />
      <path fill={inkFill} fillRule="evenodd" d={BRAND_MARK_INK_PATH} />
      <path
        fill="none"
        stroke={plateFill}
        strokeWidth="0.95"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        d={BRAND_MARK_SINC_OPTICAL_PATH}
      />
    </svg>
  );
}

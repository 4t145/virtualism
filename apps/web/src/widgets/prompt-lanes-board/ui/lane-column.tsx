import type { ReactNode } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
} from '../../../shared/ui.ts';

export interface LaneColumnProps {
  readonly laneKey: 'tier0' | 'tier1' | 'tier2';
  readonly title: string;
  readonly description: string;
  readonly icon: ReactNode;
  readonly accentClassName: string;
  readonly children: ReactNode;
}

export function LaneColumn({
  laneKey,
  title,
  description,
  icon,
  accentClassName,
  children,
}: LaneColumnProps) {
  return (
    <Card
      data-lane-column={laneKey}
      className={cn('flex min-h-0 flex-col border-t-4 transition-colors', accentClassName)}
    >
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          {icon}
          <CardTitle>{title}</CardTitle>
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2.5 pt-1">{children}</CardContent>
    </Card>
  );
}

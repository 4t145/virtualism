import { Text, token, View } from 'nsh';
import { t } from 'nsh/i18n';
import { assertNever } from '../model/host-adapter';
import type { ServiceState } from '../model/service-supervisor';

export interface StatusBadgeProps {
  readonly state: ServiceState;
}

interface BadgeAppearance {
  readonly label: string;
  readonly dotColor: string;
  readonly bgColor: string;
  readonly textColor: string;
}

function resolveBadgeAppearance(state: ServiceState): BadgeAppearance {
  switch (state.kind) {
    case 'idle':
      return {
        label: t('status.idle'),
        dotColor: token('muted-foreground'),
        bgColor: token('secondary'),
        textColor: token('secondary-foreground'),
      };
    case 'provisioning-node':
      return {
        label: t('status.provisioningNode'),
        dotColor: token('status-warning'),
        bgColor: token('status-warning-soft'),
        textColor: token('status-warning'),
      };
    case 'bootstrapping-deps':
      return {
        label: t('status.bootstrappingDeps'),
        dotColor: token('status-warning'),
        bgColor: token('status-warning-soft'),
        textColor: token('status-warning'),
      };
    case 'starting':
      return {
        label: t('status.starting'),
        dotColor: token('status-warning'),
        bgColor: token('status-warning-soft'),
        textColor: token('status-warning'),
      };
    case 'running':
      return {
        label: t('status.running'),
        dotColor: token('status-success'),
        bgColor: token('status-success-soft'),
        textColor: token('status-success'),
      };
    case 'stopping':
      return {
        label: t('status.stopping'),
        dotColor: token('status-warning'),
        bgColor: token('status-warning-soft'),
        textColor: token('status-warning'),
      };
    case 'error':
      return {
        label: t('status.error'),
        dotColor: token('status-danger'),
        bgColor: token('status-danger-soft'),
        textColor: token('status-danger'),
      };
    default:
      return assertNever(state);
  }
}

export function StatusBadge(props: StatusBadgeProps) {
  const appearance = () => resolveBadgeAppearance(props.state);

  return (
    <View
      testID="service-status-badge"
      class="flex-row items-center gap-2 rounded-full border border-border px-3 py-1"
      style={{ backgroundColor: appearance().bgColor }}
    >
      <View class="size-2 rounded-full" style={{ backgroundColor: appearance().dotColor }} />
      <Text
        testID="service-status-label"
        class="text-xs font-semibold"
        style={{ color: appearance().textColor }}
      >
        {appearance().label}
      </Text>
    </View>
  );
}

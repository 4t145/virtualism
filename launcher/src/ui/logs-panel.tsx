import { Scroll, Text, token, View } from 'nsh';
import { t } from 'nsh/i18n';
import { assertNever } from '../model/host-adapter';
import type { FeedbackNotice, LauncherStore } from '../model/launcher-store';
import type { LogStream } from '../model/service-supervisor';

export interface LogsPanelProps {
  readonly store: LauncherStore;
}

function logStreamColor(stream: LogStream): string {
  switch (stream) {
    case 'stderr':
      return token('status-danger');
    case 'system':
      return token('status-warning');
    case 'stdout':
      return token('terminal-fg');
    default:
      return assertNever(stream);
  }
}

function resolveLogsNotice(notice: FeedbackNotice): {
  readonly text: string;
  readonly color: string;
  readonly bg: string;
} | null {
  switch (notice.kind) {
    case 'copied-logs':
      return {
        text: t('logs.copied'),
        color: token('status-success'),
        bg: token('status-success-soft'),
      };
    case 'copy-failed':
      return {
        text: t('home.copyFailed'),
        color: token('status-danger'),
        bg: token('status-danger-soft'),
      };
    default:
      return null;
  }
}

export function LogsPanel(props: LogsPanelProps) {
  const logsNotice = () => resolveLogsNotice(props.store.notice());
  const hasMetadataStrip = () => props.store.lastScriptPath() !== null || logsNotice() !== null;

  return (
    <View testID="logs-panel" class="flex-1 gap-2.5 bg-background p-4">
      <If when={hasMetadataStrip()}>
        <View
          testID="logs-metadata-strip"
          class="flex-row items-center justify-between gap-2 rounded-lg border border-border bg-surface-panel px-3 py-1.5"
        >
          <If when={props.store.lastScriptPath()}>
            {(scriptPath) => (
              <Text
                testID="logs-script-path"
                class="flex-1 truncate font-mono text-xs text-muted-foreground"
              >
                {t('logs.scriptPath', { path: scriptPath() })}
              </Text>
            )}
          </If>

          <If when={logsNotice()}>
            {(feedback) => (
              <View
                testID="logs-notice-banner"
                class="rounded-md px-2 py-0.5"
                style={{ backgroundColor: feedback().bg }}
              >
                <Text class="text-xs font-medium" style={{ color: feedback().color }}>
                  {feedback().text}
                </Text>
              </View>
            )}
          </If>
        </View>
      </If>

      <View
        class="flex-1 overflow-hidden rounded-xl border border-border"
        style={{ backgroundColor: token('terminal-bg') }}
      >
        <If
          when={props.store.logs().length > 0}
          else={
            <View class="flex-1 items-center justify-center p-6">
              <Text
                testID="logs-empty"
                class="text-center font-mono text-xs"
                style={{ color: token('terminal-muted') }}
              >
                {t('logs.empty')}
              </Text>
            </View>
          }
        >
          <Scroll testID="logs-scroll" class="flex-1">
            <View selectable class="gap-1 p-3.5">
              <Each of={props.store.logs()} key={(entry) => entry.id}>
                {(entry) => (
                  <Text
                    class="font-mono text-xs leading-5"
                    style={{ color: logStreamColor(entry().stream) }}
                  >
                    {`[${entry().timestamp}] [${entry().stream}] ${entry().text}`}
                  </Text>
                )}
              </Each>
            </View>
          </Scroll>
        </If>
      </View>
    </View>
  );
}

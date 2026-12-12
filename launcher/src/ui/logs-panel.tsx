import { Scroll, Text, token, View } from 'nsh';
import { Button } from 'nsh/base';
import { t } from 'nsh/i18n';
import type { FeedbackNotice, LauncherStore } from '../model/launcher-store';
import { type LogStream, MAX_LOG_LINES } from '../model/service-supervisor';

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
  }
}

function logsNoticeText(notice: FeedbackNotice): string | null {
  switch (notice.kind) {
    case 'copied-logs':
      return t('logs.copied');
    case 'copy-failed':
      return t('overview.copyFailed');
    default:
      return null;
  }
}

export function LogsPanel(props: LogsPanelProps) {
  return (
    <View class="flex-1 gap-3 p-5">
      <View class="flex-row items-center justify-between gap-3">
        <View class="gap-0.5">
          <Text class="text-base font-semibold text-foreground">{t('logs.title')}</Text>
          <Text testID="logs-count" class="text-xs text-muted-foreground">
            {t('logs.count', { count: props.store.logs().length, max: MAX_LOG_LINES })}
          </Text>
        </View>

        <View class="flex-row items-center gap-2">
          <Button
            testID="btn-copy-logs"
            disabled={props.store.logs().length === 0}
            onPress={() => {
              void props.store.copyLogs();
            }}
            class="rounded-lg border border-border-strong bg-surface-elevated px-3 py-1.5 hover:bg-accent disabled:opacity-45"
          >
            <Text class="text-xs font-medium text-foreground">{t('logs.copy')}</Text>
          </Button>

          <Button
            testID="btn-clear-logs"
            disabled={props.store.logs().length === 0}
            onPress={() => props.store.clearLogs()}
            class="rounded-lg border border-border bg-surface-panel px-3 py-1.5 hover:bg-accent disabled:opacity-45"
          >
            <Text class="text-xs font-medium text-fg-secondary">{t('logs.clear')}</Text>
          </Button>
        </View>
      </View>

      <If when={logsNoticeText(props.store.notice())}>
        {(noticeText) => (
          <View class="rounded-lg border border-border bg-surface-panel px-3 py-2">
            <Text class="text-xs text-foreground">{noticeText()}</Text>
          </View>
        )}
      </If>

      <View
        class="flex-1 overflow-hidden rounded-xl border border-border"
        style={{ backgroundColor: token('terminal-bg') }}
      >
        <Scroll testID="logs-scroll" class="flex-1">
          <View class="gap-1 p-3.5">
            <If
              when={props.store.logs().length > 0}
              else={
                <Text
                  testID="logs-empty"
                  class="font-mono text-xs"
                  style={{ color: token('terminal-muted') }}
                >
                  {t('logs.empty')}
                </Text>
              }
            >
              <View selectable class="gap-1">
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
            </If>
          </View>
        </Scroll>
      </View>
    </View>
  );
}

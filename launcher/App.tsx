import { appInfo, host, mount } from 'nsh';
import { Window } from 'nsh/desktop';
import { createDesktopHostAdapter, createTestBridgeHostAdapter } from './src/model/host-adapter';
import { LauncherApp } from './src/ui/launcher-app';

function createLauncherHostAdapter() {
  if (appInfo().development && host.params['testHarness'] === 'stub') {
    return createTestBridgeHostAdapter();
  }
  return createDesktopHostAdapter();
}

const adapter = createLauncherHostAdapter();

mount(() => (
  <Window
    id="main"
    title="Virtualism"
    closeOnPress={false}
    onClosePress={() => {
      Window.get('main')?.hide();
    }}
  >
    <LauncherApp adapter={adapter} />
  </Window>
));

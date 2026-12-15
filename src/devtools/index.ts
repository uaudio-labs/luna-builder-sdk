/**
 * Entry for `dist/luna-devtools.js`, the dev tools panel. The SDK loads it from beside
 * the wasm engine when a page asks for the tools (`?debug=1`, or `luna.showDevTools()`), and
 * it defines `globalThis.LunaDevTools` for the SDK to call with an `DevToolsHost`. Not
 * part of the `Luna` namespace, and never loaded by a page that doesn't ask.
 */
import { DEVTOOLS_HOST_VERSION, type DevToolsHost } from '../client/devtools';
import { showPanel } from './panel';

(globalThis as { LunaDevTools?: unknown }).LunaDevTools = {
  version: DEVTOOLS_HOST_VERSION,
  show(host: DevToolsHost): void {
    if (host.version !== DEVTOOLS_HOST_VERSION) {
      console.error(`Luna dev tools: this panel takes dev tools host ${DEVTOOLS_HOST_VERSION}, the SDK gave ${host.version}`);
      return;
    }
    showPanel(host);
  },
};

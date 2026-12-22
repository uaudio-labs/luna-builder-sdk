/**
 * The Luna namespace. Everything public lives here; `import { Luna } from '@uaudio/luna-builder-sdk'`
 * or, from a script tag, `globalThis.Luna`.
 */

// wire
export type {
  Port,
  PortStatus,
  Event,
  EventHandler,
  GetOptions,
  SubscribeOptions,
  Unsubscribe,
  StatusListener,
  Operation,
  Verb,
  WireMessage,
  LogFn,
  LogLevel,
} from './wire/port';
export { eventMatches, getOptionsToParams, joinPath, propertyValue, splitPath, stripValueSuffix, toEvent, consoleLog } from './wire/port';
export { UAError as Error, NotRunning, RequestTimeout, ConnectionLost, Unsupported, NoSessionOpen, Disposed } from './wire/errors';
export { WebSocketPort, DEFAULT_LUNA_PORT } from './wire/websocket-port';
export type { WebSocketPortOptions, SocketLike, SocketConstructor } from './wire/websocket-port';
export { MockEngine, MockPort } from './wire/mock-port';
/** @hidden */
export { WasmPort, wasmUpdateToEvent } from './wire/wasm-port';
/** @hidden */
export type { WasmPortOptions } from './wire/wasm-port';
/** @hidden */
export { WasmEngine, bootWasmEngine } from './engine/loader';
/** @hidden */
export type { WasmState, BootOptions, AudioHealth, WasmModule, WasmHooks, ModuleFactory } from './engine/loader';
/** @hidden */
export { SESSION_ZIP_EXCLUDE, SESSION_ZIP_MAX_BYTES } from './engine/session-zip';
/** @hidden */
export type { ZipSessionOptions, SessionZip, WasmDownload } from './engine/session-zip';
/** @hidden */
export { EngineOutput, devToolsRequested, DEVTOOLS_FILE } from './client/devtools';
/** @hidden */
export type { EngineOutputLine, DevToolsHost } from './client/devtools';
export type { MockNodeSpec, MockPluginMeter, CommandHandler, MockMidiRow, MockMidiSent, MockEngineOptions, MockJobPlan } from './wire/mock-port';
export type { MockFactoryPreset } from './wire/mock-add-on-presets';
export { expandMulti } from './wire/multi';
export { encodeRequest, decodeMessage, encodePayload, float, FloatLiteral } from './wire/codec';

// store
export type { Prop, WritableProp, List } from './store/prop';
export { Cell, Scheduler, derived, listOf, writable, shallowEquals } from './store/prop';
export { Store } from './store/store';

// model
export * from './model/index';

// client
export { connect } from './client/connect';
export type { ConnectOptions } from './client/connect';
export { Client, clients } from './client/client';
export type { Engine } from './client/client';
export { addOnTarget, isEmbeddedInLuna, locationOptions, hasNativeBridge, isLunaEnginePort } from './client/detect';
export type { LocationOptions } from './client/detect';
export { onPathDrop, canDropPaths } from './client/path-drop';
export type { PathDrop, PathDropHandlers } from './client/path-drop';
export { startSourceDrag, fileUrl } from './client/source-drag';
export type { SourceDragItems, DragStartLike } from './client/source-drag';
export { Secrets, MAX_SECRET_NAME_LENGTH, MAX_SECRET_BYTES } from './client/secrets';
export type { SecretStorage } from './client/secrets';

declare const __PACKAGE_VERSION__: string;

/**
 * SDK version, compiled in from package.json: major.minor.patch in source, and with the
 * Bamboo build number as a fourth part in a shipped SDK, e.g. 0.1.0.1234 (0 for a local build).
 */
export const VERSION: string = __PACKAGE_VERSION__;

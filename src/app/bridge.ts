import {
  AgyAppBridge,
  type BridgeCapabilitiesSummary,
  type BridgeContextItem,
  type BridgeListeners,
  type McpUiHostContext,
} from 'agy-plugin-kit/bridge';
import type { AppServerState } from './types';

export type { BridgeCapabilitiesSummary, BridgeContextItem, BridgeListeners, McpUiHostContext };

const APP_VERSION = typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : '1.1.0';

export const bridge = new AgyAppBridge<AppServerState>({
  name: 'AGY Market',
  version: APP_VERSION,
  contextPrefix: 'AGY Market Plugin Reference',
  defaultErrorCode: 'RPC_ERROR',
  isInitialState: (sc): sc is Record<string, unknown> & AppServerState => 'catalog' in sc,
});

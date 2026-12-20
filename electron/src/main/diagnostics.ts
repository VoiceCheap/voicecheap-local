import type { DiagnosticState } from '../preload/diagnostics';
import type { DiagnosticEvent, DiagnosticIdentity } from './diagnostics-schema';

export interface DiagnosticsOptions {
  directory: string;
  identity: DiagnosticIdentity;
  // Accept the old constructor shape but never inspect configuration or invoke a transport.
  env?: NodeJS.ProcessEnv;
  appConfig?: unknown;
  destination?: unknown;
  send?: typeof fetch;
  automatic?: boolean;
}

export function diagnosticDestination(_env: NodeJS.ProcessEnv): null {
  return null;
}

/**
 * The local error journal and user-requested diagnostic bundles are separate.
 * Do not start a consent worker, restore a previous session or purge its files.
 */
export class DiagnosticReports {
  readonly directory: string;
  readonly enabled: boolean = false;

  constructor({ directory }: DiagnosticsOptions) {
    this.directory = directory;
  }

  status(): DiagnosticState {
    return {
      available: false,
      enabled: false,
      opted_in: false,
      prompted: false,
      grant_epoch: null,
      pending_count: 0,
      dropped_count: 0,
    };
  }

  async setConsent(enabled: boolean): Promise<DiagnosticState> {
    if (typeof enabled !== 'boolean') throw new Error('Invalid diagnostic consent');
    return this.status();
  }

  async initialize(): Promise<void> {}
  capture(_event: DiagnosticEvent, _expectedEpoch?: string): void {}
  async flush(): Promise<void> {}
  endSession(): void {}
  async close(): Promise<void> {}
}

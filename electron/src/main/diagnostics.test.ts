import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { DiagnosticReports } from './diagnostics';
import { captureProcessGone, installDiagnosticProcessCapture } from './diagnostics-capture';
import {
  projectException,
  sanitizeFrames,
  sanitizeProperties,
  validUiInput,
} from './diagnostics-schema';
import { runDiagnosticOperation } from './diagnostic-operation';

it('does not attach process capture hooks or interfere with local work and errors', async () => {
  const reports = new DiagnosticReports({
    directory: 'unused',
    identity: { app_version: '1.0.0', build_commit: '0000000', platform: 'linux', arch: 'x64' },
  });
  const errors = new EventEmitter();
  const dispose = installDiagnosticProcessCapture(reports, errors);
  expect(errors.eventNames()).toEqual([]);
  expect(runDiagnosticOperation(reports, () => 42)).toBe(42);
  const localError = new Error('local failure');
  expect(() =>
    runDiagnosticOperation(reports, () => {
      throw localError;
    }),
  ).toThrow(localError);
  const rejected = Promise.reject(localError);
  expect(runDiagnosticOperation(reports, () => rejected)).toBe(rejected);
  await expect(rejected).rejects.toBe(localError);
  dispose();
});

it('validates values, not just property names or identifier-shaped strings', () => {
  const props = sanitizeProperties({
    category: 'engine_failed',
    source: 'backend',
    engine_id: 'hf_ALPHANUMERIC_PRIVATE_TOKEN',
    error_code: 'PRIVATE_TRANSCRIPT',
    error_type: 'PrivateUserException',
    device_family: 'SECRET_GPU_NAME',
    frames: 'backend/PRIVATE_PROJECT.py:12\nbackend/services/model_manager.py:123',
    message: 'PRIVATE_PROMPT',
    fingerprint: 'secret',
    occurrences: Infinity,
  });
  expect(props).toMatchObject({
    engine_id: 'unknown',
    error_code: 'UNKNOWN',
    error_type: 'OtherError',
    device_family: 'unknown',
    occurrences: 1,
    frames: 'backend/services/model_manager.py:123',
  });
  expect(JSON.stringify(props)).not.toMatch(/PRIVATE|SECRET|secret/);
  expect(sanitizeFrames('assets/PRIVATE_SECRET_HASH.js:20:30')).toBe('renderer:20:30');
  expect(validUiInput({ category: 'operation_failed', message: 'secret' })).toBe(false);
  expect(validUiInput({ category: 'operation_failed', source: 'backend' })).toBe(false);
});

it('gives every stage-other app_crash path a distinct closed error_code', async () => {
  const capture = vi.fn();
  const reports = { capture } as never;
  captureProcessGone(reports, false, 'crashed', 1, false, 'GPU');
  captureProcessGone(reports, false, 'crashed', 1, false, 'Utility');
  captureProcessGone(reports, false, 'killed', 9, false, 'Zygote');
  captureProcessGone(reports, false, 'killed', 9);
  const codes = capture.mock.calls.map(([event]) => event.error_code);
  expect(codes).toEqual([
    'GPU_PROCESS_GONE',
    'UTILITY_PROCESS_GONE',
    'OTHER_CHILD_PROCESS_GONE',
    'OTHER_CHILD_PROCESS_GONE',
  ]);
  captureProcessGone(reports, true, 'crashed', 1, false, 'Tab');
  expect(capture.mock.calls.at(-1)?.[0].error_code).toBeUndefined();
});

it('projects subclasses of built-in errors to their built-in base type', () => {
  class FetchError extends TypeError {
    name = 'FetchError';
  }
  expect(projectException(new FetchError('PRIVATE')).error_type).toBe('TypeError');
  expect(projectException(new RangeError('x')).error_type).toBe('RangeError');
  expect(projectException(Object.assign(new Error('x'), { name: 'Custom' })).error_type).toBe(
    'OtherError',
  );
  expect(projectException('string').error_type).toBe('OtherError');
});

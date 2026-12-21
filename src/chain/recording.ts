import { readFile, writeFile } from 'node:fs/promises';
import { MavrenError } from '../util/errors.js';
import { parseWithBigInt, stringifyWithBigInt } from '../util/json.js';
import { READ_METHODS, type ReadOnlyChain } from './readOnlyChain.js';

/**
 * Record and replay of chain reads. Live runs can be recorded into a fixture, and tests replay that
 * fixture offline, so results are reproducible without network access.
 */

export interface Fixture {
  description: string;
  recordedAt: string;
  calls: Record<string, unknown>;
}

/** A stable key for a call. ABIs are left out of the key; address, function, args and block identify it. */
export function callKey(method: string, args: unknown[]): string {
  const [params] = args as [Record<string, unknown> | undefined];
  if (method === 'readContract' && params) {
    const { address, functionName, args: fnArgs, blockNumber } = params;
    return `${method}:${stringifyWithBigInt({ address: String(address).toLowerCase(), functionName, args: fnArgs ?? [], blockNumber })}`;
  }
  return `${method}:${stringifyWithBigInt(params ?? null)}`;
}

export function recordingChain(inner: ReadOnlyChain): { chain: ReadOnlyChain; fixture: Fixture } {
  const fixture: Fixture = { description: '', recordedAt: new Date().toISOString(), calls: {} };
  const wrapped: Record<string, unknown> = {};
  for (const method of READ_METHODS) {
    const fn = (inner[method] as (...a: unknown[]) => Promise<unknown>).bind(inner);
    wrapped[method] = async (...args: unknown[]) => {
      const result = await fn(...args);
      // JSON drops `undefined`, so store it as null (e.g. getCode on an address with no code).
      fixture.calls[callKey(method, args)] = result === undefined ? null : result;
      return result;
    };
  }
  return { chain: Object.freeze(wrapped) as unknown as ReadOnlyChain, fixture };
}

export function replayChain(fixture: Fixture): ReadOnlyChain {
  const wrapped: Record<string, unknown> = {};
  for (const method of READ_METHODS) {
    wrapped[method] = async (...args: unknown[]) => {
      const key = callKey(method, args);
      if (!(key in fixture.calls)) {
        throw new MavrenError('FIXTURE_MISSING', `no recorded response for ${key}`);
      }
      // Return a copy so a caller cannot mutate the fixture.
      const value = fixture.calls[key];
      return value === null ? undefined : parseWithBigInt(stringifyWithBigInt(value));
    };
  }
  return Object.freeze(wrapped) as unknown as ReadOnlyChain;
}

export async function saveFixture(path: string, fixture: Fixture): Promise<void> {
  await writeFile(path, stringifyWithBigInt(fixture, 1) + '\n', 'utf8');
}

export async function loadFixture(path: string): Promise<Fixture> {
  return parseWithBigInt<Fixture>(await readFile(path, 'utf8'));
}

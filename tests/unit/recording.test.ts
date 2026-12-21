import { describe, expect, it } from 'vitest';
import { recordingChain, replayChain } from '../../src/chain/recording.js';
import { READ_METHODS, type ReadOnlyChain } from '../../src/chain/readOnlyChain.js';
import { parseWithBigInt, stringifyWithBigInt } from '../../src/util/json.js';

const fake = {
  ...Object.fromEntries(READ_METHODS.map((m) => [m, async () => null])),
  getChainId: async () => 8453,
  getBlockNumber: async () => 123n,
  getCode: async () => undefined,
} as unknown as ReadOnlyChain;

describe('record and replay', () => {
  it('round-trips bigint and "no code" (undefined) responses exactly', async () => {
    const { chain, fixture } = recordingChain(fake);
    await chain.getChainId();
    await chain.getBlockNumber();
    await chain.getCode({ address: '0x0000000000000000000000000000000000000001', blockNumber: 5n });
    const restored = parseWithBigInt<typeof fixture>(stringifyWithBigInt(fixture));
    const replay = replayChain(restored);
    expect(await replay.getChainId()).toBe(8453);
    expect(await replay.getBlockNumber()).toBe(123n);
    expect(await replay.getCode({ address: '0x0000000000000000000000000000000000000001', blockNumber: 5n })).toBeUndefined();
  });

  it('fails loudly on a call that was not recorded', async () => {
    const replay = replayChain({ description: '', recordedAt: '', calls: {} });
    await expect(replay.getChainId()).rejects.toMatchObject({ code: 'FIXTURE_MISSING' });
  });
});

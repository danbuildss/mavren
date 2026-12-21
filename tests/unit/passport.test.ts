import { describe, expect, it } from 'vitest';
import { loadFixture, replayChain, type Fixture } from '../../src/chain/recording.js';
import { loadMarketConfig } from '../../src/config/market.js';
import { buildPassport } from '../../src/discovery/passport.js';
import { renderPassport } from '../../src/discovery/render.js';
import { MavrenError } from '../../src/util/errors.js';

// Recorded live from https://mainnet.base.org with:
//   mavren verify --block 73300293 --record tests/fixtures/keld-base-73300293.json
const FIXTURE = 'tests/fixtures/keld-base-73300293.json';
const BLOCK = 73300293n;
const market = await loadMarketConfig('config/markets/keld-base.json');
const now = () => new Date('2026-12-21T00:00:00Z');

async function fixture(): Promise<Fixture> {
  return loadFixture(FIXTURE);
}

/** Change one recorded response (matched by a substring of its key). */
function tamper(f: Fixture, keyPart: string, change: (value: any) => any): Fixture {
  const keys = Object.keys(f.calls).filter((k) => k.includes(keyPart));
  if (keys.length !== 1) throw new Error(`expected one key containing ${keyPart}, found ${keys.length}`);
  f.calls[keys[0]!] = change(f.calls[keys[0]!]);
  return f;
}

const failed = (p: Awaited<ReturnType<typeof buildPassport>>) => p.checks.filter((c) => c.status === 'fail').map((c) => c.id);

describe('market passport for KELD (replayed chain data)', () => {
  it('verifies every check', async () => {
    const p = await buildPassport(replayChain(await fixture()), market, { blockNumber: BLOCK, now });
    expect(failed(p)).toEqual([]);
    expect(p.status).toBe('VERIFIED');
    expect(p.checks).toHaveLength(12);
  });

  it('reports the facts confirmed independently on 2026-12-21', async () => {
    const p = await buildPassport(replayChain(await fixture()), market, { blockNumber: BLOCK, now });
    expect(p.pool.poolId).toBe('0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97');
    expect(p.pool.poolKey).toEqual({
      currency0: '0x0000000000000000000000000000000000000000',
      currency1: '0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC',
      fee: 0,
      tickSpacing: 200,
      hooks: '0x5E320eA6278107968C119942E57d876c5F922AcC',
    });
    expect(p.pool.quoteIsNativeEth).toBe(true);
    expect(p.pool.launch.block).toBe(67823431n);
    expect(p.pool.launch.txHash).toBe('0x6dfe0e4869ac24b778359eec829576125a1882ab9eb3c027d2169f16d1220a43');
    expect(p.pool.launch.timestamp).toBe('2026-12-08T18:37:41.000Z');
    expect(p.pool.launch.initialTick).toBe(197000);
    expect(p.tax.buyPercent).toBe('1');
    expect(p.tax.sellPercent).toBe('1');
    expect(p.tax.effectiveBuy.protocolPercent).toBe('0.5');
    expect(p.tax.effectiveBuy.creatorPercent).toBe('0.5');
    expect(p.tax.split.creatorPercent).toBe('100');
    expect(p.recipients.creatorFeeRecipient).toBe('0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726');
    expect(p.recipients.currentCreator).toBe('0x783fEea75434a8777008f3030212f7D7FC522b2e');
    expect(p.recipients.dividendContract).toBeNull();
    expect(p.token.totalSupply).toBe(10n ** 27n);
    expect(p.price.quotePerToken).toBe('0.000000005669737784959773');
    expect(p.liquidity.liquidityChangesGatedByHook).toBe(true);
    expect(p.generatedAt).toBe('2026-12-21T00:00:00.000Z');
  });

  it('is deterministic for the same inputs', async () => {
    const a = await buildPassport(replayChain(await fixture()), market, { blockNumber: BLOCK, now });
    const b = await buildPassport(replayChain(await fixture()), market, { blockNumber: BLOCK, now });
    expect(a).toEqual(b);
  });

  it('renders a readable summary', async () => {
    const text = renderPassport(await buildPassport(replayChain(await fixture()), market, { blockNumber: BLOCK, now }));
    expect(text).toContain('Status: VERIFIED');
    expect(text).toContain('buy 1% · sell 1%');
    expect(text).not.toContain('[FAIL]');
  });
});

describe('market passport failure handling', () => {
  it('fails if the factory did not launch the token', async () => {
    const f = tamper(await fixture(), '"functionName":"isLaunchToken"', () => false);
    const p = await buildPassport(replayChain(f), market, { blockNumber: BLOCK, now });
    expect(p.status).toBe('FAILED');
    expect(failed(p)).toEqual(['launch-token']);
    expect(renderPassport(p)).toContain('[FAIL]');
  });

  it('fails if the factory points at a different hook', async () => {
    const f = tamper(await fixture(), '"functionName":"hook"', () => '0x000000000000000000000000000000000000dEaD');
    const p = await buildPassport(replayChain(f), market, { blockNumber: BLOCK, now });
    expect(failed(p)).toEqual(['factory-wiring']);
  });

  it('fails if an anti-snipe surcharge or other tax is active', async () => {
    const f = tamper(await fixture(), '"args":["0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97",true]', (v) => [
      { ...v[0], surchargeRate: 1n },
      v[1],
    ]);
    const p = await buildPassport(replayChain(f), market, { blockNumber: BLOCK, now });
    expect(failed(p)).toEqual(['effective-tax-matches-config']);
  });

  it('fails if reward weights do not add up to 100%', async () => {
    const f = tamper(await fixture(), '"functionName":"poolFeeSlots"', (v) => [{ ...v[0], weightBps: 9000 }]);
    const p = await buildPassport(replayChain(f), market, { blockNumber: BLOCK, now });
    expect(failed(p)).toEqual(['fee-slot-weights']);
  });

  it('fails if the hook stores a different launch time', async () => {
    const f = tamper(await fixture(), '"functionName":"poolConfig"', (v) => v.map((x: unknown, i: number) => (i === 8 ? 1 : x)));
    const p = await buildPassport(replayChain(f), market, { blockNumber: BLOCK, now });
    expect(failed(p)).toEqual(['launch-time']);
  });

  it('refuses to run against the wrong chain', async () => {
    const f = tamper(await fixture(), 'getChainId', () => 1);
    await expect(buildPassport(replayChain(f), market, { blockNumber: BLOCK, now })).rejects.toMatchObject({ code: 'CHAIN_MISMATCH' });
  });

  it('turns an RPC failure into a clear error instead of a partial passport', async () => {
    const f = await fixture();
    const broken = replayChain(f);
    const chain = { ...broken, readContract: async () => { throw new Error('upstream timeout'); } } as typeof broken;
    const err = await buildPassport(chain, market, { blockNumber: BLOCK, now }).catch((e) => e);
    expect(err).toBeInstanceOf(MavrenError);
    expect(err.code).toBe('RPC_ERROR');
    expect(err.message).toContain('upstream timeout');
  });

  it('errors if the token has no code at the pinned block', async () => {
    const f = tamper(await fixture(), `getCode:{"address":"0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC","blockNumber":{"__bigint":"73300293"}}`, () => null);
    await expect(buildPassport(replayChain(f), market, { blockNumber: BLOCK, now })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

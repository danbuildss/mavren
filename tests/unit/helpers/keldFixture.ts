import { readFileSync } from 'node:fs';
import { getAddress, type Address, type Hex } from 'viem';
import type { IndexPlan } from '../../../src/indexer/plan.js';
import { sync } from '../../../src/indexer/sync.js';
import type { Db } from '../../../src/store/db.js';
import { blockHash, fakeHistory, fakeOfficial, type RawLog } from './fakeChain.js';

/** Real KELD history from launch to block 67825500, recorded from Base (see the fixture's description). */
export const fixture = JSON.parse(readFileSync('tests/fixtures/keld-history-67823431-67825500.json', 'utf8')) as {
  target: { number: string; hash: Hex };
  totalSupply: string;
  balanceOf: Record<string, string>;
  blocks: Record<string, { hash: Hex; timestamp: string }>;
  poolState: { sqrtPriceX96: string; tick: number; liquidity: string };
  txs: Record<string, { from: Address; to: Address | null }>;
  code: Record<string, Hex>;
  logs: RawLog[];
};

/** The KELD plan as `planFromPassport` builds it (values verified by M1 and onchain). */
export const KELD_PLAN: IndexPlan = {
  marketId: 'keld-base',
  chainId: 8453,
  poolId: '0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97',
  launchBlock: 67823431n,
  token: getAddress('0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC'),
  tokenIsCurrency0: false,
  quoteCurrency: getAddress('0x0000000000000000000000000000000000000000'),
  poolManager: getAddress('0x498581fF718922c3f8e6A244956aF099B2652b2b'),
  stateView: getAddress('0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71'),
  hook: getAddress('0x5E320eA6278107968C119942E57d876c5F922AcC'),
  feeEscrow: getAddress('0x5dd237d1f716C65426CCd2FAe82B95109825FA61'),
  tickSpacing: 200,
  initialSqrtPriceX96: 1501296094141917074055633258303303n,
  initialTick: 197000,
  tokenDecimals: 18,
  quoteDecimals: 18,
  buyTaxRate: 1_000_000n,
  sellTaxRate: 1_000_000n,
  taxScale: 100_000_000n,
};

/** Creator-tax recipient of KELD (verified onchain; see docs/evidence/2026-12-21-m4-fees.md). */
export const KELD_RECIPIENT = getAddress('0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726');
const CREDITED_TOPIC = '0x4e45da44';

/** Sum of the fixture's FeeEscrow `Credited` amounts for the recipient in ETH (no claims happen before block 67825500). */
export function fixtureEscrowCredits(): bigint {
  return fixture.logs
    .filter((l) => getAddress(l.address) === KELD_PLAN.feeEscrow && l.topics[0]?.startsWith(CREDITED_TOPIC) && getAddress(`0x${l.topics[1]!.slice(26)}`) === KELD_RECIPIENT)
    .reduce((s, l) => s + BigInt(l.data), 0n);
}

export async function syncFixture(db: Db, owedOverride?: bigint) {
  const ps = fixture.poolState;
  return sync({
    db,
    history: fakeHistory(fixture.logs, { blocks: fixture.blocks, txs: fixture.txs }),
    official: fakeOfficial({
      hash: (n) => fixture.blocks[n.toString()]?.hash ?? blockHash(n),
      timestamp: (n) => BigInt(fixture.blocks[n.toString()]?.timestamp ?? '0'),
      balances: Object.fromEntries(Object.entries(fixture.balanceOf).map(([k, v]) => [getAddress(k), BigInt(v)])),
      code: fixture.code,
      owed: { [`${KELD_RECIPIENT}|${KELD_PLAN.quoteCurrency}`]: owedOverride ?? fixtureEscrowCredits() },
      reads: { getSlot0: () => [BigInt(ps.sqrtPriceX96), ps.tick, 0, 0], getLiquidity: () => BigInt(ps.liquidity) },
    }),
    plan: KELD_PLAN,
    target: { number: BigInt(fixture.target.number), hash: fixture.target.hash },
    totalSupply: BigInt(fixture.totalSupply),
  });
}

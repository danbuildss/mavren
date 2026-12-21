import type { IndexPlan } from '../indexer/plan.js';
import type { Db } from '../store/db.js';
import { ratioToFixed } from '../util/decimal.js';

/** The Chainlink quote/USD price in force at a block (D-017), from stored AnswerUpdated events. */
export interface UsdPrice {
  /** Answer with `decimals` decimals, e.g. 148126130000 = $1,481.2613 for 8 decimals. */
  answer: bigint;
  decimals: number;
  updatedAt: bigint;
  /** Block of the update. */
  block: number;
  /** Seconds between the update and the block being reported; null if that block's timestamp is not stored. */
  ageSeconds: number | null;
  /** Fresh when age ≤ the feed's documented heartbeat. Unknown age counts as not fresh. */
  fresh: boolean;
}

export function usdAt(db: Db, plan: IndexPlan, block: number): UsdPrice | null {
  if (!plan.usdFeed) return null;
  const row = db
    .prepare("SELECT block_number, args FROM logs WHERE stream = 'usd:AnswerUpdated' AND block_number <= ? ORDER BY block_number DESC, log_index DESC LIMIT 1")
    .get(block) as { block_number: number; args: string } | undefined;
  if (!row) return null;
  const a = JSON.parse(row.args) as { current: string; updatedAt: string };
  const ts = db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(block) as { timestamp: number } | undefined;
  const ageSeconds = ts ? ts.timestamp - Number(a.updatedAt) : null;
  return {
    answer: BigInt(a.current),
    decimals: plan.usdFeed.decimals,
    updatedAt: BigInt(a.updatedAt),
    block: row.block_number,
    ageSeconds,
    fresh: ageSeconds !== null && ageSeconds >= 0 && ageSeconds <= plan.usdFeed.heartbeatSeconds,
  };
}

/** USD value of a quote amount (raw units with quoteDecimals), to cents. */
export function toUsd(amount: bigint, quoteDecimals: number, usd: UsdPrice | null, places = 2): string | null {
  if (!usd) return null;
  return ratioToFixed(amount * usd.answer, 10n ** BigInt(quoteDecimals + usd.decimals), places);
}

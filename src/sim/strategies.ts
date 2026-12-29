import type { Strategy, StrategyContext } from './engine.js';
import { fullRange } from './pool.js';

/**
 * Strategies (M7, D-025; M8, D-027). "do-nothing" and "hold" are the references every other strategy is measured
 * against. The M8 range strategies provide liquidity in a hypothetical second pool; none of them trades to move
 * the price or to create volume.
 */
export const doNothing: Strategy = {
  id: 'do-nothing',
  description: 'Keeps its ETH and does nothing. The replay must then equal history exactly.',
  start() {},
};

export const hold: Strategy = {
  id: 'hold',
  description: 'Puts half its capital into KELD at the start (bought on the launch pool, or provided at its price) and holds both.',
  start(ctx) {
    const half = ctx.config.capital / 2n;
    if (ctx.config.inventory === 'buy') ctx.buyOnLaunch(half);
    else ctx.provideTokens(half);
  },
};

/** Second-pool fee tiers and their usual tick spacing. */
export const FEE_TIERS = { '0.05%': { feePips: 500n, tickSpacing: 10 }, '0.3%': { feePips: 3000n, tickSpacing: 60 }, '1%': { feePips: 10000n, tickSpacing: 200 } } as const;
export type FeeTier = keyof typeof FEE_TIERS;

/** Range widths, as a half-width in ticks around the price: wide ≈ price ×2 or ÷2; narrow ≈ ±20%. */
export const WIDTHS = { full: null, wide: 6932, narrow: 1823 } as const;
export type Width = keyof typeof WIDTHS;

/** D-027 assumption 3: a range is re-centred at most once an hour. */
export const RECENTRE_MIN_SECONDS = 3600;
/** ETH kept aside for gas: this many transactions at the configured gas. */
export const GAS_RESERVE_TRANSACTIONS = 500n;

/**
 * How a range is re-centred when the market leaves it (D-027 assumption 3: at most once an hour):
 * - `none`: never (a fixed range);
 * - `swap`: take it out, swap on the launch pool (paying the tax and the price impact) back to equal values, and put
 *   it in again around the price;
 * - `side`: take it out and, without swapping, put each asset into a one-sided range beside the price (ETH on the
 *   side that holds only ETH, KELD on the side that holds only KELD), so the liquidity again surrounds the price.
 */
export type Recentre = 'none' | 'swap' | 'side';

export interface RangeSpec {
  tier: FeeTier;
  width: Width;
  recentre: Recentre;
}

export function rangeId(s: RangeSpec): string {
  return `${s.recentre === 'none' ? 'range' : `recentre-${s.recentre}`}-${s.tier}-${s.width}`;
}

function ticksAround(center: number, width: Width, spacing: number): { tickLower: number; tickUpper: number } {
  const half = WIDTHS[width];
  if (half === null) return fullRange(spacing);
  const full = fullRange(spacing);
  return { tickLower: Math.max(Math.floor((center - half) / spacing) * spacing, full.tickLower), tickUpper: Math.min(Math.ceil((center + half) / spacing) * spacing, full.tickUpper) };
}

/**
 * A liquidity range in the second pool. At the start it buys half its capital in KELD on the launch pool (or is
 * given it, with inventory "provided"), opens the second pool at the launch price and puts everything except a gas
 * reserve into a range around the price. It then re-centres as `spec.recentre` says, watching the market price
 * (the launch pool), because the second pool's own price stops moving once its range is used up.
 */
export function rangeStrategy(spec: RangeSpec): Strategy {
  if (spec.recentre !== 'none' && spec.width === 'full') throw new Error('a full-range position never leaves its range');
  const { tickSpacing } = FEE_TIERS[spec.tier];
  let positions: { id: number; tickLower: number; tickUpper: number }[] = [];
  let lastMove = 0;
  const reserve = (ctx: StrategyContext) => ctx.config.gasPerTransaction * GAS_RESERVE_TRANSACTIONS;
  const spare = (ctx: StrategyContext) => {
    const eth = ctx.ledger.eth - reserve(ctx);
    return eth > 0n ? eth : 0n;
  };
  const place = (ctx: StrategyContext) => {
    // Centre on the market: the launch pool's price (the second pool starts from it when it is empty).
    const r = ticksAround(ctx.launch.state.tick, spec.width, tickSpacing);
    const eth = spare(ctx);
    if (eth === 0n && ctx.ledger.token === 0n) return;
    positions = [{ id: ctx.addLiquidity(r.tickLower, r.tickUpper, eth, ctx.ledger.token), ...r }];
    lastMove = ctx.timestamp;
  };
  const placeBeside = (ctx: StrategyContext) => {
    const half = WIDTHS[spec.width]!;
    const full = fullRange(tickSpacing);
    const c = ctx.launch.state.tick;
    const below = Math.floor(c / tickSpacing) * tickSpacing; // a range ending here lies wholly below the price
    const steps = Math.max(1, Math.ceil(half / tickSpacing));
    const lowSide = { tickLower: Math.max(below - steps * tickSpacing, full.tickLower), tickUpper: below };
    const highSide = { tickLower: below + tickSpacing, tickUpper: Math.min(below + tickSpacing + steps * tickSpacing, full.tickUpper) };
    // Below the price a range holds only currency1; above it, only currency0.
    const ethSide = ctx.plan.tokenIsCurrency0 ? lowSide : highSide;
    const tokenSide = ctx.plan.tokenIsCurrency0 ? highSide : lowSide;
    positions = [];
    // Each side costs one transaction; skip a side whose amount would not pay for its gas.
    const eth = spare(ctx);
    if (eth > ctx.config.gasPerTransaction * 2n) positions.push({ id: ctx.addLiquidity(ethSide.tickLower, ethSide.tickUpper, eth - ctx.config.gasPerTransaction, 0n), ...ethSide });
    if (ctx.tokenValueEth(ctx.ledger.token) > ctx.config.gasPerTransaction && ctx.ledger.eth >= ctx.config.gasPerTransaction) positions.push({ id: ctx.addLiquidity(tokenSide.tickLower, tokenSide.tickUpper, 0n, ctx.ledger.token), ...tokenSide });
    lastMove = ctx.timestamp;
  };
  return {
    id: rangeId(spec),
    description: `${spec.recentre === 'none' ? 'Fixed' : spec.recentre === 'swap' ? 'Re-centred (by swapping)' : 'Re-centred (without swapping)'} ${spec.width} range in a ${spec.tier} second pool`,
    start(ctx) {
      // Each run starts from a clean state (the benchmark builds a new strategy per run).
      positions = [];
      const half = ctx.config.capital / 2n;
      if (ctx.config.inventory === 'buy') ctx.buyOnLaunch(half);
      else ctx.provideTokens(half);
      ctx.openSecondPool();
      place(ctx);
    },
    afterTrade(ctx) {
      if (spec.recentre === 'none' || positions.length === 0 || !ctx.second) return;
      const t = ctx.launch.state.tick; // the market price, which keeps moving when the range is used up
      const lo = Math.min(...positions.map((p) => p.tickLower));
      const hi = Math.max(...positions.map((p) => p.tickUpper));
      if (t >= lo && t < hi) return;
      if (ctx.timestamp - lastMove < RECENTRE_MIN_SECONDS) return;
      if (ctx.ledger.eth < ctx.config.gasPerTransaction * BigInt(positions.length + 3)) return; // cannot pay for the moves
      for (const p of positions) ctx.removeLiquidity(p.id);
      positions = [];
      if (spec.recentre === 'side') return placeBeside(ctx);
      const eth = spare(ctx);
      const tokenEth = ctx.tokenValueEth(ctx.ledger.token);
      if (eth > tokenEth) {
        const buy = (eth - tokenEth) / 2n;
        if (buy > 0n) ctx.buyOnLaunch(buy);
      } else if (tokenEth > 0n) {
        const sell = (ctx.ledger.token * ((tokenEth - eth) / 2n)) / tokenEth;
        if (sell > 0n) ctx.sellOnLaunch(sell);
      }
      place(ctx);
    },
  };
}

/** Every M8 range strategy: 3 fee tiers × (fixed full, wide, narrow; re-centred by swapping or beside, wide or narrow). */
export function rangeSpecs(): RangeSpec[] {
  const out: RangeSpec[] = [];
  for (const tier of Object.keys(FEE_TIERS) as FeeTier[]) {
    for (const width of ['full', 'wide', 'narrow'] as Width[]) out.push({ tier, width, recentre: 'none' });
    for (const recentre of ['swap', 'side'] as Recentre[]) for (const width of ['wide', 'narrow'] as Width[]) out.push({ tier, width, recentre });
  }
  return out;
}

/** Looks up a strategy by id: the references, or a range id such as "recentre-0.3%-narrow". */
export function strategyById(id: string): Strategy | null {
  if (id === doNothing.id) return doNothing;
  if (id === hold.id) return hold;
  const spec = rangeSpecs().find((s) => rangeId(s) === id);
  return spec ? rangeStrategy(spec) : null;
}

export const STRATEGIES: Record<string, Strategy> = { [doNothing.id]: doNothing, [hold.id]: hold };

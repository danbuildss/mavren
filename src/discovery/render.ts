import type { MarketPassport } from './passport.js';

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Plain-text summary of a passport for people. The JSON file is the authoritative record. */
export function renderPassport(p: MarketPassport): string {
  const quote = p.pool.quoteIsNativeEth ? 'ETH' : short(p.pool.quoteCurrency);
  const lines = [
    `Mavren market passport · ${p.market.name} (${p.token.symbol})`,
    `Status: ${p.status}   (${p.checks.filter((c) => c.status === 'pass').length}/${p.checks.length} checks passed)`,
    `Read at block ${p.block.number} (${p.block.timestamp}) on chain ${p.market.chainId}`,
    '',
    `Token        ${p.token.address}  ${p.token.name} / ${p.token.symbol}, ${p.token.decimals} decimals, supply ${formatUnits(p.token.totalSupply, p.token.decimals)}`,
    `Pool ID      ${p.pool.poolId}`,
    `Pair         ${p.token.symbol} / ${quote}   fee ${p.pool.poolKey.fee}, tick spacing ${p.pool.poolKey.tickSpacing}`,
    `Hook         ${p.pool.poolKey.hooks}`,
    `Launched     block ${p.pool.launch.block} (${p.pool.launch.timestamp}), tx ${p.pool.launch.txHash}`,
    '',
    `Tax          buy ${p.tax.buyPercent}% · sell ${p.tax.sellPercent}%`,
    `  per trade  Clanker ${p.tax.effectiveBuy.protocolPercent}% · creator side ${p.tax.effectiveBuy.creatorPercent}% · burn ${p.tax.effectiveBuy.burnPercent}% · dividends ${p.tax.effectiveBuy.dividendPercent}% · integrator ${p.tax.effectiveBuy.integratorPercent}%`,
    `Reward slots ${p.recipients.feeSlots.map((s) => `${short(s.recipient)} ${s.weightBps / 100}%${s.isCreator ? ' (creator slot)' : ''}`).join(', ')}`,
    `Creator      ${p.recipients.currentCreator}`,
    `Dividends    ${p.recipients.dividendContract ?? 'none'}`,
    '',
    `Liquidity    adds/removals gated by hook: ${p.liquidity.liquidityChangesGatedByHook ? 'yes' : 'NO'}`,
    `Price        ${p.price.quotePerToken} ${quote} per ${p.token.symbol}  (tick ${p.price.tick})`,
    '',
    'Checks',
    ...p.checks.map((c) => `  [${c.status === 'pass' ? 'PASS' : 'FAIL'}] ${c.description}${c.status === 'fail' ? `\n         ${c.detail}` : ''}`),
  ];
  return lines.join('\n');
}

function formatUnits(value: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const whole = (value / base).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = (value % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

import { fixed, round, sig, thousands, type DailyReport, type Notable } from '../report/daily.js';
import { escapeHtml } from './telegram.js';

/**
 * Founder-level Telegram messages (D-021). Plain language, from fixed rules: every number comes from the
 * report, and every sentence is chosen by a threshold in this file. No LLM (D-010). Information, not advice.
 */

export interface TimeZone {
  offsetMinutes: number;
  label: string;
}

const SCALE = 10n ** 30n;
const e = escapeHtml;

/** a × b for decimal strings, as a decimal string (display only). */
function mul(a: string, b: string): string {
  const p = fixed(a) * fixed(b);
  const neg = p < 0n;
  const v = neg ? -p : p;
  const w = v / (SCALE * SCALE);
  const f = (v % (SCALE * SCALE)).toString().padStart(60, '0').slice(0, 30);
  return `${neg ? '-' : ''}${w}.${f}`;
}
const num = (s: string) => Number(s); // for comparisons and ratios in wording only, never displayed as a figure
const usd = (s: string | null, places = 0) => (s === null ? null : `$${thousands(round(s, places))}`);
const usdSmall = (s: string | null) => (s === null ? null : `$${sig(s, 3)}`);
const pct = (s: string, places = 0) => `${thousands(round(s.replace('-', ''), places))}%`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function localTime(iso: string, tz: TimeZone): { date: string; time: string } {
  const d = new Date(Date.parse(iso) + tz.offsetMinutes * 60_000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return {
    date: `${days[d.getUTCDay()]} ${d.getUTCDate()} ${months[d.getUTCMonth()]}`,
    time: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
  };
}

/** USD needed to move the price 5% (the smaller of the two directions). */
function depthUsd(r: DailyReport): string | null {
  if (!r.usd) return null;
  const eth = num(r.depth5.downEth) < num(r.depth5.upEth) ? r.depth5.downEth : r.depth5.upEth;
  return mul(eth, r.usd.usdPerEth);
}

/** Plain reasons for a status other than VERIFIED. */
export function plainReasons(r: DailyReport): string[] {
  return r.reasons.map((x) => {
    let m: RegExpMatchArray | null;
    if ((m = x.match(/^data is (\d+) s old/))) return `the latest data is ${Math.round(Number(m[1]) / 60)} minutes old`;
    if (x.startsWith('the ETH/USD price')) return 'the dollar price from Chainlink is out of date';
    if (x === 'no ETH/USD price stored') return 'there is no dollar price yet';
    if ((m = x.match(/^GeckoTerminal's price differs by (-?[\d.]+)%/))) return `GeckoTerminal's price differs from ours by ${pct(m[1]!, 1)}`;
    if ((m = x.match(/^GeckoTerminal's 24h volume differs by (-?[\d.]+)%/))) return `GeckoTerminal's trading volume differs from ours by ${pct(m[1]!, 0)}`;
    if ((m = x.match(/^check failed: (\w+) ([\w-]+)/))) return `a safety check failed (${m[1]} ${m[2]})`;
    return x;
  });
}

function priceSentence(change: string | null): string {
  if (change === null) return 'Not enough history yet for a 24-hour comparison.';
  const c = num(change);
  if (c >= 100) return `A big day: the price is up ${pct(change)} in 24 hours.`;
  if (c >= 20) return `A strong day: the price is up ${pct(change)}.`;
  if (c >= 5) return `The price rose ${pct(change)}.`;
  if (c > -5) return `A quiet day for the price (${c >= 0 ? 'up' : 'down'} ${pct(change, 1)}).`;
  if (c > -20) return `The price fell ${pct(change)}.`;
  return `A hard day: the price is down ${pct(change)}.`;
}

function activitySentence(r: DailyReport): string | null {
  if (!r.previous) return null;
  const now = num(r.volume24h.eth);
  const before = num(r.previous.volume24hEth);
  if (before === 0) return now > 0 ? 'Trading started up after a day with none.' : null;
  const ratio = now / before;
  if (ratio >= 1.5) return `Trading was ${ratio.toFixed(1)}× busier than the day before.`;
  if (ratio <= 0.67) return `Trading was quieter than the day before (${Math.round((1 - ratio) * 100)}% less).`;
  return 'Trading was about as busy as the day before.';
}

function holderSentence(r: DailyReport): string | null {
  const c = r.holders.change24h;
  if (c === null || c === 0) return null;
  return c > 0 ? `${c} new holder${c === 1 ? '' : 's'} arrived.` : `${-c} holder${c === -1 ? '' : 's'} left.`;
}

function groupNotables(list: Notable[], r: DailyReport): string[] {
  const lines: string[] = [];
  const price = list.find((n) => n.id === 'price-move');
  if (price) lines.push(`Price ${num(price.facts.changePercent!) > 0 ? 'up' : 'down'} ${pct(price.facts.changePercent!)} in 24 hours${r.price.usd ? ` (now ${usdSmall(r.price.usd)})` : ''}.`);
  const ins = list.filter((n) => n.id === 'holder-change' && !n.facts.changePercentOfSupply!.startsWith('-'));
  const outs = list.filter((n) => n.id === 'holder-change' && n.facts.changePercentOfSupply!.startsWith('-'));
  if (outs.length > 0) {
    const sorted = [...outs].sort((a, b) => num(a.facts.changePercentOfSupply!) - num(b.facts.changePercentOfSupply!));
    lines.push(
      `${outs.length === 1 ? 'A large holder' : `${outs.length} large holders`} sold more than 1% of all tokens: ${sorted
        .slice(0, 3)
        .map((n) => `${short(n.facts.address!)} (${pct(n.facts.changePercentOfSupply!, 1)})`)
        .join(', ')}${outs.length > 3 ? ' and others' : ''}.`,
    );
  }
  if (ins.length > 0) {
    const largest = ins.reduce((a, b) => (num(b.facts.changePercentOfSupply!) > num(a.facts.changePercentOfSupply!) ? b : a));
    lines.push(ins.length === 1 ? `One wallet picked up ${pct(largest.facts.changePercentOfSupply!, 1)} of all tokens (${short(largest.facts.address!)}).` : `${ins.length} wallets each picked up more than 1% of all tokens (largest: ${pct(largest.facts.changePercentOfSupply!, 1)}).`);
  }
  for (const d of list.filter((n) => n.id === 'depth-drop')) lines.push(`The pool got thinner: it takes ${pct(d.facts.changePercent!)} less to move the price 5% ${d.facts.side}.`);
  for (const c of list.filter((n) => n.id === 'claim')) lines.push(`Creator fees were claimed: ${round(c.facts.amount!, 4)} ETH.`);
  return lines;
}

/** The daily brief (HTML for Telegram). */
export function renderBrief(r: DailyReport, tz: TimeZone): string {
  const when = localTime(r.at, tz);
  const dataAt = localTime(r.block.timestamp, tz);
  const short1 = [priceSentence(r.price.change24hPercent), activitySentence(r), holderSentence(r)].filter(Boolean).join(' ');
  const depth = depthUsd(r);
  const lines: string[] = [];
  lines.push(`<b>KELD · Daily brief</b> · ${e(when.date)}`, '');
  if (r.status === 'FAILED') lines.push(`⚠️ <b>Treat today's numbers with care:</b> ${e(plainReasons(r).join('; '))}.`, '');
  lines.push(`<b>In short:</b> ${e(short1)}`, '');
  const price = r.price.usd ? `${usdSmall(r.price.usd)}` : `${sig(r.price.eth, 3)} ETH`;
  const ch = r.price.change24hPercent === null ? '' : ` (${num(r.price.change24hPercent) >= 0 ? 'up' : 'down'} ${pct(r.price.change24hPercent)} in 24h)`;
  lines.push(`<b>Price</b>  ${e(price)}${e(ch)}`);
  const vol = usd(r.volume24h.usd) ?? `${round(r.volume24h.eth, 3)} ETH`;
  lines.push(`<b>Trading</b>  ${e(vol)} traded · ${r.volume24h.trades} trades (${r.volume24h.buys} buys, ${r.volume24h.sells} sells) · ${r.volume24h.traders} traders`);
  lines.push(`<b>Liquidity</b>  ${e(usd(r.liquidity.reserveUsd) ?? `${round(r.liquidity.reserveEth, 3)} ETH`)} in the pool${depth ? ` · about ${e(usd(depth)!)} moves the price 5%` : ''}`);
  const top = r.previous ? ` (a day ago ${round(r.previous.top10PercentOfCirculating, 0)}%)` : '';
  const hc = r.holders.change24h === null ? '' : ` (${r.holders.change24h >= 0 ? '+' : ''}${r.holders.change24h})`;
  lines.push(`<b>Holders</b>  ${r.holders.count}${hc} · the top 10 own ${round(r.holders.top10PercentOfCirculating, 0)}%${e(top)}`);
  lines.push(`<b>Creator fees</b>  ${e(usd(r.creatorTax.earned24hUsd, 2) ?? `${round(r.creatorTax.earned24hEth, 4)} ETH`)} earned in 24h · ${e(usd(r.creatorTax.unclaimedUsd, 2) ?? `${round(r.creatorTax.unclaimedEth, 4)} ETH`)} waiting to be claimed`);

  // What it means: rule-based observations
  const means: string[] = [];
  if (r.volume24h.sells > 0 && r.volume24h.buys / r.volume24h.sells >= 1.5) means.push(`Buyers outnumbered sellers about ${(r.volume24h.buys / r.volume24h.sells).toFixed(1)} to 1.`);
  else if (r.volume24h.buys > 0 && r.volume24h.sells / r.volume24h.buys >= 1.5) means.push(`Sellers outnumbered buyers about ${(r.volume24h.sells / r.volume24h.buys).toFixed(1)} to 1.`);
  means.push(...groupNotables(r.notable.filter((n) => n.id === 'holder-change' || n.id === 'claim'), r));
  if (r.previous) {
    const d = num(r.holders.top10PercentOfCirculating) - num(r.previous.top10PercentOfCirculating);
    if (d <= -2) means.push('Ownership is spreading out: the biggest holders own a smaller share than a day ago.');
    if (d >= 2) means.push('Ownership is getting more concentrated: the biggest holders own a larger share than a day ago.');
  }
  if (depth !== null && num(depth) < 500) means.push(`The pool is still small, so a trade of a few hundred dollars moves the price noticeably. Expect sharp swings.`);
  else if (r.depth5.downChange24hPercent !== null && num(r.depth5.downChange24hPercent) <= -20) means.push('The pool got thinner than a day ago, so the price moves more easily.');
  if (means.length > 0) lines.push('', '<b>What it means</b>', ...means.map((m) => `• ${e(m)}`));

  const tail =
    r.status === 'VERIFIED'
      ? `Checked on the blockchain: all ${r.checks.length} checks passed · data from ${dataAt.time} (${tz.label})`
      : r.status === 'DEGRADED'
        ? `Caution: ${plainReasons(r).join('; ')} · data from ${dataAt.time} (${tz.label})`
        : `Data from ${dataAt.time} (${tz.label})`;
  lines.push('', `<i>${e(tail)}</i>`, `<i>Information, not advice.</i>`);
  return lines.join('\n');
}

/** One grouped alert for the notable items that are due. */
export function renderAlert(r: DailyReport, due: Notable[], tz: TimeZone): string {
  const t = localTime(r.at, tz);
  return [`<b>KELD · Alert</b> · ${t.time} (${e(tz.label)})`, '', ...groupNotables(due, r).map((l) => e(l)), '', '<i>Information, not advice. More in the next daily brief.</i>'].join('\n');
}

export function renderStatusNotice(r: DailyReport, tz: TimeZone): string {
  const t = localTime(r.at, tz);
  const reasons = plainReasons(r);
  const body =
    r.status === 'FAILED'
      ? `I couldn't fully verify the latest numbers, so treat them with care. Why: ${reasons.join('; ')}.`
      : `The numbers are fine, but with a caution: ${reasons.join('; ')}.`;
  return [`<b>Mavren · System notice</b> (not market news) · ${t.time} (${e(tz.label)})`, '', e(body), '', e("No action needed. I'll check again next hour.")].join('\n');
}

export function renderRecovered(r: DailyReport, tz: TimeZone): string {
  const t = localTime(r.at, tz);
  return [`<b>Mavren · System notice</b> (not market news) · ${t.time} (${e(tz.label)})`, '', e(`All good again: every check passes and the data is fresh.`)].join('\n');
}

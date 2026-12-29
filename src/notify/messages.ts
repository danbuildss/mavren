import { fixed, round, sig, thousands, type DailyReport, type Notable } from '../report/daily.js';
import { escapeHtml } from './telegram.js';
import type { WeeklyReview } from '../report/weekly.js';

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

const link = (a: string) => `<a href="https://basescan.org/address/${a}">${short(a)}</a>`;
const ethUsd = (r: DailyReport, eth: string) => `${round(eth, 3)} ETH${r.usd ? ` (~${usd(mul(eth, r.usd.usdPerEth))})` : ''}`;
const pctSupply = (s: string) => `${round(s.replace('-', ''), 1)}%`;
const day = (isoTs: string | null, tz: TimeZone) => (isoTs ? localTime(isoTs, tz).date.replace(/^\w+ /, '') : 'an unknown date');
const hoursBetween = (a: string | null, b: string | null) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 3_600_000) : null);
const multipleText = (m: string) => `${round(m, 1)}×`;

/** One seller's story as HTML lines (headline, facts, meaning). */
function sellerStory(r: DailyReport, n: Notable, tz: TimeZone): string[] {
  const a = n.facts.address!;
  const w = r.wallets[a];
  const sold = pctSupply(n.facts.changePercentOfSupply!);
  if (!w) return [`<b>A large holder sold ${sold} of all tokens.</b>`, link(a)];
  const out: string[] = [];
  const m = w.multiple === null ? null : num(w.multiple);
  if (w.bought.trades === 0) {
    out.push(`<b>A holder sold ${sold} of all tokens it never bought.</b>`, link(a));
    out.push(`• It received its tokens by transfer${w.mainSource ? ` from ${link(w.mainSource)}` : ''}, so its cost is unknown`);
  } else {
    if (w.exited) out.push(m !== null && m >= 1 ? `<b>A holder has sold out, at about ${multipleText(w.multiple!)} its cost.</b>` : `<b>A holder has sold out at a loss (${multipleText(w.multiple ?? '0')} its cost).</b>`);
    else out.push(m !== null && m >= 1 ? `<b>A holder took profit: sold ${sold} of all tokens at about ${multipleText(w.multiple!)} its cost.</b>` : `<b>A holder sold ${sold} of all tokens at a loss (${multipleText(w.multiple ?? '0')} its cost).</b>`);
    out.push(link(a));
    out.push(`• Bought ${e(round(w.bought.percentOfSupply, 1))}% of all tokens ${w.bought.trades === 1 ? 'on' : 'from'} ${e(day(w.bought.first, tz))}, for ${e(ethUsd(r, w.bought.eth))}`);
    const held = hoursBetween(w.bought.first, w.sold.last);
    out.push(`• Sold in ${w.sold.trades} step${w.sold.trades === 1 ? '' : 's'}${held !== null ? `, the last ${held} hours after its first buy` : ''}${w.costRecovered && !w.exited ? '; it already has its money back' : ''}`);
    out.push(`• Took out ${e(ethUsd(r, w.sold.eth))} in total`);
  }
  if (!w.exited) out.push(`• Still holds ${e(round(w.balancePercentOfSupply, 1))}% of all tokens`);
  let meaning: string;
  if (w.bought.trades === 0) meaning = 'Tokens that are moved in and then sold are sometimes team, airdrop or OTC allocations. Worth knowing who this is.';
  else if (m !== null && m >= 1) meaning = 'Profit-taking after a run is normal and not a sign of trouble on its own. Worth watching if other early buyers do the same.';
  else meaning = 'Selling at a loss can mean a holder lost confidence. One seller is not a trend.';
  out.push('', `<i>What it means:</i> ${e(meaning)}`);
  return out;
}

/** Buyers and receivers, grouped into one or two lines. */
function buyerLines(r: DailyReport, ins: Notable[]): string[] {
  const lines: string[] = [];
  const bought = ins.filter((n) => (r.wallets[n.facts.address!]?.bought.trades ?? 1) > 0);
  const moved = ins.filter((n) => r.wallets[n.facts.address!]?.bought.trades === 0);
  if (bought.length > 0) {
    const largest = bought.reduce((x, y) => (num(y.facts.changePercentOfSupply!) > num(x.facts.changePercentOfSupply!) ? y : x));
    const newOnes = bought.filter((n) => {
      const w = r.wallets[n.facts.address!];
      return w?.firstSeen && Date.parse(r.at) - Date.parse(w.firstSeen) < 48 * 3_600_000;
    }).length;
    const head =
      bought.length === 1
        ? `One wallet bought ${pctSupply(largest.facts.changePercentOfSupply!)} of all tokens: ${link(largest.facts.address!)}.`
        : `${bought.length} wallets each bought more than 1% of all tokens (largest: ${link(largest.facts.address!)}, ${pctSupply(largest.facts.changePercentOfSupply!)}).`;
    lines.push(head + (newOnes > 0 ? ` ${newOnes === bought.length ? (bought.length === 1 ? 'It is' : 'All are') : `${newOnes} are`} new in the last 48 hours.` : ''));
  }
  for (const n of moved) {
    const w = r.wallets[n.facts.address!]!;
    lines.push(`${link(n.facts.address!)} received ${pctSupply(n.facts.changePercentOfSupply!)} of all tokens by transfer${w.mainSource ? ` from ${link(w.mainSource)}` : ''}, not by buying. Often a move between wallets of one owner; Mavren cannot confirm that.`);
  }
  return lines;
}

/** All due notable items as HTML blocks (each block is a list of lines). */
function notableBlocks(list: Notable[], r: DailyReport, tz: TimeZone): string[][] {
  const blocks: string[][] = [];
  const price = list.find((n) => n.id === 'price-move');
  if (price) blocks.push([`<b>Price ${num(price.facts.changePercent!) > 0 ? 'up' : 'down'} ${e(pct(price.facts.changePercent!))} in 24 hours</b>${r.price.usd ? ` (now ${e(usdSmall(r.price.usd)!)})` : ''}.`]);
  const holders = list.filter((n) => n.id === 'holder-change');
  const outs = holders.filter((n) => n.facts.changePercentOfSupply!.startsWith('-')).sort((x, y) => num(x.facts.changePercentOfSupply!) - num(y.facts.changePercentOfSupply!));
  for (const n of outs.slice(0, 3)) blocks.push(sellerStory(r, n, tz));
  if (outs.length > 3) blocks.push([`${outs.length - 3} more large holders sold; details in the next daily brief.`]);
  const ins = buyerLines(r, holders.filter((n) => !n.facts.changePercentOfSupply!.startsWith('-')));
  if (ins.length > 0) blocks.push(ins);
  for (const d of list.filter((n) => n.id === 'depth-drop')) blocks.push([e(`The pool got thinner: it takes ${pct(d.facts.changePercent!)} less to move the price 5% ${d.facts.side}.`)]);
  for (const c of list.filter((n) => n.id === 'claim')) blocks.push([e(`Creator fees were claimed: ${round(c.facts.amount!, 4)} ETH.`)]);
  return blocks;
}

const PHASE_NAMES: Record<string, string> = {
  'too-early': 'Too early to tell',
  quiet: 'Quiet',
  momentum: 'Momentum',
  'sell-off': 'Sell-off',
  accumulation: 'Accumulation',
  'profit-taking': 'Profit-taking',
  distribution: 'Distribution',
  balanced: 'Balanced',
};

/** Mavren's read: the phase in words (fixed rules, market-read/1). */
export function readText(r: DailyReport): string {
  const x = r.read;
  const name = PHASE_NAMES[x.phase]!;
  switch (x.phase) {
    case 'too-early':
      return `${name}: less than a day of history.`;
    case 'quiet':
      return `${name}: little price movement and normal trading.`;
    case 'momentum': {
      const who =
        x.newBuyerSharePercent !== null && num(x.newBuyerSharePercent) >= 50
          ? `new wallets are driving the price (${x.newBuyerSharePercent}% of buying came from wallets new in the last 48 hours).`
          : 'existing holders are buying more.';
      const pt = x.profitTakers24h > 0 ? ` Early buyers are starting to take profits: ${x.profitTakers24h} sold at 1.5× their cost or more${x.exits24h > 0 ? `, and ${x.exits24h} sellers sold everything` : ''}.` : '';
      return `${name}: ${who}${pt}`;
    }
    case 'sell-off':
      return `${name}: the price fell sharply and sellers were in control (${round(x.sells24hEth, 2)} ETH sold vs ${round(x.buys24hEth, 2)} ETH bought).`;
    case 'accumulation':
      return `${name}: more ETH came in through buys than went out through sells (${round(x.buys24hEth, 2)} vs ${round(x.sells24hEth, 2)} ETH), without a big price move.`;
    case 'profit-taking':
      return `${name}: more ETH went out through sells than came in (${round(x.sells24hEth, 2)} vs ${round(x.buys24hEth, 2)} ETH) while the price held up.`;
    case 'distribution':
      return `${name}: holders are selling into a falling price (${round(x.sells24hEth, 2)} ETH sold vs ${round(x.buys24hEth, 2)} ETH bought).`;
    default:
      return `${name}: buying and selling roughly matched.`;
  }
}

/** Up to three things to watch (fixed rules). */
export function watchList(r: DailyReport): string[] {
  const w: string[] = [];
  const c = r.price.change24hPercent === null ? null : num(r.price.change24hPercent);
  if (r.read.top10New48h >= 3) w.push(`Whether the new large holders keep holding: ${r.read.top10New48h} of the top 10 arrived in the last 48 hours.`);
  if (c !== null && c >= 20 && r.previous) w.push(`Whether the price holds above yesterday's level (${r.previous.priceUsd ? usdSmall(r.previous.priceUsd) : `${sig(r.previous.priceEth, 3)} ETH`}).`);
  if (c !== null && c <= -20) w.push('Whether the selling slows down.');
  if (num(r.holders.top10PercentOfCirculating) >= 50) w.push(`The top 10 own ${round(r.holders.top10PercentOfCirculating, 0)}%: a sale by any one of them moves the price.`);
  if (num(r.creatorTax.unclaimedEth) > 0) w.push(`Creator fees waiting to be claimed: ${usd(r.creatorTax.unclaimedUsd, 2) ?? `${round(r.creatorTax.unclaimedEth, 4)} ETH`}.`);
  return w.slice(0, 3);
}

/** One line per seller for the daily brief. */
function sellerLine(r: DailyReport, n: Notable): string {
  const w = r.wallets[n.facts.address!];
  const parts = [`${link(n.facts.address!)} sold ${pctSupply(n.facts.changePercentOfSupply!)} of all tokens`];
  if (w?.bought.trades === 0) parts.push(' it had received by transfer');
  else if (w?.multiple) parts.push(` at about ${multipleText(w.multiple)} its cost`);
  if (w?.exited) parts.push(', and has sold out');
  return parts.join('') + '.';
}

/** The daily brief (HTML for Telegram). */
export function renderBrief(r: DailyReport, tz: TimeZone): string {
  const when = localTime(r.at, tz);
  const dataAt = localTime(r.block.timestamp, tz);
  const summary = [priceSentence(r.price.change24hPercent), activitySentence(r), holderSentence(r)].filter(Boolean).join(' ');
  const depth = depthUsd(r);
  const lines: string[] = [];
  lines.push(`<b>KELD · Daily brief</b> · ${e(when.date)}`, '');
  if (r.status === 'FAILED') lines.push(`⚠️ <b>Treat today's numbers with care:</b> ${e(plainReasons(r).join('; '))}.`, '');
  lines.push(`<b>In short:</b> ${e(summary)}`, '');
  lines.push(`<b>Mavren's read</b>`, e(readText(r)), '');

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
  const bh = r.read.busiestHour;
  if (bh) {
    const s = localTime(bh.start, tz).time;
    const end = localTime(new Date(Date.parse(bh.start) + 3_600_000).toISOString(), tz).time;
    lines.push(`<b>Busiest hour</b>  ${s}–${end}: the price swung ${e(pct(bh.rangePercent))} within the hour (${bh.trades} trades)`);
  }

  const means: string[] = [];
  if (r.volume24h.sells > 0 && r.volume24h.buys / r.volume24h.sells >= 1.5) means.push(e(`Buyers outnumbered sellers about ${(r.volume24h.buys / r.volume24h.sells).toFixed(1)} to 1.`));
  else if (r.volume24h.buys > 0 && r.volume24h.sells / r.volume24h.buys >= 1.5) means.push(e(`Sellers outnumbered buyers about ${(r.volume24h.sells / r.volume24h.buys).toFixed(1)} to 1.`));
  const holders = r.notable.filter((n) => n.id === 'holder-change');
  means.push(...buyerLines(r, holders.filter((n) => !n.facts.changePercentOfSupply!.startsWith('-'))));
  const outs = holders.filter((n) => n.facts.changePercentOfSupply!.startsWith('-')).sort((x, y) => num(x.facts.changePercentOfSupply!) - num(y.facts.changePercentOfSupply!));
  means.push(...outs.slice(0, 3).map((n) => sellerLine(r, n)));
  if (outs.length > 3) means.push(`${outs.length - 3} more large holders sold.`);
  for (const c of r.notable.filter((n) => n.id === 'claim')) means.push(e(`Creator fees were claimed: ${round(c.facts.amount!, 4)} ETH.`));
  if (r.previous) {
    const d = num(r.holders.top10PercentOfCirculating) - num(r.previous.top10PercentOfCirculating);
    if (d <= -2) means.push('Ownership is spreading out: the biggest holders own a smaller share than a day ago.');
    if (d >= 2) means.push('Ownership is getting more concentrated: the biggest holders own a larger share than a day ago.');
  }
  if (depth !== null && num(depth) < 500) means.push('The pool is still small, so a trade of a few hundred dollars moves the price noticeably. Expect sharp swings.');
  else if (r.depth5.downChange24hPercent !== null && num(r.depth5.downChange24hPercent) <= -20) means.push('The pool got thinner than a day ago, so the price moves more easily.');
  if (means.length > 0) lines.push('', '<b>What it means</b>', ...means.map((m) => `• ${m}`));
  const watch = watchList(r);
  if (watch.length > 0) lines.push('', '<b>What to watch</b>', ...watch.map((m) => `• ${e(m)}`));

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
  const blocks = notableBlocks(due, r, tz).map((b) => b.join('\n'));
  return [`<b>KELD · Alert</b> · ${t.time} (${e(tz.label)})`, '', blocks.join('\n\n'), '', '<i>Information, not advice. More in the next daily brief.</i>'].join('\n');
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

// ---- weekly review (M9, D-028)

const eth = (s: string, places = 2) => `${thousands(round(s.replace('-', ''), places))} ETH`;
const usdOr = (u: string | null, ethFig: string, places = 2) => (u === null ? eth(ethFig, places) : `$${thousands(round(u, 0))}`);
const met = (m: boolean | null) => (m === null ? 'unknown' : m ? '<b>MET</b>' : 'not met');

/** The Monday message: the week in plain words. Every figure comes from the weekly review. */
export function renderWeeklyBrief(w: WeeklyReview, tz: TimeZone): string {
  // The week is a UTC week; its dates are shown in UTC so that it reads Monday to Sunday.
  const utc = { offsetMinutes: 0, label: 'UTC' };
  const first = localTime(w.week.start, utc).date;
  const last = localTime(new Date(Date.parse(w.week.end) - 1000).toISOString(), utc).date;
  const g = w.glance;
  const L: string[] = [];
  L.push(`<b>KELD · Weekly review</b> · ${e(first)} – ${e(last)}`, '');
  if (w.status !== 'VERIFIED') L.push(`⚠️ ${e(`Caution: ${w.reasons.join('; ')}.`)}`, '');

  L.push('<b>The week at a glance</b>');
  const ch = g.priceEth.changePercent;
  const dir = ch === null ? 'unchanged' : num(ch) > 0 ? `up ${pct(ch)}` : num(ch) < 0 ? `down ${pct(ch)}` : 'unchanged';
  L.push(e(`Price ${dir} over the week. Market cap ${usdOr(g.marketCapUsd.start, g.marketCapEth.start, 2)} → ${usdOr(g.marketCapUsd.end, g.marketCapEth.end, 2)} (${eth(g.marketCapEth.start)} → ${eth(g.marketCapEth.end)}).`));
  if (g.high && g.low) {
    const hi = localTime(g.high.at, tz);
    const lo = localTime(g.low.at, tz);
    L.push(e(`Highest: ${eth(g.high.marketCapEth)} market cap on ${hi.date} ${hi.time}. Lowest: ${eth(g.low.marketCapEth)} on ${lo.date} ${lo.time}.`));
  } else L.push('No trades this week.');

  if (w.moves.length > 0) {
    L.push('', '<b>Why it moved</b> (the biggest one-hour moves)');
    for (const m of w.moves) {
      const t = localTime(m.hourStart, tz);
      const end = localTime(new Date(Date.parse(m.hourStart) + 3_600_000).toISOString(), tz).time;
      const up = num(m.changePercent) >= 0;
      const who = m.wallets.map((x) => `${link(x.address)} ${e(eth(x.netEth))}`).join(', ');
      L.push(`• ${e(`${t.date} ${t.time}–${end}: ${up ? 'up' : 'down'} ${pct(m.changePercent)} in ${m.trades} trades.`)}${who ? ` ${up ? 'Biggest buyers' : 'Biggest sellers'}: ${who}.` : ''}`);
    }
  }

  const tr = w.trading;
  L.push('', '<b>Who traded</b>');
  L.push(e(`${eth(tr.volumeEth)}${tr.volumeUsd === null ? '' : ` (${usd(tr.volumeUsd)})`} traded in ${thousands(String(tr.trades))} trades: buys ${eth(tr.buyEth)}, sells ${eth(tr.sellEth)}.`));
  if (tr.traders > 0) L.push(e(`${tr.traders} wallets traded; ${tr.boughtAndSold} of them both bought and sold (${Math.round((100 * tr.boughtAndSold) / tr.traders)}%), so much of the volume is the same money going in and out.`));
  const b = tr.topBuyers[0];
  const s = tr.topSellers[0];
  if (b) L.push(`Biggest net buyer: ${link(b.address)} ${e(`+${eth(b.netEth)}`)}.`);
  if (s) L.push(`Biggest net seller: ${link(s.address)} ${e(`−${eth(s.netEth)}`)}.`);

  const h = w.health;
  const d0 = Math.min(num(h.depth5Eth.start.down), num(h.depth5Eth.start.up));
  const d1 = Math.min(num(h.depth5Eth.end.down), num(h.depth5Eth.end.up));
  L.push('', '<b>Market health</b>');
  const better = d0 > 0 && d1 / d0 >= 1.1 ? 'deeper (better)' : d0 > 0 && d1 / d0 <= 0.9 ? 'thinner (worse)' : 'about the same';
  L.push(e(`To move the price 5% took about ${d0.toFixed(3)} ETH at the start of the week and ${d1.toFixed(3)} ETH at the end: ${better}.`));
  if (h.hourlySwingPercent !== null) L.push(e(`In a typical hour the price moved about ${round(h.hourlySwingPercent, 1)}%.`));

  L.push('', '<b>Holders and creator fees</b>');
  const t0 = num(w.holders.start.top10Percent);
  const t1 = num(w.holders.end.top10Percent);
  L.push(e(`Holders ${w.holders.start.count} → ${w.holders.end.count}. The top 10 own ${t0.toFixed(0)}% → ${t1.toFixed(0)}%${t1 <= t0 - 2 ? ' (more spread out)' : t1 >= t0 + 2 ? ' (more concentrated)' : ''}.`));
  const c = w.creatorTax;
  const claimed = c.claims.reduce((a, x) => a + num(x.thisMarketEth), 0);
  L.push(e(`Creator tax earned this week: ${c.earnedUsd === null ? eth(c.earnedEth, 4) : `${usd(c.earnedUsd)} (${eth(c.earnedEth, 4)})`}.${c.claims.length ? ` Claimed ${c.claims.length} time(s), ${claimed.toFixed(4)} ETH from KELD.` : ''}`));

  const cw = w.watch;
  L.push('', '<b>Second-pool watch</b> (the conditions from decision D-008)');
  const latest = cw.calm.weeks[0]?.hourlySwingPercent;
  L.push(`• Calmer price: ${met(cw.calm.met)}. ${e(`Needs the typical hourly move below ${cw.calm.thresholdPercent}% for ${cw.calm.weeksNeeded} weeks in a row; this week ${latest == null ? 'unknown' : `${round(latest, 1)}%`}.`)}`);
  const top = cw.routing.pools[0];
  const routingDetail =
    cw.routing.scannedTo === null
      ? 'The scan of other Clanker tokens has not run yet.'
      : cw.routing.secondPools === 0
        ? 'No other Clanker token has a second pool with a fee of 1% or less.'
        : `Of ${cw.routing.secondPools} second pools of Clanker tokens, ${cw.routing.pools.filter((p) => p.qualifies).length || 'none'} took ${cw.routing.sharePercentNeeded}% of their token's trading with ${cw.routing.minLiquidityEth} ETH of liquidity.${top && top.sharePercent !== null ? ` The busiest took ${round(top.sharePercent, 1)}%.` : ''}`;
  L.push(`• Real trading in second pools: ${met(cw.routing.met)}. ${e(routingDetail)}`);
  L.push(e('Mavren only reports this; it changes nothing.'));

  L.push('', `<i>${e(`Times in ${tz.label}. A small market: weekly figures swing a lot and one wallet can change them. Full review in the run’s download (daily-report).`)}</i>`, '<i>Information, not advice.</i>');
  return L.join('\n');
}

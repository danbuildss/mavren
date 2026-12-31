#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Address } from 'viem';
import { createReadOnlyChain, describeRpcUrl } from '../chain/readOnlyChain.js';
import { recordingChain, saveFixture } from '../chain/recording.js';
import { loadMarketConfig } from '../config/market.js';
import { buildPassport } from '../discovery/passport.js';
import { renderPassport } from '../discovery/render.js';
import { resolveUsdFeed } from '../indexer/onlineChecks.js';
import { planFromPassport } from '../indexer/plan.js';
import { computeStats, loadPlan, renderStats } from '../indexer/stats.js';
import { computeFees, renderFees } from '../fees/accounting.js';
import { buildDailyReport, loadThresholds, renderDailyReport } from '../report/daily.js';
import { deliver, loadNotifyConfig, loadNotifyState, planMessages, saveNotifyState, weeklyDue } from '../notify/run.js';
import { renderWeeklyBrief } from '../notify/messages.js';
import { buildWeeklyReview, DEFAULT_WEEKLY, loadWeeklyConfig, saveWeekly, type WeeklyReview } from '../report/weekly.js';
import { updateCensus } from '../census/census.js';
import { makeBackup, restoreBackup } from '../store/backup.js';
import { createTelegram } from '../notify/telegram.js';
import { computeMetrics, DEFAULT_SIZES, renderMetrics } from '../metrics/market.js';
import { DEFAULT_CHUNK, sync } from '../indexer/sync.js';
import { clankerV5HookAbi } from '../protocols/clanker-v5/abis.js';
import { openDb, setMeta } from '../store/db.js';
import { MavrenError } from '../util/errors.js';
import { fetchGeckoTerminalHistory, fetchGeckoTerminalPool } from '../crosscheck/geckoterminal.js';
import { toReportJson } from '../util/json.js';
import { DEFAULT_SIMULATION, renderSimulation, runSimulation, strategyIds } from '../sim/run.js';
import { DEFAULT_BENCHMARK, loadBenchmarkFile, renderBenchmark, runBenchmarkParallel } from '../sim/benchmark.js';

const DEFAULT_RPC = 'https://mainnet.base.org';
/** Chosen by test in M2 (D-014): free, no key, 50,000 blocks per log query. See docs/research/2026-12-21-history-provider-test.md. */
const DEFAULT_HISTORY_RPC = 'https://base-rpc.publicnode.com';
const DEFAULT_MARKET = 'config/markets/keld-base.json';
const DEFAULT_THRESHOLDS = 'config/report-thresholds.json';
const DEFAULT_NOTIFY = 'config/notify.json';

const USAGE = `Usage: mavren verify [options]
       mavren sync [options]
       mavren stats [options]
       mavren metrics [options]
       mavren fees [options]
       mavren report [options]
       mavren notify [options]
       mavren telegram-connect
       mavren simulate [options]
       mavren benchmark [options]
       mavren census [options]
       mavren weekly [options]
       mavren backup [options]
       mavren restore --backup <dir> [options]

Commands:
  verify   Read the chain and prove a token's pool configuration (market passport)
  sync     Download the market's trade, tax and transfer history into a local database, or update it
  stats    Summarise the local history and run consistency checks (offline)
  metrics  Price, depth, impact, volume, traders, volatility and holders from the local history (offline)
  fees     Creator tax earned, claimed and unclaimed, reconciled with the fee escrow (offline; never claims)
  report   The daily market-health report: one page from stats, metrics and fees, saved as JSON and text (offline)
  notify   Send to Telegram what is due: the daily report, new notable items, status problems (send-only)
  telegram-connect  One-time setup: find the chat that messaged your bot and send it the next step
  simulate Replay the market's real trades with a strategy, against "do nothing" and "hold" (offline; nothing is sent)
  benchmark  Every second-pool strategy × start × capital × routing share, against "hold" (offline; nothing is sent)
  census   Scan Base for other Clanker tokens' second pools and their trading, for the weekly review's watch (read-only)
  weekly   The weekly market review for the last full week, saved as JSON and text (offline)
  backup   Save a checked copy of the database and the notify state when one is due, weekly (offline)
  restore  Put a backup in place of a missing database, after checking it (offline; never overwrites)

Common options:
  --market <file>   Market config (default: ${DEFAULT_MARKET})
  --json            Print JSON instead of the summary
  -h, --help        Show this help

verify options:
  --block <number>  Pin every read to this block (default: latest)
  --out <dir>       Where to write the passport JSON (default: data/passports)
  --record <file>   Also save every chain response as a replay fixture

sync, stats, metrics, fees and report options:
  --db <file>       Database file (default: data/<market id>.sqlite)
  --to <number>     sync: stop at this block (default: latest finalized block)
                    stats, metrics, fees, report: report up to this block (default: last synced block)
  --chunk <blocks>  sync: blocks per history request (default: ${DEFAULT_CHUNK})
  --sizes <list>    metrics: trade sizes in ETH for price impact (default: ${DEFAULT_SIZES.join(',')})

report options:
  --at <time>          Report time, ISO 8601 (default: now). Same data, block and time give an identical report
  --out <dir>          Where to save <date>.json and <date>.md (default: data/reports/<market id>)
  --thresholds <file>  Status and notable thresholds (default: ${DEFAULT_THRESHOLDS})

notify options (also --db, --at, --thresholds):
  --state <file>       What was already sent (default: data/notify-state-<market id>.json)
  --notify-config <f>  When to send (default: ${DEFAULT_NOTIFY})
  --dry-run            Print the messages instead of sending them
  --archive <dir>      When the daily brief is sent, also save its full report there as <date>.json and .md

weekly options (also --db, --at):
  --out <dir>             Where to save weekly-<last day>.json and .md (default: data/weekly/<market id>)
  --weekly-config <file>  Week end day, list sizes and the second-pool watch thresholds (default: ${DEFAULT_WEEKLY})
  The week is the last full week ending at 00:00 UTC on the configured day at or before --at.
  notify also sends it on that day (see config/notify.json) and, with --archive, saves it there.

backup and restore options (also --db, --state):
  --out <dir>       backup: where to write the backup (default: data/backup)
  --force           backup: write one even if the last is less than 7 days old
  --backup <dir>    restore: the backup to restore (its manifest, database and notify state)

census options (also --db, --chunk, --weekly-config):
  The first run scans from census.fromBlock in the weekly config to the market's synced block; later runs continue from there.

simulate options (also --db, --to):
  --strategy <id>      do-nothing, hold, or a second-pool strategy such as range-0.3%-full or
                       recentre-swap-1%-wide (default: hold). mavren simulate --strategy list shows them all
  --from <number>      The strategy starts after this block (default: launch block)
  --sim-config <file>  Capital, gas and how inventory is obtained (default: ${DEFAULT_SIMULATION})
  Every run repeats with gas ×10 (D-025 assumption 2). Same data and options give byte-identical output.

benchmark options (also --db, --to):
  --bench-config <f>   Starts, capitals, routing shares and gas (default: ${DEFAULT_BENCHMARK})
  --out <dir>          Where to save benchmark-<block>.json and .md (default: data/benchmarks/<market id>)
  --jobs <n>           Threads to run on (default: 1). The output is the same for any number

Environment:
  MAVREN_RPC_URL          Official JSON-RPC endpoint (default: ${DEFAULT_RPC})
  MAVREN_HISTORY_RPC_URL  Endpoint for log history (default: ${DEFAULT_HISTORY_RPC})
  Both are treated as secrets: never printed in full.
  MAVREN_CROSSCHECK=off   sync: skip the GeckoTerminal snapshot (cross-check only, D-018)
  TELEGRAM_BOT_TOKEN      notify, telegram-connect: the bot key from BotFather (secret; never printed)
  TELEGRAM_CHAT_ID        notify: your chat, as telegram-connect tells you (secret; never printed)

Exit codes: 0 verified (metrics, fees: also DEGRADED, when only the USD price is stale; report: also DEGRADED) · 2 a check failed · 1 error`;

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === '-h' || command === '--help') {
    console.log(USAGE);
    return command ? 0 : 1;
  }
  const { values } = parseArgs({
    args: rest,
    options: {
      market: { type: 'string', default: DEFAULT_MARKET },
      block: { type: 'string' },
      out: { type: 'string' },
      at: { type: 'string' },
      thresholds: { type: 'string', default: DEFAULT_THRESHOLDS },
      state: { type: 'string' },
      'notify-config': { type: 'string', default: DEFAULT_NOTIFY },
      'dry-run': { type: 'boolean', default: false },
      archive: { type: 'string' },
      record: { type: 'string' },
      db: { type: 'string' },
      to: { type: 'string' },
      chunk: { type: 'string' },
      sizes: { type: 'string' },
      strategy: { type: 'string' },
      from: { type: 'string' },
      'sim-config': { type: 'string', default: DEFAULT_SIMULATION },
      'bench-config': { type: 'string', default: DEFAULT_BENCHMARK },
      jobs: { type: 'string' },
      'weekly-config': { type: 'string', default: DEFAULT_WEEKLY },
      backup: { type: 'string' },
      force: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const allowed: Record<string, string[]> = {
    verify: ['block', 'out', 'record'],
    sync: ['db', 'to', 'chunk'],
    stats: ['db', 'to'],
    metrics: ['db', 'to', 'sizes'],
    fees: ['db', 'to'],
    report: ['db', 'to', 'at', 'out', 'thresholds'],
    notify: ['db', 'at', 'thresholds', 'state', 'notify-config', 'dry-run', 'archive'],
    weekly: ['db', 'at', 'out'],
    census: ['db', 'chunk'],
    backup: ['db', 'state', 'out', 'force'],
    restore: ['db', 'state', 'backup'],
    'telegram-connect': [],
    simulate: ['db', 'to', 'strategy', 'from'],
    benchmark: ['db', 'to', 'out', 'jobs'],
  };
  if (!(command in allowed)) {
    console.error(`Unknown command "${command}".\n\n${USAGE}`);
    return 1;
  }
  for (const key of ['block', 'record', 'db', 'to', 'chunk', 'sizes', 'out', 'at', 'state', 'strategy', 'from', 'archive', 'jobs', 'backup'] as const) {
    if (values[key] !== undefined && !allowed[command]!.includes(key)) throw new MavrenError('USAGE', `--${key} does not apply to ${command}`);
  }

  if (values.thresholds !== DEFAULT_THRESHOLDS && command !== 'report' && command !== 'notify') throw new MavrenError('USAGE', `--thresholds does not apply to ${command}`);
  if (values['sim-config'] !== DEFAULT_SIMULATION && command !== 'simulate') throw new MavrenError('USAGE', '--sim-config applies only to simulate');
  if (values.force && command !== 'backup') throw new MavrenError('USAGE', '--force applies only to backup');
  if (values['weekly-config'] !== DEFAULT_WEEKLY && !['weekly', 'notify', 'census'].includes(command)) throw new MavrenError('USAGE', '--weekly-config applies only to weekly, notify and census');
  if (values['bench-config'] !== DEFAULT_BENCHMARK && command !== 'benchmark') throw new MavrenError('USAGE', '--bench-config applies only to benchmark');
  if (command === 'simulate' && values.strategy === 'list') {
    console.log(strategyIds().join('\n'));
    return 0;
  }
  if ((values['notify-config'] !== DEFAULT_NOTIFY || values['dry-run']) && command !== 'notify') throw new MavrenError('USAGE', `--notify-config and --dry-run apply only to notify`);

  if (command === 'telegram-connect') {
    const telegram = createTelegram(process.env.TELEGRAM_BOT_TOKEN ?? '');
    const chats = await telegram.privateChats();
    if (chats.length === 0) throw new MavrenError('USAGE', 'nobody has messaged the bot in the last 24 hours. Open your bot in Telegram, send it any message, then run this again');
    if (chats.length > 1) throw new MavrenError('USAGE', `${chats.length} different people have messaged the bot, so Mavren cannot tell which chat is yours. Nothing was sent. Make a new bot (or wait 24 hours), message it only from your own account, and run this again`);
    const chat = chats[0]!;
    await telegram.sendMessage(
      chat.id,
      [
        'Mavren is connected to this chat.',
        '',
        `Your chat ID is: ${chat.id}`,
        '',
        'Last step: in GitHub, open the mavren repository → Settings → Secrets and variables → Actions → New repository secret.',
        'Name: TELEGRAM_CHAT_ID',
        'Secret: the number above.',
        '',
        'This bot only sends; it does not read or act on messages.',
      ].join('\n'),
    );
    console.log('Found one chat and sent it a message with the last step. (The chat ID is not printed here, because these logs can be public.)');
    return 0;
  }
  const block = blockArg('--block', values.block);
  const to = blockArg('--to', values.to);
  const chunk = blockArg('--chunk', values.chunk);
  if (chunk === 0n) throw new MavrenError('USAGE', '--chunk must be at least 1');

  const market = await loadMarketConfig(values.market);
  const dbPath = values.db ?? join('data', `${market.id}.sqlite`);

  if (command === 'simulate') {
    const db = openDb(dbPath);
    try {
      const out = await runSimulation(db, {
        strategy: values.strategy ?? 'hold',
        configFile: values['sim-config'],
        ...(to === undefined ? {} : { toBlock: to }),
        ...(values.from === undefined ? {} : { fromBlock: blockArg('--from', values.from)! }),
      });
      console.log(values.json ? toReportJson(out) : renderSimulation(out));
      return 0;
    } finally {
      db.close();
    }
  }

  if (command === 'benchmark') {
    const jobs = values.jobs === undefined ? 1 : Number(values.jobs);
    if (!Number.isInteger(jobs) || jobs < 1 || jobs > 64) throw new MavrenError('USAGE', '--jobs must be a whole number from 1 to 64');
    const file = await loadBenchmarkFile(values['bench-config']);
    const db = openDb(dbPath);
    try {
      let shown = -1;
      const out = await runBenchmarkParallel(dbPath, db, file, {
        jobs,
        ...(to === undefined ? {} : { toBlock: Number(to) }),
        onProgress: (d, n) => {
          const p = Math.floor((d * 10) / n);
          if (p !== shown) {
            shown = p;
            console.error(`benchmark: ${d}/${n} runs`);
          }
        },
      });
      const outDir = values.out ?? join('data', 'benchmarks', market.id);
      await mkdir(outDir, { recursive: true });
      const json = toReportJson(out);
      const md = renderBenchmark(out);
      await writeFile(join(outDir, `benchmark-${out.toBlock}.json`), json + '\n');
      await writeFile(join(outDir, `benchmark-${out.toBlock}.md`), md);
      console.log(values.json ? json : md);
      console.error(`Saved benchmark-${out.toBlock}.json and .md in ${outDir}`);
      return 0;
    } finally {
      db.close();
    }
  }

  if (command === 'metrics') {
    const sizes = values.sizes?.split(',').map((s) => s.trim());
    const db = openDb(dbPath);
    try {
      const metrics = computeMetrics(db, { ...(to === undefined ? {} : { toBlock: to }), ...(sizes ? { sizes } : {}) });
      console.log(values.json ? toReportJson(metrics) : renderMetrics(metrics));
      return metrics.status === 'FAILED' ? 2 : 0;
    } finally {
      db.close();
    }
  }

  if (command === 'report') {
    const at = values.at === undefined ? new Date() : new Date(values.at);
    if (Number.isNaN(at.getTime())) throw new MavrenError('USAGE', `--at must be an ISO 8601 time, got "${values.at}"`);
    const thresholds = await loadThresholds(values.thresholds);
    const db = openDb(dbPath);
    try {
      const report = buildDailyReport(db, { at, thresholds, ...(to === undefined ? {} : { toBlock: to }) });
      const outDir = values.out ?? join('data', 'reports', market.id);
      const { json, text } = await saveReport(report, outDir);
      process.stdout.write(values.json ? json : text);
      console.error(`Saved ${join(outDir, `${report.date}.json`)} and .md`);
      return report.status === 'FAILED' ? 2 : 0;
    } finally {
      db.close();
    }
  }

  if (command === 'backup') {
    const statePath = values.state ?? join('data', `notify-state-${market.id}.json`);
    const out = values.out ?? join('data', 'backup');
    const m = makeBackup(dbPath, out, { statePath, now: new Date(), force: values.force });
    console.log(m === null ? 'No backup due (the last one is less than 7 days old).' : `Backup saved in ${out}: block ${m.syncedBlock}, history digest ${m.historyDigest.slice(0, 16)}…, ${Object.keys(m.files).length} file(s).`);
    return 0;
  }

  if (command === 'restore') {
    if (values.backup === undefined) throw new MavrenError('USAGE', 'restore needs --backup <dir>');
    const statePath = values.state ?? join('data', `notify-state-${market.id}.json`);
    const m = restoreBackup(values.backup, dbPath, { statePath, market: market.id });
    console.log(`Restored the backup of ${m.createdAt} (block ${m.syncedBlock}) into ${dbPath}; every check passed. The next sync fills in the blocks after it.`);
    return 0;
  }

  if (command === 'weekly') {
    const at = values.at === undefined ? new Date() : new Date(values.at);
    if (Number.isNaN(at.getTime())) throw new MavrenError('USAGE', `--at must be an ISO 8601 time, got "${values.at}"`);
    const config = await loadWeeklyConfig(values['weekly-config']);
    const db = openDb(dbPath);
    try {
      const review = buildWeeklyReview(db, { at, config });
      const { json, text, base } = await saveWeekly(review, values.out ?? join('data', 'weekly', market.id));
      process.stdout.write(values.json ? json : text);
      console.error(`Saved ${base}.json and .md`);
      return 0;
    } finally {
      db.close();
    }
  }

  if (command === 'notify') {
    const at = values.at === undefined ? new Date() : new Date(values.at);
    if (Number.isNaN(at.getTime())) throw new MavrenError('USAGE', `--at must be an ISO 8601 time, got "${values.at}"`);
    const [thresholds, config] = await Promise.all([loadThresholds(values.thresholds), loadNotifyConfig(values['notify-config'])]);
    const statePath = values.state ?? join('data', `notify-state-${market.id}.json`);
    const state = await loadNotifyState(statePath);
    const db = openDb(dbPath);
    let report;
    try {
      report = buildDailyReport(db, { at, thresholds });
    } finally {
      db.close();
    }
    const messages = planMessages(report, state, config, at);
    // D-028: the weekly review, on its day. A review that cannot be built is reported and skipped; the daily work goes on.
    let weekly: WeeklyReview | undefined;
    const weeklyConfig = await loadWeeklyConfig(values['weekly-config']).catch((error: unknown) => {
      console.error(`The weekly review is skipped: ${(error as Error).message}`);
      return undefined;
    });
    const weekDue = weeklyConfig ? weeklyDue(state, config, at, weeklyConfig.weekEndsOnUtcWeekday) : null;
    if (weekDue !== null && weeklyConfig) {
      const wdb = openDb(dbPath);
      try {
        weekly = buildWeeklyReview(wdb, { at, config: weeklyConfig });
        messages.push({ kind: 'weekly', keys: [`weekly:${weekDue}`], text: renderWeeklyBrief(weekly, config.timeZone), html: true });
      } catch (error) {
        console.error(`The weekly review for the week to ${weekDue} could not be built: ${(error as Error).message}`);
      } finally {
        wdb.close();
      }
    }
    if (values['dry-run']) {
      console.log(messages.length === 0 ? 'Nothing to send.' : messages.map((m) => `--- ${m.kind} (${m.keys.join(", ")})\n${m.text}`).join('\n'));
      return report.status === 'FAILED' ? 2 : 0;
    }
    const chatId = process.env.TELEGRAM_CHAT_ID ?? '';
    const telegram = createTelegram(process.env.TELEGRAM_BOT_TOKEN ?? '');
    const result = await deliver(messages, report, telegram, chatId, state, at);
    await saveNotifyState(statePath, result.state);
    // D-026: keep the full report behind each daily brief, for the run's 90-day archive.
    if (values.archive !== undefined && result.state.lastDailyDate === report.date && state.lastDailyDate !== report.date) {
      await saveReport(report, values.archive);
      console.log(`Archived the daily report for ${report.date} in ${values.archive}.`);
    }
    if (values.archive !== undefined && weekly && weekDue !== null && result.state.lastWeekly === weekDue) {
      const { base } = await saveWeekly(weekly, values.archive);
      console.log(`Archived the weekly review in ${base}.json and .md.`);
    }
    console.log(`Report status ${report.status}. Sent ${result.sent} of ${messages.length} message(s): ${messages.map((m) => m.kind).join(', ') || 'none due'}.`);
    // D-029: the reasons for a caution or failure, in the run log as well as in the message.
    for (const reason of report.reasons) console.log(`  reason: ${reason}`);
    if (result.error) throw result.error;
    // A FAILED report has already been explained in a system notice; the run itself succeeded.
    return 0;
  }

  if (command === 'fees') {
    const db = openDb(dbPath);
    try {
      const fees = computeFees(db, to === undefined ? {} : { toBlock: to });
      console.log(values.json ? toReportJson(fees) : renderFees(fees));
      return fees.status === 'FAILED' ? 2 : 0;
    } finally {
      db.close();
    }
  }

  if (command === 'stats') {
    const db = openDb(dbPath);
    try {
      const stats = computeStats(db, to === undefined ? {} : { toBlock: to });
      console.log(values.json ? toReportJson(stats) : renderStats(stats));
      return stats.status === 'VERIFIED' ? 0 : 2;
    } finally {
      db.close();
    }
  }

  const rpcUrl = process.env.MAVREN_RPC_URL || DEFAULT_RPC;
  const official = createReadOnlyChain(rpcUrl);

  if (command === 'verify') {
    console.error(`Reading ${market.name} on chain ${market.chainId} via ${describeRpcUrl(rpcUrl)} …`);
    const recorder = values.record ? recordingChain(official) : undefined;
    const passport = await buildPassport(recorder?.chain ?? official, market, block === undefined ? {} : { blockNumber: block });
    const outDir = values.out ?? 'data/passports';
    await mkdir(outDir, { recursive: true });
    const file = join(outDir, `passport-${market.id}-${passport.block.number}.json`);
    await writeFile(file, toReportJson(passport) + '\n', 'utf8');
    if (recorder && values.record) {
      recorder.fixture.description = `Chain responses for mavren verify, market ${market.id}, block ${passport.block.number}`;
      await saveFixture(values.record, recorder.fixture);
      console.error(`Fixture saved to ${values.record}`);
    }
    console.log(values.json ? toReportJson(passport) : renderPassport(passport));
    console.error(`\nPassport written to ${file}`);
    return passport.status === 'VERIFIED' ? 0 : 2;
  }

  // sync
  const historyUrl = process.env.MAVREN_HISTORY_RPC_URL || DEFAULT_HISTORY_RPC;
  const history = createReadOnlyChain(historyUrl, { minIntervalMs: 100 });
  const historyChainId = await history.getChainId();
  if (historyChainId !== market.chainId) {
    throw new MavrenError('CHAIN_MISMATCH', `history RPC is on chain ${historyChainId}, market ${market.id} is on ${market.chainId}`);
  }

  if (command === 'census') {
    const db = openDb(dbPath);
    try {
      const plan = loadPlan(db);
      console.error(`Second-pool census via ${describeRpcUrl(historyUrl)} …`);
      const weeklyConfig = await loadWeeklyConfig(values['weekly-config']);
      const r = await updateCensus(db, history, plan, { fromBlock: BigInt(weeklyConfig.census.fromBlock), ...(chunk === undefined ? {} : { chunkSize: chunk }), log: (m) => console.error(`  ${m}`) });
      console.log(values.json ? toReportJson(r) : `Census to block ${r.toBlock}: ${r.newLaunchPools} new launch pool(s), ${r.newSecondPools} new second pool(s), ${r.newSwaps} new swap(s); ${r.tracked} pools tracked.`);
      return 0;
    } finally {
      db.close();
    }
  }

  // Only finalized blocks are indexed, so stored history is never reorganised away. The official RPC decides what is finalized.
  const finalized = await official.getBlock({ blockTag: 'finalized' });
  if (to !== undefined && to > finalized.number) {
    throw new MavrenError('USAGE', `block ${to} is not finalized yet (latest finalized: ${finalized.number})`);
  }
  const target = to === undefined ? finalized : await official.getBlock({ blockNumber: to });

  console.error(`Verifying ${market.name} at block ${target.number} via ${describeRpcUrl(rpcUrl)} …`);
  const passport = await buildPassport(official, market, { blockNumber: target.number });
  const feeEscrow = (await official.readContract({
    address: market.contracts.clankerHook,
    abi: clankerV5HookAbi,
    functionName: 'feeEscrow',
    blockNumber: target.number,
  })) as Address;
  const usdFeed = market.usdFeed ? await resolveUsdFeed(official, market.usdFeed, target.number) : undefined;
  const plan = planFromPassport(
    passport,
    { poolManager: market.contracts.uniswapPoolManager, stateView: market.contracts.uniswapStateView, hook: market.contracts.clankerHook, feeEscrow },
    usdFeed,
  );

  console.error(`Downloading history via ${describeRpcUrl(historyUrl)} into ${dbPath} …`);
  const db = openDb(dbPath);
  try {
    const result = await sync({
      db,
      history,
      official,
      plan,
      target: { number: target.number, hash: target.hash },
      totalSupply: passport.token.totalSupply,
      ...(chunk === undefined ? {} : { chunkSize: chunk }),
      log: (m) => console.error(`  ${m}`),
    });
    console.error(`Synced to block ${result.syncedTo}: ${result.newLogs} new log(s) across ${result.streams} stream(s).`);
    if (!result.interrupted && process.env.MAVREN_CROSSCHECK !== 'off') {
      // Third-party figures for comparison only (D-018); never used in a metric, never fatal.
      const snapshot = await fetchGeckoTerminalPool(market.chainId, plan.poolId);
      setMeta(db, 'crosscheck_geckoterminal', JSON.stringify(snapshot));
      console.error(`  cross-check: GeckoTerminal ${snapshot.ok ? 'snapshot saved' : `unavailable (${snapshot.error})`}`);
      // GeckoTerminal's own candles at the synced block's time, so the comparison is for the same moment (D-023).
      const ts = (db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(Number(result.syncedTo)) as { timestamp: number } | undefined)?.timestamp;
      if (ts !== undefined) {
        await new Promise((r) => setTimeout(r, 2_000));
        const history = await fetchGeckoTerminalHistory(market.chainId, plan.poolId, ts);
        setMeta(db, 'crosscheck_geckoterminal_history', JSON.stringify(history));
        console.error(`  cross-check: GeckoTerminal history ${history.ok ? 'saved' : `unavailable (${history.error})`}`);
      }
    }
    const stats = computeStats(db);
    console.log(values.json ? toReportJson(stats) : renderStats(stats));
    return stats.status === 'VERIFIED' ? 0 : 2;
  } finally {
    db.close();
  }
}

/** Saves a report as <date>.json and <date>.md (the fixed-width text in a code block, so it keeps its layout). */
async function saveReport(report: ReturnType<typeof buildDailyReport>, outDir: string): Promise<{ json: string; text: string }> {
  const json = toReportJson(report) + '\n';
  const text = renderDailyReport(report);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, `${report.date}.json`), json);
  await writeFile(join(outDir, `${report.date}.md`), `# Mavren daily report: ${report.market.id}, ${report.date}\n\n\`\`\`text\n${text}\`\`\`\n`);
  return { json, text };
}

function blockArg(name: string, value: string | undefined): bigint | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) throw new MavrenError('USAGE', `${name} must be a positive integer`);
  return BigInt(value);
}

const isEntry = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('/dist/cli/index.js');
if (isEntry) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      if (err instanceof MavrenError) {
        console.error(`Error [${err.code}]: ${err.message}`);
      } else {
        console.error('Unexpected error (this is a bug):', err);
      }
      process.exit(1);
    },
  );
}

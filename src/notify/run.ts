import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { renderDailyReport, type DailyReport, type Notable } from '../report/daily.js';
import { MavrenError } from '../util/errors.js';
import type { TelegramClient } from './telegram.js';

/**
 * What to send to Telegram on each run (M6, D-020). Pure planning plus a small state file, so that:
 * - the daily report goes once per UTC day, at or after the configured hour (GitHub's schedule can be late);
 * - each notable item and each status problem is sent once, and again only after a repeat interval;
 * - a return to VERIFIED after a problem is announced once.
 * The state file is a convenience: if it is lost, at worst a message is sent twice.
 */

const configSchema = z.object({
  version: z.literal('notify/1'),
  description: z.string().optional(),
  dailyReportHourUtc: z.number().int().min(0).max(23),
  alertRepeatHours: z.number().positive(),
  statusRepeatHours: z.number().positive(),
});
export type NotifyConfig = z.infer<typeof configSchema>;

const stateSchema = z.object({
  version: z.literal('notify-state/1'),
  lastDailyDate: z.string().nullable(),
  lastStatus: z.enum(['VERIFIED', 'DEGRADED', 'FAILED']).nullable(),
  /** Message key → ISO time it was last sent. */
  sent: z.record(z.string(), z.string()),
});
export type NotifyState = z.infer<typeof stateSchema>;
export const EMPTY_STATE: NotifyState = { version: 'notify-state/1', lastDailyDate: null, lastStatus: null, sent: {} };

export interface Outgoing {
  kind: 'daily' | 'alert' | 'status' | 'recovered';
  key: string;
  text: string;
  pre: boolean;
}

export async function loadNotifyConfig(path: string): Promise<NotifyConfig> {
  try {
    return configSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (cause) {
    throw new MavrenError('CONFIG_INVALID', `${path} is missing or not a valid notify/1 file`, { cause });
  }
}

/** A missing state file is a fresh start; a corrupt one is an error (it would otherwise resend everything silently). */
export async function loadNotifyState(path: string): Promise<NotifyState> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    return structuredClone(EMPTY_STATE);
  }
  try {
    return stateSchema.parse(JSON.parse(raw));
  } catch (cause) {
    throw new MavrenError('STORE_ERROR', `${path} is not a valid notify state file; delete it to start fresh`, { cause });
  }
}

export async function saveNotifyState(path: string, state: NotifyState): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(state, null, 2) + '\n');
}

export function notableKey(n: Notable): string {
  switch (n.id) {
    case 'price-move':
      return `price-move:${n.facts.changePercent?.startsWith('-') ? 'down' : 'up'}`;
    case 'depth-drop':
      return `depth-drop:${n.facts.side}`;
    case 'holder-change':
      return `holder-change:${n.facts.address}:${n.facts.changePercentOfSupply?.startsWith('-') ? 'out' : 'in'}`;
    case 'claim':
      return `claim:${n.facts.txHash}`;
  }
}

const hoursSince = (iso: string | undefined, at: Date) => (iso === undefined ? Infinity : (at.getTime() - Date.parse(iso)) / 3_600_000);

export function planMessages(report: DailyReport, state: NotifyState, config: NotifyConfig, at: Date): Outgoing[] {
  const out: Outgoing[] = [];
  const name = report.market.id;
  const footer = `block ${report.block.number} · ${report.block.timestamp}`;
  const dailyDue = at.getUTCHours() >= config.dailyReportHourUtc && state.lastDailyDate !== report.date;

  if (dailyDue) {
    // The daily report already contains the status and every notable item.
    out.push({ kind: 'daily', key: `daily:${report.date}`, text: renderDailyReport(report), pre: true });
    return out;
  }
  if (report.status !== 'VERIFIED') {
    const key = `status:${report.status}`;
    if (state.lastStatus !== report.status || hoursSince(state.sent[key], at) >= config.statusRepeatHours) {
      out.push({ kind: 'status', key, text: [`Mavren · ${name}: status ${report.status}`, ...report.reasons.map((r) => `- ${r}`), footer].join('\n'), pre: false });
    }
  } else if (state.lastStatus !== null && state.lastStatus !== 'VERIFIED') {
    out.push({ kind: 'recovered', key: 'status:VERIFIED', text: `Mavren · ${name}: back to VERIFIED (all ${report.checks.length} checks pass, data fresh)\n${footer}`, pre: false });
  }
  for (const n of report.notable) {
    const key = notableKey(n);
    if (hoursSince(state.sent[key], at) >= config.alertRepeatHours) out.push({ kind: 'alert', key, text: `Mavren alert · ${name}\n${n.text}\n${footer}`, pre: false });
  }
  return out;
}

/**
 * Send in order, recording each success in the state. On a failure the returned state keeps what was sent
 * and `error` is set; the rest is retried on the next run.
 */
export async function deliver(messages: Outgoing[], report: DailyReport, client: TelegramClient, chatId: string, state: NotifyState, at: Date): Promise<{ state: NotifyState; sent: number; error?: unknown }> {
  const next: NotifyState = structuredClone(state);
  const now = at.toISOString();
  let sent = 0;
  for (const m of messages) {
    try {
      await client.sendMessage(chatId, m.text, { pre: m.pre });
    } catch (error) {
      return { state: next, sent, error };
    }
    sent++;
    next.sent[m.key] = now;
    if (m.kind === 'daily') {
      next.lastDailyDate = report.date;
      for (const n of report.notable) next.sent[notableKey(n)] = now; // already shown in the daily report
      if (report.status !== 'VERIFIED') next.sent[`status:${report.status}`] = now;
    }
  }
  next.lastStatus = report.status;
  // forget keys older than 7 days
  for (const [k, v] of Object.entries(next.sent)) if (hoursSince(v, at) > 24 * 7) delete next.sent[k];
  return { state: next, sent };
}

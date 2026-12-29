import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { DailyReport, Notable } from '../report/daily.js';
import { renderAlert, renderBrief, renderRecovered, renderStatusNotice } from './messages.js';
import { MavrenError } from '../util/errors.js';
import { weekEndAt } from '../report/weekly.js';
import type { TelegramClient } from './telegram.js';

/**
 * What to send to Telegram on each run (M6, D-020). Pure planning plus a small state file, so that:
 * - the daily report goes once per UTC day, at or after the configured hour (GitHub's schedule can be late);
 * - each notable item and each status problem is sent once, and again only after a repeat interval;
 * - a return to VERIFIED after a problem is announced once.
 * The state file is a convenience: if it is lost, at worst a message is sent twice.
 */

const configSchema = z.object({
  version: z.literal('notify/3'),
  description: z.string().optional(),
  dailyReportHourUtc: z.number().int().min(0).max(23),
  alertRepeatHours: z.number().positive(),
  statusRepeatHours: z.number().positive(),
  /** D-026: a holder change is sent as an hourly alert only from this share of supply (%); the report and the daily brief keep the report threshold. */
  alertHolderChangePercentOfSupply: z.number().nonnegative(),
  /** D-028: the weekly review goes on the day the week ends (config/weekly.json), from this hour (UTC). */
  weeklyReviewHourUtc: z.number().int().min(0).max(23),
  /** A missed weekly review is still sent this many hours after its time; after that it waits for the next week. */
  weeklyCatchUpHours: z.number().int().min(1).max(144),
  timeZone: z.object({ offsetMinutes: z.number().int().min(-720).max(840), label: z.string().min(1) }),
});
export type NotifyConfig = z.infer<typeof configSchema>;

const stateSchema = z.object({
  version: z.literal('notify-state/1'),
  lastDailyDate: z.string().nullable(),
  lastStatus: z.enum(['VERIFIED', 'DEGRADED', 'FAILED']).nullable(),
  /** D-028: the last day of the last week whose review was sent (YYYY-MM-DD). Optional: older state files have none. */
  lastWeekly: z.string().nullable().optional(),
  /** Message key → ISO time it was last sent. */
  sent: z.record(z.string(), z.string()),
});
export type NotifyState = z.infer<typeof stateSchema>;
export const EMPTY_STATE: NotifyState = { version: 'notify-state/1', lastDailyDate: null, lastStatus: null, sent: {} };

export interface Outgoing {
  kind: 'daily' | 'weekly' | 'alert' | 'status' | 'recovered';
  /** What this message covers, remembered once it is sent. */
  keys: string[];
  text: string;
  html: boolean;
}

export async function loadNotifyConfig(path: string): Promise<NotifyConfig> {
  try {
    return configSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (cause) {
    throw new MavrenError('CONFIG_INVALID', `${path} is missing or not a valid notify/3 file`, { cause });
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

/** Whether a notable item is big enough for an hourly alert (D-026). Every item still appears in the report and the daily brief. */
export function alertWorthy(n: Notable, config: NotifyConfig): boolean {
  if (n.id !== 'holder-change') return true;
  const c = n.facts.changePercentOfSupply ?? '0';
  return Math.abs(Number(c)) >= config.alertHolderChangePercentOfSupply;
}

/**
 * D-028: which week's review is due now, as its last day (YYYY-MM-DD), or null. Due from `weeklyReviewHourUtc` on the
 * day the week ends, for `weeklyCatchUpHours`, once per week.
 */
export function weeklyDue(state: NotifyState, config: NotifyConfig, at: Date, weekEndsOnUtcWeekday: number): string | null {
  const t = Math.floor(at.getTime() / 1000);
  const end = weekEndAt(t, weekEndsOnUtcWeekday);
  const from = end + config.weeklyReviewHourUtc * 3600;
  if (t < from || t >= from + config.weeklyCatchUpHours * 3600) return null;
  const lastDay = new Date((end - 86_400) * 1000).toISOString().slice(0, 10);
  return state.lastWeekly === lastDay ? null : lastDay;
}

export function planMessages(report: DailyReport, state: NotifyState, config: NotifyConfig, at: Date): Outgoing[] {
  const out: Outgoing[] = [];
  const tz = config.timeZone;
  const dailyDue = at.getUTCHours() >= config.dailyReportHourUtc && state.lastDailyDate !== report.date;

  if (dailyDue) {
    // The brief already covers the status and every notable item.
    out.push({ kind: 'daily', keys: [`daily:${report.date}`], text: renderBrief(report, tz), html: true });
    return out;
  }
  if (report.status !== 'VERIFIED') {
    const key = `status:${report.status}`;
    if (state.lastStatus !== report.status || hoursSince(state.sent[key], at) >= config.statusRepeatHours) {
      out.push({ kind: 'status', keys: [key], text: renderStatusNotice(report, tz), html: true });
    }
  } else if (state.lastStatus !== null && state.lastStatus !== 'VERIFIED') {
    out.push({ kind: 'recovered', keys: ['status:VERIFIED'], text: renderRecovered(report, tz), html: true });
  }
  // All notable items that are due go in one grouped alert.
  const due = report.notable.filter((n) => alertWorthy(n, config) && hoursSince(state.sent[notableKey(n)], at) >= config.alertRepeatHours);
  if (due.length > 0) out.push({ kind: 'alert', keys: due.map(notableKey), text: renderAlert(report, due, tz), html: true });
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
      await client.sendMessage(chatId, m.text, { html: m.html });
    } catch (error) {
      return { state: next, sent, error };
    }
    sent++;
    for (const k of m.keys) next.sent[k] = now;
    if (m.kind === 'status' || m.kind === 'recovered') next.lastStatus = report.status;
    if (m.kind === 'weekly') next.lastWeekly = m.keys[0]!.slice('weekly:'.length);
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

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deliver, EMPTY_STATE, loadNotifyConfig, loadNotifyState, notableKey, planMessages, saveNotifyState, type NotifyState } from '../../src/notify/run.js';
import { createTelegram, MAX_MESSAGE, type RetryOptions, type TelegramFetch } from '../../src/notify/telegram.js';
import { buildDailyReport, loadThresholds, type DailyReport } from '../../src/report/daily.js';
import { openDb } from '../../src/store/db.js';
import { fixture, syncFixture } from './helpers/keldFixture.js';

const TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghij';
const waits: number[] = [];
/** Retries without real waiting; the asked-for waits are recorded. */
const NO_WAIT: RetryOptions = { retries: 2, delayMs: 3_000, pause: async (ms) => void waits.push(ms) };
const CONFIG = await loadNotifyConfig('config/notify.json');
const THRESHOLDS = await loadThresholds('config/report-thresholds.json');

function fakeFetch(reply: (method: string, body: Record<string, unknown>) => { status?: number; json: unknown } | Error) {
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
  const fn: TelegramFetch = async (url, init) => {
    const method = url.split('/').at(-1)!;
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ url, method, body });
    const r = reply(method, body);
    if (r instanceof Error) throw r;
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.json };
  };
  return { fn, calls };
}

let base: DailyReport | null = null;
async function report(): Promise<DailyReport> {
  if (!base) {
    const db = openDb(':memory:');
    await syncFixture(db);
    base = buildDailyReport(db, { at: new Date((Number(fixture.blocks[fixture.target.number]!.timestamp) + 60) * 1000), thresholds: THRESHOLDS });
  }
  return structuredClone(base);
}
const at = (iso: string) => new Date(iso);
const notable = (r: DailyReport) => {
  r.notable = [
    { id: 'price-move', text: 'Price rose 25.0% in 24h', facts: { from: '1', to: '1.25', changePercent: '25.0000' } },
    { id: 'holder-change', text: '0xabc lost 20,000,000 tokens', facts: { address: '0xabc', from: '1', to: '0', changePercentOfSupply: '-2.0000' } },
  ];
  return r;
};

describe('Telegram client (send-only)', () => {
  it('sends to the chat, as preformatted HTML with escaping when asked', async () => {
    const f = fakeFetch(() => ({ json: { ok: true, result: {} } }));
    await createTelegram(TOKEN, f.fn).sendMessage('42', 'a < b & c > d', { pre: true });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(f.calls[0]!.body).toMatchObject({ chat_id: '42', text: '<pre>a &lt; b &amp; c &gt; d</pre>', parse_mode: 'HTML' });
  });

  it('never puts the bot key in an error', async () => {
    const leaky = fakeFetch(() => new Error(`connect failed for https://api.telegram.org/bot${TOKEN}/sendMessage`));
    const e1 = await createTelegram(TOKEN, leaky.fn, 15_000, NO_WAIT).sendMessage('42', 'x').catch((e: Error) => e);
    expect(String((e1 as Error).message)).not.toContain(TOKEN);
    const denied = fakeFetch(() => ({ status: 401, json: { ok: false, description: `Unauthorized ${TOKEN}` } }));
    const e2 = await createTelegram(TOKEN, denied.fn).sendMessage('42', 'x').catch((e: Error) => e);
    expect((e2 as Error).message).toBe('Telegram sendMessage: HTTP 401, Unauthorized <bot key>');
  });

  it('D-024: retries a network error, a 5xx and a 429 (as long as Telegram asks), but not a refusal', async () => {
    waits.length = 0;
    let n = 0;
    const blip = fakeFetch(() => (++n === 1 ? new TypeError('fetch failed') : { json: { ok: true } }));
    await createTelegram(TOKEN, blip.fn, 15_000, NO_WAIT).sendMessage('42', 'x');
    expect(blip.calls).toHaveLength(2);
    expect(waits).toEqual([3000]);

    waits.length = 0;
    n = 0;
    const busy = fakeFetch(() => (++n === 1 ? { status: 429, json: { ok: false, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } } } : n === 2 ? { status: 502, json: { ok: false } } : { json: { ok: true } }));
    await createTelegram(TOKEN, busy.fn, 15_000, NO_WAIT).sendMessage('42', 'x');
    expect(busy.calls).toHaveLength(3);
    expect(waits).toEqual([7000, 3000]);

    waits.length = 0;
    const long = fakeFetch(() => ({ status: 429, json: { ok: false, description: 'Too Many Requests: retry after 120', parameters: { retry_after: 120 } } }));
    await expect(createTelegram(TOKEN, long.fn, 15_000, NO_WAIT).sendMessage('42', 'x')).rejects.toThrow('HTTP 429');
    expect(long.calls).toHaveLength(1); // too long to wait within a run: left for the next run
    expect(waits).toEqual([]);

    const refused = fakeFetch(() => ({ status: 400, json: { ok: false, description: 'Bad Request: chat not found' } }));
    await expect(createTelegram(TOKEN, refused.fn, 15_000, NO_WAIT).sendMessage('42', 'x')).rejects.toThrow('HTTP 400, Bad Request: chat not found');
    expect(refused.calls).toHaveLength(1);

    const down = fakeFetch(() => new TypeError('fetch failed'));
    await expect(createTelegram(TOKEN, down.fn, 15_000, NO_WAIT).sendMessage('42', 'x')).rejects.toThrow('Telegram sendMessage: request failed (TypeError)');
    expect(down.calls).toHaveLength(3);
  });

  it('rejects a malformed key or chat ID before calling Telegram', async () => {
    expect(() => createTelegram('')).toThrow(/TELEGRAM_BOT_TOKEN/);
    expect(() => createTelegram('not-a-token')).toThrow(/TELEGRAM_BOT_TOKEN/);
    const f = fakeFetch(() => ({ json: { ok: true } }));
    await expect(createTelegram(TOKEN, f.fn).sendMessage('', 'x')).rejects.toThrow(/TELEGRAM_CHAT_ID/);
    expect(f.calls).toHaveLength(0);
  });

  it('keeps a long message within Telegram\'s limit', async () => {
    const f = fakeFetch(() => ({ json: { ok: true } }));
    await createTelegram(TOKEN, f.fn).sendMessage('42', 'x'.repeat(10_000), { pre: true });
    const text = f.calls[0]!.body.text as string;
    expect(text.length).toBeLessThanOrEqual(MAX_MESSAGE);
    expect(text).toContain('(shortened)');
  });

  it('lists distinct private chats only (for the connect step)', async () => {
    const f = fakeFetch(() => ({
      json: {
        ok: true,
        result: [
          { update_id: 1, message: { chat: { id: 7, type: 'private', first_name: 'D' } } },
          { update_id: 2, message: { chat: { id: 7, type: 'private', first_name: 'D' } } },
          { update_id: 3, message: { chat: { id: -100, type: 'group' } } },
          { update_id: 4 },
        ],
      },
    }));
    expect(await createTelegram(TOKEN, f.fn).privateChats()).toEqual([{ id: '7', firstName: 'D' }]);
  });
});

describe('what to send, and when (D-020)', () => {
  it('sends the daily report once per UTC day, from 08:00, and later if the schedule is late', async () => {
    const r = await report();
    r.date = '2026-12-22';
    expect(planMessages(r, EMPTY_STATE, CONFIG, at('2026-12-22T07:59:00Z')).filter((m) => m.kind === 'daily')).toHaveLength(0);
    const due = planMessages(r, EMPTY_STATE, CONFIG, at('2026-12-22T08:07:00Z'));
    expect(due.map((m) => m.kind)).toEqual(['daily']);
    expect(due[0]!.html).toBe(true);
    expect(due[0]!.text).toContain('<b>KELD · Daily brief</b>');
    expect(planMessages(r, EMPTY_STATE, CONFIG, at('2026-12-22T11:07:00Z')).map((m) => m.kind)).toEqual(['daily']);
    const sentToday: NotifyState = { ...EMPTY_STATE, lastDailyDate: '2026-12-22', lastStatus: 'VERIFIED' };
    expect(planMessages(r, sentToday, CONFIG, at('2026-12-22T12:07:00Z'))).toEqual([]);
  });

  it('sends each notable item once, and again only after the repeat interval', async () => {
    const r = notable(await report());
    const state: NotifyState = { ...EMPTY_STATE, lastDailyDate: r.date, lastStatus: 'VERIFIED' };
    const first = planMessages(r, state, CONFIG, at(`${r.date}T09:07:00Z`));
    // one grouped alert covering both items
    expect(first.map((m) => m.kind)).toEqual(['alert']);
    expect(first[0]!.keys).toEqual(['price-move:up', 'holder-change:0xabc:out']);
    expect(first[0]!.text).toContain('<b>Price up 25% in 24 hours</b>');
    expect(first[0]!.text).toContain('<b>A large holder sold 2.0% of all tokens.</b>');
    const f = fakeFetch(() => ({ json: { ok: true } }));
    const { state: after } = await deliver(first, r, createTelegram(TOKEN, f.fn), '42', state, at(`${r.date}T09:07:00Z`));
    expect(planMessages(r, after, CONFIG, at(`${r.date}T10:07:00Z`))).toEqual([]);
    expect(planMessages(r, after, CONFIG, at(new Date(Date.parse(`${r.date}T09:07:00Z`) + 24 * 3_600_000).toISOString())).map((m) => m.kind)).toEqual(['alert']);
  });

  it('notable items shown in the daily report are not sent again as alerts', async () => {
    const r = notable(await report());
    const f = fakeFetch(() => ({ json: { ok: true } }));
    const daily = planMessages(r, EMPTY_STATE, CONFIG, at(`${r.date}T08:07:00Z`));
    const { state } = await deliver(daily, r, createTelegram(TOKEN, f.fn), '42', EMPTY_STATE, at(`${r.date}T08:07:00Z`));
    expect(state.lastDailyDate).toBe(r.date);
    expect(Object.keys(state.sent).sort()).toEqual([`daily:${r.date}`, 'holder-change:0xabc:out', 'price-move:up']);
    expect(planMessages(r, state, CONFIG, at(`${r.date}T09:07:00Z`))).toEqual([]);
  });

  it('a status problem is sent at once and repeated every 6 hours; recovery is announced once', async () => {
    const r = await report();
    r.status = 'DEGRADED';
    r.reasons = ['data is 4000 s old (limit 3600 s); run mavren sync'];
    const state: NotifyState = { ...EMPTY_STATE, lastDailyDate: r.date, lastStatus: 'VERIFIED' };
    const f = fakeFetch(() => ({ json: { ok: true } }));
    const tg = createTelegram(TOKEN, f.fn);
    const m1 = planMessages(r, state, CONFIG, at(`${r.date}T09:07:00Z`));
    expect(m1.map((m) => m.kind)).toEqual(['status']);
    expect(m1[0]!.text).toContain('System notice</b> (not market news)');
    expect(m1[0]!.text).toContain('with a caution: the latest data is 67 minutes old.');
    const s1 = (await deliver(m1, r, tg, '42', state, at(`${r.date}T09:07:00Z`))).state;
    expect(planMessages(r, s1, CONFIG, at(`${r.date}T14:07:00Z`))).toEqual([]);
    expect(planMessages(r, s1, CONFIG, at(`${r.date}T15:07:00Z`)).map((m) => m.kind)).toEqual(['status']);
    const ok = await report();
    const m2 = planMessages(ok, s1, CONFIG, at(`${r.date}T16:07:00Z`));
    expect(m2.map((m) => m.kind)).toEqual(['recovered']);
    const s2 = (await deliver(m2, ok, tg, '42', s1, at(`${r.date}T16:07:00Z`))).state;
    expect(planMessages(ok, s2, CONFIG, at(`${r.date}T17:07:00Z`))).toEqual([]);
  });

  it('on a send failure, keeps what was sent and retries the rest next run', async () => {
    const r = notable(await report());
    r.status = 'DEGRADED';
    r.reasons = ['data is 4000 s old (limit 3600 s); run mavren sync'];
    const state: NotifyState = { ...EMPTY_STATE, lastDailyDate: r.date, lastStatus: 'VERIFIED' };
    let n = 0;
    // the second message keeps failing, through every retry
    const f = fakeFetch(() => (++n >= 2 ? { status: 429, json: { ok: false, description: 'Too Many Requests' } } : { json: { ok: true } }));
    const msgs = planMessages(r, state, CONFIG, at(`${r.date}T09:07:00Z`));
    const res = await deliver(msgs, r, createTelegram(TOKEN, f.fn, 15_000, NO_WAIT), '42', state, at(`${r.date}T09:07:00Z`));
    expect(f.calls).toHaveLength(4); // 1 + (1 + 2 retries)
    expect(res.sent).toBe(1);
    expect(String((res.error as Error).message)).toBe('Telegram sendMessage: HTTP 429, Too Many Requests');
    // the status notice went out; the alert is retried
    expect(planMessages(r, res.state, CONFIG, at(`${r.date}T10:07:00Z`)).map((m) => m.kind)).toEqual(['alert']);
  });

  it('notable keys are stable per kind, direction and address', () => {
    expect(notableKey({ id: 'claim', text: '', facts: { txHash: '0x1' } })).toBe('claim:0x1');
    expect(notableKey({ id: 'depth-drop', text: '', facts: { side: 'down' } })).toBe('depth-drop:down');
    expect(notableKey({ id: 'price-move', text: '', facts: { changePercent: '-30.0' } })).toBe('price-move:down');
  });
});

describe('notify state file', () => {
  it('starts fresh when missing, round-trips, and refuses a corrupt file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-'));
    const p = join(dir, 'state.json');
    expect(await loadNotifyState(p)).toEqual(EMPTY_STATE);
    const s: NotifyState = { version: 'notify-state/1', lastDailyDate: '2026-12-22', lastStatus: 'VERIFIED', sent: { 'daily:2026-12-22': '2026-12-22T08:07:00.000Z' } };
    await saveNotifyState(p, s);
    expect(await loadNotifyState(p)).toEqual(s);
    writeFileSync(p, '{ not json');
    await expect(loadNotifyState(p)).rejects.toThrow(/not a valid notify state file/);
  });
});

describe('alert level for holder changes (D-026)', () => {
  const holder = (pct: string) => ({ id: 'holder-change' as const, text: 'x', facts: { address: '0x1111111111111111111111111111111111111111', from: '0', to: '1', changePercentOfSupply: pct } });

  it('the shipped settings send holder changes as alerts only from 2% of supply', () => {
    expect(CONFIG.version).toBe('notify/3');
    expect(CONFIG.alertHolderChangePercentOfSupply).toBe(2);
  });

  it('a 1.5% change is in the daily brief but sends no hourly alert; 2.5% and -2.5% do', async () => {
    const r = await report();
    r.status = 'VERIFIED';
    r.reasons = [];
    r.notable = [holder('1.5000')];
    const state: NotifyState = { ...EMPTY_STATE, lastDailyDate: r.date, lastStatus: 'VERIFIED' };
    expect(planMessages(r, state, CONFIG, at('2026-12-22T11:07:00Z'))).toEqual([]);
    const brief = planMessages(r, { ...state, lastDailyDate: null }, CONFIG, at('2026-12-22T08:07:00Z'));
    expect(brief.map((m) => m.kind)).toEqual(['daily']);
    expect(brief[0]!.text).toContain('0x1111');
    for (const pct of ['2.5000', '-2.5000']) {
      r.notable = [holder(pct)];
      expect(planMessages(r, state, CONFIG, at('2026-12-22T11:07:00Z')).map((m) => m.kind)).toEqual(['alert']);
    }
  });

  it('refuses the older notify/1 and notify/2 settings files (D-028 added the weekly review)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-'));
    const p = join(dir, 'n.json');
    writeFileSync(p, JSON.stringify({ ...CONFIG, version: 'notify/1' }));
    await expect(loadNotifyConfig(p)).rejects.toThrow(/notify\/3/);
    const { weeklyReviewHourUtc: _a, weeklyCatchUpHours: _b, ...old } = CONFIG;
    writeFileSync(p, JSON.stringify({ ...old, version: 'notify/2' }));
    await expect(loadNotifyConfig(p)).rejects.toThrow(/notify\/3/);
  });

  it('reads a state file written before the weekly review', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-'));
    const p = join(dir, 's.json');
    writeFileSync(p, JSON.stringify({ version: 'notify-state/1', lastDailyDate: '2026-12-29', lastStatus: 'VERIFIED', sent: {} }));
    expect((await loadNotifyState(p)).lastWeekly).toBeUndefined();
  });
});

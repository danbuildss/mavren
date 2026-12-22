import { z } from 'zod';
import { MavrenError } from '../util/errors.js';

/**
 * Telegram Bot API, send-only (D-020). Mavren never acts on messages sent to the bot.
 *
 * The bot key is part of every request URL, so it must never reach a log: errors carry only
 * the HTTP status and Telegram's own description, never the URL or the key.
 * Endpoints (core.telegram.org/bots/api): sendMessage, getUpdates (only for the one-time connect step).
 */

export const TELEGRAM_API = 'https://api.telegram.org';
/** Telegram's limit for one message's text. */
export const MAX_MESSAGE = 4096;

export type TelegramFetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const responseSchema = z.object({ ok: z.boolean(), description: z.string().optional(), result: z.unknown().optional(), parameters: z.object({ retry_after: z.number().optional() }).passthrough().optional() });

/** Retries for passing problems (D-024): a network error, HTTP 429 (waiting as Telegram asks, up to 30 s) or a 5xx. */
export interface RetryOptions {
  /** Extra attempts after the first. */
  retries: number;
  delayMs: number;
  pause: (ms: number) => Promise<void>;
}
export const DEFAULT_RETRY: RetryOptions = { retries: 2, delayMs: 3_000, pause: (ms) => new Promise((r) => setTimeout(r, ms)) };
const MAX_RETRY_AFTER_SECONDS = 30;

class Retryable extends Error {
  constructor(readonly error: MavrenError, readonly waitMs: number | null) {
    super(error.message);
  }
}

export interface TelegramClient {
  /** pre: wrap plain text in a monospace block; html: the text is already Telegram HTML. */
  sendMessage(chatId: string, text: string, options?: { pre?: boolean; html?: boolean }): Promise<void>;
  /** Private chats that have messaged the bot recently (Telegram keeps updates for 24 hours). */
  privateChats(): Promise<{ id: string; firstName: string | null }[]>;
}

/** Remove the bot key from any text, in case a lower layer puts the URL into an error. */
export function redact(text: string, token: string): string {
  return token ? text.split(token).join('<bot key>') : text;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function createTelegram(token: string, fetchFn: TelegramFetch = fetch as unknown as TelegramFetch, timeoutMs = 15_000, retry: RetryOptions = DEFAULT_RETRY): TelegramClient {
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new MavrenError('CONFIG_INVALID', 'TELEGRAM_BOT_TOKEN is missing or not in the form BotFather gives (digits:letters)');
  const once = async (method: string, body: Record<string, unknown>): Promise<unknown> => {
    let res: Awaited<ReturnType<TelegramFetch>>;
    try {
      res = await fetchFn(`${TELEGRAM_API}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (cause) {
      const why = cause instanceof Error ? cause.name : 'error';
      throw new Retryable(new MavrenError('NOTIFY_ERROR', `Telegram ${method}: request failed (${redact(why, token)})`), null);
    }
    let parsed: z.infer<typeof responseSchema>;
    try {
      parsed = responseSchema.parse(await res.json());
    } catch {
      const err = new MavrenError('NOTIFY_ERROR', `Telegram ${method}: HTTP ${res.status}, unexpected response`);
      if (res.status >= 500) throw new Retryable(err, null);
      throw err;
    }
    if (!res.ok || !parsed.ok) {
      const err = new MavrenError('NOTIFY_ERROR', `Telegram ${method}: HTTP ${res.status}${parsed.description ? `, ${redact(parsed.description, token)}` : ''}`);
      const after = parsed.parameters?.retry_after;
      if (res.status === 429) throw new Retryable(err, after !== undefined && after <= MAX_RETRY_AFTER_SECONDS ? after * 1000 : after === undefined ? null : -1);
      if (res.status >= 500) throw new Retryable(err, null);
      throw err;
    }
    return parsed.result;
  };
  /** Retries passing problems; a network error after Telegram received the message may rarely show it twice. */
  const call = async (method: string, body: Record<string, unknown>): Promise<unknown> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(method, body);
      } catch (e) {
        if (!(e instanceof Retryable)) throw e;
        if (attempt >= retry.retries || e.waitMs === -1) throw e.error;
        await retry.pause(e.waitMs ?? retry.delayMs);
      }
    }
  };
  return {
    async sendMessage(chatId, text, options = {}) {
      if (!/^-?\d+$/.test(chatId)) throw new MavrenError('CONFIG_INVALID', 'TELEGRAM_CHAT_ID is missing or not a number; run the "connect Telegram" step');
      const room = MAX_MESSAGE - (options.pre ? 11 : 0) - 20;
      const clipped = text.length > room ? `${text.slice(0, room)}\n… (shortened)` : text;
      const body = options.pre
        ? { chat_id: chatId, text: `<pre>${escapeHtml(clipped)}</pre>`, parse_mode: 'HTML' }
        : options.html
          ? { chat_id: chatId, text: text.length > room ? text.slice(0, room).replace(/<[^>]*$/, '') : text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }
          : { chat_id: chatId, text: clipped };
      await call('sendMessage', { ...body, disable_web_page_preview: true });
    },
    async privateChats() {
      const result = z
        .array(z.object({ message: z.object({ chat: z.object({ id: z.number(), type: z.string(), first_name: z.string().optional() }) }).optional() }).passthrough())
        .parse(await call('getUpdates', { allowed_updates: ['message'] }));
      const chats = new Map<string, string | null>();
      for (const u of result) if (u.message?.chat.type === 'private') chats.set(String(u.message.chat.id), u.message.chat.first_name ?? null);
      return [...chats.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([id, firstName]) => ({ id, firstName }));
    },
  };
}

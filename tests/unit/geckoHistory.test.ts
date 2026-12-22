import { describe, expect, it } from 'vitest';
import { fetchGeckoTerminalHistory, plainDecimal } from '../../src/crosscheck/geckoterminal.js';

const POOL = '0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97';
// Real candles from GeckoTerminal for KELD, 2026-12-22 (block 73782717 at 13:41:59 UTC = 1797946919)
const BLOCK_TS = 1797946919;

describe('GeckoTerminal history at the block time (D-023)', () => {
  it('takes the last minute candle closed before the block and the 24 full hours before its hour', async () => {
    const urls: string[] = [];
    const fake = async (url: string) => {
      urls.push(url);
      const list = url.includes('/minute')
        ? [[1797946800, 2.99e-8, 3.04e-8, 2.99e-8, 3.03607437028624e-8, 0.0539]]
        : [
            [1797940800, 2.09e-8, 2.16e-8, 2.09e-8, 2.16e-8, 0.20213484692801847],
            [1797937200, 2.2e-8, 2.36e-8, 2.0e-8, 2.09e-8, 1.731374924202235],
            [1797850800, 1e-8, 1e-8, 1e-8, 1e-8, 5], // older than 24 h: left out
          ];
      return { ok: true, status: 200, json: async () => ({ data: { attributes: { ohlcv_list: list } } }) };
    };
    const h = await fetchGeckoTerminalHistory(8453, POOL, BLOCK_TS, fake, () => new Date('2026-12-22T14:01:00Z'), async () => {});
    expect(urls[0]).toBe(`https://api.geckoterminal.com/api/v2/networks/base/pools/${POOL}/ohlcv/minute?aggregate=1&currency=token&before_timestamp=1797946859&limit=1`);
    expect(urls[1]).toBe(`https://api.geckoterminal.com/api/v2/networks/base/pools/${POOL}/ohlcv/hour?aggregate=1&currency=token&before_timestamp=1797940800&limit=24`);
    expect(h).toMatchObject({ ok: true, blockTimestamp: BLOCK_TS, minute: { start: 1797946800, closeQuote: '0.000000030360743703' } });
    expect(h.hours).toEqual({ from: 1797944400 - 86400, to: 1797944400, volumeQuote: '1.93350977113', candles: 2 });
  });

  it('a candle still open at the block is not used', async () => {
    const fake = async (url: string) => ({ ok: true, status: 200, json: async () => ({ data: { attributes: { ohlcv_list: url.includes('/minute') ? [[BLOCK_TS - 30, 1, 1, 1, 1, 1]] : [] } } }) });
    const h = await fetchGeckoTerminalHistory(8453, POOL, BLOCK_TS, fake, undefined, async () => {});
    expect(h.minute).toBeNull();
    expect(h.hours).toMatchObject({ volumeQuote: '0', candles: 0 });
  });

  it('errors are recorded, never thrown', async () => {
    const h = await fetchGeckoTerminalHistory(8453, POOL, BLOCK_TS, async () => ({ ok: false, status: 429, json: async () => ({}) }), undefined, async () => {});
    expect(h).toMatchObject({ ok: false, error: 'HTTP 429' });
    const shape = await fetchGeckoTerminalHistory(8453, POOL, BLOCK_TS, async () => ({ ok: true, status: 200, json: async () => ({ nope: 1 }) }), undefined, async () => {});
    expect(shape).toMatchObject({ ok: false, error: 'unexpected response shape' });
  });

  it('floats become plain decimals', () => {
    expect(plainDecimal(3.03607437028624e-8, 18)).toBe('0.000000030360743703');
    expect(plainDecimal(8.718146830201068, 12)).toBe('8.718146830201');
    expect(plainDecimal(0, 12)).toBe('0');
  });
});

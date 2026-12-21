import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadMarketConfig, parseMarketConfig } from '../../src/config/market.js';
import { MavrenError } from '../../src/util/errors.js';

const valid = JSON.parse(await readFile('config/markets/keld-base.json', 'utf8'));

describe('market config', () => {
  it('loads the shipped KELD config', async () => {
    const m = await loadMarketConfig('config/markets/keld-base.json');
    expect(m.token).toBe('0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC');
    expect(m.chainId).toBe(8453);
  });

  it('normalises lowercase addresses to checksum form', () => {
    const m = parseMarketConfig({ ...valid, token: valid.token.toLowerCase() });
    expect(m.token).toBe('0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC');
  });

  it.each([
    ['a bad address', { ...valid, token: '0x1234' }],
    ['an unknown protocol', { ...valid, protocol: 'uniswap-v3' }],
    ['an unknown field', { ...valid, privateKey: 'nope' }],
    ['a missing contract', { ...valid, contracts: { ...valid.contracts, clankerHook: undefined } }],
    ['a bad id', { ...valid, id: 'KELD Base' }],
  ])('rejects %s', (_label, input) => {
    expect(() => parseMarketConfig(input)).toThrow(MavrenError);
  });

  it('reports a missing file clearly', async () => {
    await expect(loadMarketConfig('config/markets/does-not-exist.json')).rejects.toMatchObject({ code: 'CONFIG_NOT_FOUND' });
  });
});

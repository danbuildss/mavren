import { describe, expect, it } from 'vitest';
import { createReadOnlyChain, describeRpcUrl, limitReadOnly, READ_METHODS, type ReadOnlyChain } from '../../src/chain/readOnlyChain.js';

describe('read-only chain access (D-002)', () => {
  it('exposes only read methods: nothing that can sign or send', () => {
    const chain = createReadOnlyChain('https://example.invalid');
    const methods = Object.keys(chain).sort();
    expect(methods).toEqual([...READ_METHODS].sort());
    for (const m of methods) expect(m).not.toMatch(/send|sign|write|deploy|request|transport/i);
    expect(Object.isFrozen(chain)).toBe(true);
  });

  it('spaces calls at least minIntervalMs apart', async () => {
    const times: number[] = [];
    const fake = Object.fromEntries(READ_METHODS.map((m) => [m, async () => times.push(Date.now())])) as unknown as ReadOnlyChain;
    const limited = limitReadOnly(fake, 40);
    await Promise.all([limited.getChainId(), limited.getChainId(), limited.getChainId()]);
    expect(times[2]! - times[0]!).toBeGreaterThanOrEqual(75);
  });
});

describe('describeRpcUrl', () => {
  it('hides paths and query strings that may hold API keys', () => {
    expect(describeRpcUrl('https://base-mainnet.g.alchemy.com/v2/SECRETKEY')).toBe('https://base-mainnet.g.alchemy.com/…(hidden)');
    expect(describeRpcUrl('https://rpc.example.com/?key=SECRET')).toBe('https://rpc.example.com/…(hidden)');
    expect(describeRpcUrl('https://mainnet.base.org')).toBe('https://mainnet.base.org');
  });
  it('does not echo an invalid URL', () => expect(describeRpcUrl('not a url SECRET')).toBe('(invalid URL)'));
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../src/cli/index.js';

afterEach(() => vi.restoreAllMocks());

describe('cli', () => {
  it('prints usage and exits 1 with no command', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main([])).toBe(1);
    expect(log.mock.calls[0]?.[0]).toContain('Usage: mavren verify');
  });

  it('exits 0 for --help', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(['--help'])).toBe(0);
  });

  it('rejects an unknown command', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['trade'])).toBe(1);
  });

  it('rejects a non-numeric --block before touching the network', async () => {
    await expect(main(['verify', '--block', 'latest'])).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('rejects unknown options', async () => {
    await expect(main(['verify', '--private-key', 'x'])).rejects.toThrow();
  });
});

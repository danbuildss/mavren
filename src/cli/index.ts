#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createReadOnlyChain, describeRpcUrl } from '../chain/readOnlyChain.js';
import { recordingChain, saveFixture } from '../chain/recording.js';
import { loadMarketConfig } from '../config/market.js';
import { buildPassport } from '../discovery/passport.js';
import { renderPassport } from '../discovery/render.js';
import { MavrenError } from '../util/errors.js';
import { toReportJson } from '../util/json.js';

const DEFAULT_RPC = 'https://mainnet.base.org';

const USAGE = `Usage: mavren verify [options]

Builds a market passport: reads the chain and proves a token's pool configuration.

Options:
  --market <file>   Market config (default: config/markets/keld-base.json)
  --block <number>  Pin every read to this block (default: latest)
  --out <dir>       Where to write the passport JSON (default: data/passports)
  --record <file>   Also save every chain response as a replay fixture
  --json            Print the passport JSON instead of the summary
  -h, --help        Show this help

Environment:
  MAVREN_RPC_URL    JSON-RPC endpoint (default: ${DEFAULT_RPC}). Treated as a secret: never printed in full.

Exit codes: 0 verified · 2 a check failed · 1 error`;

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === '-h' || command === '--help') {
    console.log(USAGE);
    return command ? 0 : 1;
  }
  if (command !== 'verify') {
    console.error(`Unknown command "${command}".\n\n${USAGE}`);
    return 1;
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      market: { type: 'string', default: 'config/markets/keld-base.json' },
      block: { type: 'string' },
      out: { type: 'string', default: 'data/passports' },
      record: { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }

  let blockNumber: bigint | undefined;
  if (values.block !== undefined) {
    if (!/^\d+$/.test(values.block)) throw new MavrenError('USAGE', '--block must be a positive integer');
    blockNumber = BigInt(values.block);
  }

  const market = await loadMarketConfig(values.market);
  const rpcUrl = process.env.MAVREN_RPC_URL || DEFAULT_RPC;
  console.error(`Reading ${market.name} on chain ${market.chainId} via ${describeRpcUrl(rpcUrl)} …`);

  const live = createReadOnlyChain(rpcUrl);
  const recorder = values.record ? recordingChain(live) : undefined;
  const passport = await buildPassport(recorder?.chain ?? live, market, blockNumber === undefined ? {} : { blockNumber });

  await mkdir(values.out, { recursive: true });
  const file = join(values.out, `passport-${market.id}-${passport.block.number}.json`);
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

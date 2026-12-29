import { parentPort, workerData } from 'node:worker_threads';
import { openDb } from '../store/db.js';
import { runBenchmarkUnit, type BenchmarkFile, type BenchmarkUnit } from './benchmark.js';

/** Runs benchmark units sent by the parent, each in this thread's own read of the database (M8). */
const { dbPath, file, toBlock } = workerData as { dbPath: string; file: BenchmarkFile; toBlock: number };
const db = openDb(dbPath);
parentPort!.on('message', (m: { index: number; unit: BenchmarkUnit } | null) => {
  if (m === null) {
    db.close();
    process.exit(0);
  }
  try {
    const part = runBenchmarkUnit(db, file, m.unit, toBlock, { onRun: () => parentPort!.postMessage({ run: true }) });
    parentPort!.postMessage({ index: m.index, part });
  } catch (e) {
    parentPort!.postMessage({ index: m.index, error: (e as Error).message });
  }
});

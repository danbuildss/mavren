import { readFileSync, writeFileSync } from 'node:fs';
import { keccak256, toHex } from 'viem';
const RPC = 'https://base-rpc.publicnode.com', PM = '0x498581fF718922c3f8e6A244956aF099B2652b2b';
const SWAP = keccak256(toHex('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'));
const call = async (method, params, tries = 6) => { for (let i = 0; ; i++) { try { const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result; } catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, 2000 * (i + 1))); } } };
const real = JSON.parse(readFileSync('./real.json', 'utf8'));
const ids = new Set(); for (const p of real) { ids.add(p.id); ids.add(p.launch.id); }
const list = [...ids]; const start = Math.min(...real.map((p) => p.block)); const head = Number(await call('eth_blockNumber', []));
const swaps = {}; // id -> [[block, ethAbs]]
const toInt = (h) => { let v = BigInt('0x' + h); if (v >> 127n) v -= 1n << 128n; return v; };
for (let b = start; b <= head; b += 50000) {
  const e = Math.min(b + 49999, head);
  for (let k = 0; k < list.length; k += 40) {
    const logs = await call('eth_getLogs', [{ address: PM, topics: [SWAP, list.slice(k, k + 40)], fromBlock: '0x' + b.toString(16), toBlock: '0x' + e.toString(16) }]);
    for (const l of logs) { const a0 = toInt(l.data.slice(2, 66).slice(-32)); (swaps[l.topics[1]] ??= []).push([Number(l.blockNumber), (a0 < 0n ? -a0 : a0).toString()]); }
    await new Promise((r) => setTimeout(r, 250));
  }
}
writeFileSync('./swaps.json', JSON.stringify({ start, head, swaps }));
const rows = [];
for (const p of real) {
  const inWin = (id) => (swaps[id] ?? []).filter(([bn]) => bn >= p.block);
  const sv = inWin(p.id), lv = inWin(p.launch.id);
  const sum = (a) => a.reduce((t, [, v]) => t + BigInt(v), 0n);
  const s = sum(sv), l = sum(lv);
  rows.push({ token: p.token, fee: p.fee, hooks: p.hooks, created: p.block, secondSwaps: sv.length, launchSwaps: lv.length, secondEth: Number(s) / 1e18, launchEth: Number(l) / 1e18, sharePct: s + l > 0n ? Number((s * 10000n) / (s + l)) / 100 : null });
}
rows.sort((a, b) => b.launchEth + b.secondEth - (a.launchEth + a.secondEth));
for (const r of rows) console.log(r.token.slice(0, 10), 'fee', r.fee, 'hook', r.hooks.slice(0, 8), 'second', r.secondSwaps, r.secondEth.toFixed(3), 'launch', r.launchSwaps, r.launchEth.toFixed(3), 'share%', r.sharePct);
writeFileSync('./routing.json', JSON.stringify(rows, null, 1));

import { writeFileSync } from 'node:fs';
const RPC = 'https://base-rpc.publicnode.com';
const PM = '0x498581fF718922c3f8e6A244956aF099B2652b2b';
const INIT = '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438';
const call = async (method, params, tries = 5) => { for (let i = 0; ; i++) { try { const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result; } catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, 2000 * (i + 1))); } } };
const head = Number(await call('eth_blockNumber', []));
const START = 67800000, STEP = 50000;
const pools = [];
for (let b = START; b <= head; b += STEP) {
  const e = Math.min(b + STEP - 1, head);
  const logs = await call('eth_getLogs', [{ address: PM, topics: [INIT, null, '0x' + '0'.repeat(64)], fromBlock: '0x' + b.toString(16), toBlock: '0x' + e.toString(16) }]);
  for (const l of logs) { const d = l.data.slice(2); pools.push({ id: l.topics[1], token: '0x' + l.topics[3].slice(26), fee: parseInt(d.slice(0, 64), 16), tickSpacing: parseInt(d.slice(64, 128), 16), hooks: '0x' + d.slice(128 + 24, 192), block: Number(l.blockNumber) }); }
  await new Promise((r) => setTimeout(r, 250));
}
writeFileSync('./pools.json', JSON.stringify({ from: START, to: head, pools }));
const CL = '0x5e320ea6278107968c119942e57d876c5f922acc';
const clanker = new Set(pools.filter((p) => p.hooks === CL).map((p) => p.token));
const second = pools.filter((p) => p.hooks !== CL && clanker.has(p.token));
console.log('scanned', START, head, 'ETH pools', pools.length, 'clanker-hook pools', clanker.size, 'other pools for those tokens', second.length);
console.log(JSON.stringify(second.slice(0, 40)));
// Realistic second pools: fee at most 1% (fees above 1% are not a venue a router would choose), with the token's
// Clanker launch pool beside each.
const launchOf = new Map(pools.filter((p) => p.hooks === CL).map((p) => [p.token, p]));
const real = second.filter((p) => p.fee <= 10000).map((p) => ({ ...p, launch: launchOf.get(p.token) }));
writeFileSync('./real.json', JSON.stringify(real));
console.log('second pools with fee <= 1%', real.length, 'tokens', new Set(real.map((p) => p.token)).size);

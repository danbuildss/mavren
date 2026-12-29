import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, http, parseAbi } from 'viem';
import { base } from 'viem/chains';
const c = createPublicClient({ chain: base, transport: http('https://mainnet.base.org') });
const SV = '0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71';
const abi = parseAbi(['function getLiquidity(bytes32) view returns (uint128)', 'function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)']);
const rows = JSON.parse(readFileSync('./routing.json', 'utf8'));
const real = JSON.parse(readFileSync('./real.json', 'utf8'));
const out = [];
for (const p of real) {
  const q = async (id) => { const L = await c.readContract({ address: SV, abi, functionName: 'getLiquidity', args: [id] }); const [s] = await c.readContract({ address: SV, abi, functionName: 'getSlot0', args: [id] }); await new Promise((r) => setTimeout(r, 300)); return { L, s }; };
  const a = await q(p.id), b = await q(p.launch.id);
  // ETH-side virtual reserve at the current price: L / sqrtP * 2^96 (ETH is currency0)
  const eth = (x) => (x.s === 0n ? 0 : Number((x.L << 96n) / x.s) / 1e18);
  const r = rows.find((x) => x.token === p.token && x.hooks === p.hooks && x.created === p.block);
  out.push({ token: p.token, hooks: p.hooks, fee: p.fee, secondEthDepth: eth(a), launchEthDepth: eth(b), sharePct: r?.sharePct });
  console.log(p.token.slice(0, 10), p.hooks.slice(0, 8), 'fee', p.fee, 'second virtual ETH', eth(a).toFixed(4), 'launch virtual ETH', eth(b).toFixed(4), 'share%', r?.sharePct);
}
writeFileSync('./liq.json', JSON.stringify(out));

import type { Strategy } from './engine.js';

/**
 * Strategies shipped with M7 (D-025): the two references every other strategy is measured against.
 * Second-pool strategies are compared in M8.
 */
export const doNothing: Strategy = {
  id: 'do-nothing',
  description: 'Keeps its ETH and does nothing. The replay must then equal history exactly.',
  start() {},
};

export const hold: Strategy = {
  id: 'hold',
  description: 'Puts half its capital into KELD at the start (bought on the launch pool, or provided at its price) and holds both.',
  start(ctx) {
    const half = ctx.config.capital / 2n;
    if (ctx.config.inventory === 'buy') ctx.buyOnLaunch(half);
    else ctx.provideTokens(half);
  },
};

export const STRATEGIES: Record<string, Strategy> = { [doNothing.id]: doNothing, [hold.id]: hold };

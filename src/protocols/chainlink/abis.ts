import { parseAbi, parseAbiItem } from 'viem';

/** Chainlink price-feed proxy (AggregatorV3Interface plus the proxy's `aggregator()`), written from the interface signatures. */
export const feedProxyAbi = parseAbi([
  'function description() view returns (string)',
  'function decimals() view returns (uint8)',
  'function aggregator() view returns (address)',
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);

/** Emitted by the aggregator behind the proxy on every price update (AggregatorInterface). */
export const answerUpdatedEvent = parseAbiItem('event AnswerUpdated(int256 indexed current, uint256 indexed roundId, uint256 updatedAt)');

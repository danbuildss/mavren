// Vendored from clanker-sdk v5.1.1 (https://github.com/clanker-devco/clanker-sdk, src/abi/v5/),
// licensed MIT per its package.json, author "Clanker Team". See THIRD_PARTY_NOTICES.md.
// Only the read functions Mavren uses are included. Do not edit by hand; regenerate from the SDK.

export const clankerV5FactoryAbi = [
  {
    "type": "function",
    "name": "isLaunchToken",
    "inputs": [
      {
        "name": "token",
        "type": "address",
        "internalType": "address"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "creatorRights",
    "inputs": [
      {
        "name": "token",
        "type": "address",
        "internalType": "address"
      }
    ],
    "outputs": [
      {
        "name": "rights",
        "type": "tuple",
        "internalType": "struct TaxLaunchpadFactoryCore.CreatorRights",
        "components": [
          {
            "name": "originalCreator",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "currentCreator",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "pendingCreator",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "creatorFeeRecipient",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "poolId",
            "type": "bytes32",
            "internalType": "PoolId"
          },
          {
            "name": "metadataEditable",
            "type": "bool",
            "internalType": "bool"
          }
        ]
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "dividendOf",
    "inputs": [
      {
        "name": "token",
        "type": "address",
        "internalType": "address"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "address",
        "internalType": "address"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "poolManager",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "address",
        "internalType": "contract IPoolManager"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "hook",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "address",
        "internalType": "contract TaxLaunchHook"
      }
    ],
    "stateMutability": "view"
  }
] as const;

export const clankerV5HookAbi = [
  {
    "type": "function",
    "name": "poolConfig",
    "inputs": [
      {
        "name": "poolId",
        "type": "bytes32",
        "internalType": "PoolId"
      }
    ],
    "outputs": [
      {
        "name": "initialized",
        "type": "bool",
        "internalType": "bool"
      },
      {
        "name": "tokenIsCurrency0",
        "type": "bool",
        "internalType": "bool"
      },
      {
        "name": "token",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "quoteToken",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "currentCreator",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "creatorFeeRecipient",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "protocolFeeConfiguration",
        "type": "tuple",
        "internalType": "struct TaxFeeMath.ProtocolFeeConfiguration",
        "components": [
          {
            "name": "protocolTaxShare",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "minimumProtocolFeeRate",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "maximumProtocolFeeRate",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "protocolFeeRecipient",
            "type": "address",
            "internalType": "address"
          }
        ]
      },
      {
        "name": "antiSnipeConfiguration",
        "type": "tuple",
        "internalType": "struct TaxFeeMath.AntiSnipeConfiguration",
        "components": [
          {
            "name": "startTotalFeeRate",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "windowSeconds",
            "type": "uint32",
            "internalType": "uint32"
          }
        ]
      },
      {
        "name": "launchTime",
        "type": "uint48",
        "internalType": "uint48"
      },
      {
        "name": "antiSnipeEnabled",
        "type": "bool",
        "internalType": "bool"
      },
      {
        "name": "integratorFeeRecipient",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "dividend",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "taxConfiguration",
        "type": "tuple",
        "internalType": "struct TaxFeeMath.TaxConfiguration",
        "components": [
          {
            "name": "buyTaxRate",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "sellTaxRate",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "creatorAllocationShare",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "burnAllocationShare",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "dividendAllocationShare",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "integratorAllocationShare",
            "type": "uint32",
            "internalType": "uint32"
          },
          {
            "name": "minimumDividendHolding",
            "type": "uint256",
            "internalType": "uint256"
          }
        ]
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "poolFeeSlots",
    "inputs": [
      {
        "name": "poolId",
        "type": "bytes32",
        "internalType": "PoolId"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "tuple[]",
        "internalType": "struct TaxLaunchHook.FeeSlot[]",
        "components": [
          {
            "name": "recipient",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "admin",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "weightBps",
            "type": "uint16",
            "internalType": "uint16"
          },
          {
            "name": "isCreator",
            "type": "bool",
            "internalType": "bool"
          }
        ]
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "effectiveFeeRates",
    "inputs": [
      {
        "name": "poolId",
        "type": "bytes32",
        "internalType": "PoolId"
      },
      {
        "name": "isBuy",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "outputs": [
      {
        "name": "rate",
        "type": "tuple",
        "internalType": "struct TaxFeeMath.Rates",
        "components": [
          {
            "name": "quoteRate",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "burnRate",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "protocolRate",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "creatorRate",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "dividendRate",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "integratorRate",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "surchargeRate",
            "type": "uint256",
            "internalType": "uint256"
          }
        ]
      },
      {
        "name": "exactOutputRestricted",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "getHookPermissions",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "tuple",
        "internalType": "struct Hooks.Permissions",
        "components": [
          {
            "name": "beforeInitialize",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "afterInitialize",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "beforeAddLiquidity",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "afterAddLiquidity",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "beforeRemoveLiquidity",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "afterRemoveLiquidity",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "beforeSwap",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "afterSwap",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "beforeDonate",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "afterDonate",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "beforeSwapReturnDelta",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "afterSwapReturnDelta",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "afterAddLiquidityReturnDelta",
            "type": "bool",
            "internalType": "bool"
          },
          {
            "name": "afterRemoveLiquidityReturnDelta",
            "type": "bool",
            "internalType": "bool"
          }
        ]
      }
    ],
    "stateMutability": "pure"
  },
  {
    "type": "function",
    "name": "feeEscrow",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "address",
        "internalType": "address"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "poolManager",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "address",
        "internalType": "contract IPoolManager"
      }
    ],
    "stateMutability": "view"
  }
] as const;

// Events, vendored from the same clanker-sdk v5.1.1 files (TaxLaunchHook.ts, FeeEscrow.ts).
// Used by the history indexer (M2). Topic hashes were checked against live KELD logs on 2026-12-21.

export const clankerV5HookEventsAbi = [
  { type: 'event', name: 'Trade', inputs: [
    { name: 'poolId', type: 'bytes32', indexed: true, internalType: 'PoolId' },
    { name: 'executor', type: 'address', indexed: true, internalType: 'address' },
    { name: 'referrer', type: 'address', indexed: true, internalType: 'address' },
    { name: 'quoteCurrency', type: 'address', indexed: false, internalType: 'address' },
    { name: 'quoteFeeAmount', type: 'uint256', indexed: false, internalType: 'uint256' },
    { name: 'comment', type: 'bytes32', indexed: false, internalType: 'bytes32' },
  ], anonymous: false },
  { type: 'event', name: 'ProtocolFeeCredited', inputs: [
    { name: 'poolId', type: 'bytes32', indexed: true, internalType: 'PoolId' },
    { name: 'recipient', type: 'address', indexed: true, internalType: 'address' },
    { name: 'currency', type: 'address', indexed: false, internalType: 'address' },
    { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
  ], anonymous: false },
  { type: 'event', name: 'CreatorTaxCredited', inputs: [
    { name: 'poolId', type: 'bytes32', indexed: true, internalType: 'PoolId' },
    { name: 'recipient', type: 'address', indexed: true, internalType: 'address' },
    { name: 'currency', type: 'address', indexed: false, internalType: 'address' },
    { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
  ], anonymous: false },
  { type: 'event', name: 'DividendTaxCredited', inputs: [
    { name: 'poolId', type: 'bytes32', indexed: true, internalType: 'PoolId' },
    { name: 'dividend', type: 'address', indexed: true, internalType: 'address' },
    { name: 'currency', type: 'address', indexed: false, internalType: 'address' },
    { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
  ], anonymous: false },
  { type: 'event', name: 'BurnTaxCredited', inputs: [
    { name: 'poolId', type: 'bytes32', indexed: true, internalType: 'PoolId' },
    { name: 'token', type: 'address', indexed: true, internalType: 'address' },
    { name: 'sink', type: 'address', indexed: true, internalType: 'address' },
    { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
  ], anonymous: false },
  { type: 'event', name: 'IntegratorTaxCredited', inputs: [
    { name: 'poolId', type: 'bytes32', indexed: true, internalType: 'PoolId' },
    { name: 'recipient', type: 'address', indexed: true, internalType: 'address' },
    { name: 'currency', type: 'address', indexed: false, internalType: 'address' },
    { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
  ], anonymous: false },
] as const;

export const clankerV5FeeEscrowEventsAbi = [
  { type: 'event', name: 'Credited', inputs: [
    { name: 'recipient', type: 'address', indexed: true, internalType: 'address' },
    { name: 'currency', type: 'address', indexed: true, internalType: 'address' },
    { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
  ], anonymous: false },
  { type: 'event', name: 'Claimed', inputs: [
    { name: 'recipient', type: 'address', indexed: true, internalType: 'address' },
    { name: 'currency', type: 'address', indexed: true, internalType: 'address' },
    { name: 'destination', type: 'address', indexed: true, internalType: 'address' },
    { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
  ], anonymous: false },
] as const;

/** FeeEscrow read used by M4 (clanker-sdk 5.1.1, `dist/v5`, FeeEscrow ABI: function `owed`). */
export const clankerV5FeeEscrowAbi = [
  {
    type: 'function',
    name: 'owed',
    inputs: [
      { name: 'recipient', type: 'address', internalType: 'address' },
      { name: 'currency', type: 'address', internalType: 'address' },
    ],
    outputs: [{ name: 'claimableAmount', type: 'uint256', internalType: 'uint256' }],
    stateMutability: 'view',
  },
] as const;

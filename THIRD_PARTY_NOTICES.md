# Third-party notices

Mavren is licensed under the Apache License 2.0 (`LICENSE`). It includes material from the projects below under their own licenses.

## clanker-sdk

- Source: https://github.com/clanker-devco/clanker-sdk, version 5.1.1 (`src/abi/v5/`)
- Used in: `src/protocols/clanker-v5/abis.ts` (contract ABI fragments, including the FeeEscrow `owed` read added in M4)
- License: MIT, as declared in the package's `package.json`. The repository has no separate LICENSE file; the author is listed as "Clanker Team".

MIT License

Copyright (c) Clanker Team

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Uniswap v4-core (math libraries only)

- Source: https://github.com/Uniswap/v4-core, commit `bea7f6d1c11cd5dc4f0d5151ffa37a1c239feee6`, files `src/libraries/FullMath.sol`, `UnsafeMath.sol`, `TickMath.sol`, `SqrtPriceMath.sol`, `SwapMath.sol` and `TickBitmap.sol`. Each is marked `SPDX-License-Identifier: MIT`.
- Used in: `src/protocols/uniswap-v4/math.ts` (ported to TypeScript). The expected values in `tests/unit/uniswapMath.test.ts` are copied from the same commit's tests.
- License: MIT, text from the repository's `licenses/MIT_LICENSE`, reproduced below.
- Not used: `src/libraries/Pool.sol` and the rest of v4-core, which are under the Business Source License 1.1. Mavren's swap loop (`src/protocols/uniswap-v4/swap.ts`) is its own code, written from the protocol's documented behaviour, and is checked against every real swap of the pool instead.

Copyright 2023 Universal Navigation Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

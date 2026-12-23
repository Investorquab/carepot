# pot-client

The TypeScript client of the pot contract. The server and the web app both use it, so a change in the
contract that they don't follow is a type error, not a surprise on the network.

`src/index.ts` is generated from the contract. Don't edit it: change `contracts/pot`, then run

```bash
pnpm bindings
```

`pnpm check` and CI generate it again and fail when it differs from the file here.

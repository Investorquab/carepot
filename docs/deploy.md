# Deploying Carepot (testnet)

Two parts: the web app (static, on Vercel) and the API (Node, on a VPS with Docker).

## API on a VPS

Needs Docker with the compose plugin, ports 80 and 443 open, and a domain name
(for example `api.example.com`) whose A record points at the VPS. Caddy gets the
HTTPS certificate on its own.

No domain? Use the free [sslip.io](https://sslip.io) name for the server's IP: for
`203.0.113.7` that is `203-0-113-7.sslip.io`. It resolves to the IP and Caddy can
get a certificate for it.

```bash
git clone <this repository> carepot && cd carepot
cp apps/api/.env.example deploy/api.env
mkdir -p deploy/data && sudo chown 1000:1000 deploy/data   # or set CAREPOT_DATA to another folder
```

Fill in `deploy/api.env`:

| Setting            | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CHANNELS_API_KEY` | a testnet key from https://channels.openzeppelin.com/testnet/gen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POT_WASM_HASHES`  | `0bad37db7cd79bc701712b73872b56dbb42a07b9bf7ace468f7c49129519862f`, the pot contract at release v0.2.0 (trusted payees with their own limit, emergencies that pay themselves after the family's wait) as built and attested by `.github/workflows/release.yml`; a local `stellar contract build --optimize` with the same Rust, CLI and metadata gives the same hash. Comma-separate other hashes to keep serving pots made with them: `2cba05db…1a9864` is release v0.1.0, `e4d108e6…5ab53e85` the same code built without release metadata, `9b9a09d8…47ed79a` from before recovery helpers, `ab90dc9b…a678c0` from before trusted payees and votes. The first hash is also the code new family pots are made from. |
| `VERIFIED_BUILDS`  | optional, e.g. `0bad37db…19862f=https://github.com/Investorquab/carepot/releases/tag/v0.2.0`. `<wasm hash>=<release url>` pairs, comma separated, for pot code built and attested by the release workflow. Pots running one of them show a verified-build badge.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POT_DEPLOY_HASH`  | optional. The pot code new family pots are made from when a family sets up its pot in the app ("Start a family pot"). Defaults to the first hash in `POT_WASM_HASHES`. That code must already be uploaded to the network (`seed-demo --wasm` does it).                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TEST_MONEY`       | optional, `0` turns off the testnet "Get test money" button (50 test USDC per sibling per day, bought on the testnet exchange with a Friendbot account).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `ANCHOR`           | optional, `0` turns off the pretend naira anchor (SEP-24 cash-out on testnet). On first start it makes a testnet account for itself (Friendbot, USDC and EURC trustlines) and keeps its key in `anchor-key.json` next to the database.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TRUSTED_SITE`     | the Vercel project the web app runs in, as `team/project` (see "Web app on Vercel")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `PUBLIC_URL`       | where people reach this server: the site's address plus `/api`, e.g. `https://carepot.vercel.app/api`. The anchor's links use it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ALLOWED_ORIGINS`  | the web app's address, e.g. `https://carepot.vercel.app`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `DEMO_FILE`        | `data/demo-keys.json` (optional, see below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Then start it:

```bash
API_DOMAIN=api.example.com docker compose -f deploy/docker-compose.yml up -d --build
curl https://api.example.com/health
```

The database lives in `deploy/data/carepot.sqlite`, and receipt photos in `deploy/data/receipts/`.

### If the server already runs a reverse proxy

The compose file starts its own Caddy on ports 80 and 443. On a server where
another proxy already holds those ports, start only the API on a localhost port
and add a site to your proxy:

```bash
CAREPOT_DATA=/opt/carepot-data API_DOMAIN=unused docker compose \
  -f deploy/docker-compose.yml -f deploy/docker-compose.local-port.yml up -d --build api
```

For an existing Caddy, the site is:

```
api.example.com {
	encode gzip
	reverse_proxy 127.0.0.1:8802
}
```

Validate the config and reload Caddy (`caddy validate`, `systemctl reload caddy`)
so the other sites keep running.

### The demo family (optional)

The demo needs the demo members' testnet keys in `deploy/data/demo-keys.json`.
Create a new family with `pnpm --filter @carepot/api seed:demo` (it needs the
contract built with `stellar contract build`, or `--wasm <file>` with the wasm
from a GitHub release, so the demo pot shows the verified-build badge), then copy `apps/api/data/demo-keys.json`
to `deploy/data/`. The keys are testnet keys, but keep the file private: anyone
holding it can act as the demo family. Without the file the API runs with no demo.

## Web app on Vercel

New project from this repository, root directory `apps/web` (Vercel installs
the pnpm workspace from the repository root). Environment variables:

| Variable        | Value                                       |
| --------------- | ------------------------------------------- |
| `API_ORIGIN`    | `https://api.example.com`, the server above |
| `VITE_REPO_URL` | the public repository link (optional)       |

People only ever talk to the site's own address: `apps/web/api/index.ts` passes everything under
`/api` on to `API_ORIGIN`, so a phone or office network that blocks unfamiliar hosts still works.
The function sends the visitor's IP with the token Vercel signs for the project, and the server
believes the IP only with that token (`TRUSTED_SITE`), so rate limits stay per visitor. Check it with
`curl https://<site>/api/health`: `"site":true` means the server accepted the token.

`vercel.json` serves `index.html` for every other route. Passkeys are tied to the
domain the app is served from, so wallets made on one domain don't sign in on another.

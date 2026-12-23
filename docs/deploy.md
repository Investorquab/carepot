# Hosting Carepot (testnet)

Two parts: the web app, static files on Vercel, and the server, one Node process with a SQLite file. To try Carepot on your own machine you need neither: see [How to run](../README.md#how-to-run).

## The server

Any machine with Docker and its compose plugin, ports 80 and 443 open, and a name that points at it, say `api.example.com`. Caddy gets the HTTPS certificate on its own. Without a domain, [sslip.io](https://sslip.io) gives every address a name: `203-0-113-7.sslip.io` is 203.0.113.7.

```bash
git clone https://github.com/Investorquab/carepot && cd carepot
```

```bash
cp apps/api/.env.example deploy/api.env && mkdir -p deploy/data && sudo chown 1000:1000 deploy/data
```

```bash
API_DOMAIN=api.example.com docker compose -f deploy/docker-compose.yml up -d --build
```

```bash
curl https://api.example.com/health
```

Nothing has to be set for it to run. On the first start it makes its own testnet accounts, puts the pot code on the network if it isn't there, and gets a few demo families ready. For a public site, set these in `deploy/api.env`:

| Setting | Value |
| --- | --- |
| `CHANNELS_API_KEY` | A free testnet key from [OpenZeppelin Channels](https://channels.openzeppelin.com/testnet/gen), which then pays the families' network fees. Without one, the server's own accounts pay. |
| `TRUSTED_SITE` | The Vercel project the app runs in, as `team/project`. |
| `PUBLIC_URL` | Where people reach the server: the site's address and `/api`, e.g. `https://carepot.vercel.app/api`. |

The others are explained in [`apps/api/.env.example`](../apps/api/.env.example). New pots are made from the newest release in [`contracts/releases/index.json`](../contracts/releases/index.json), and every release listed there is accepted, so a new version of the contract needs no setting.

**What to keep.** `deploy/data` (or the folder in `CAREPOT_DATA`) holds the database, receipt photos, and the keys of the server's own testnet accounts. The database also has the key that phones know this server by: if it is lost, everyone has to turn ringing on again. Families' money doesn't depend on any of it. The keys are testnet keys, but keep the folder private.

**To update,** pull and run the same `docker compose` command again.

### If the machine already runs a web server

The compose file starts its own Caddy on ports 80 and 443. To use yours instead, start only the server, on a port that only this machine can reach:

```bash
CAREPOT_DATA=/opt/carepot-data API_DOMAIN=unused docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.local-port.yml up -d --build api
```

Then send a name to it. With Caddy that is:

```
api.example.com {
	encode gzip
	reverse_proxy 127.0.0.1:8802
}
```

## The web app

A new Vercel project from this repository, with `apps/web` as its root directory.

| Variable | Value |
| --- | --- |
| `API_ORIGIN` | `https://api.example.com`, the server above |
| `VITE_REPO_URL` | The repository's address, for the links to the source (optional) |

People only ever talk to the site's own address. `apps/web/api/index.ts` passes everything under `/api` on to `API_ORIGIN`, so a phone or an office network that blocks unfamiliar names still works. It sends the visitor's address along with the token Vercel signs for the project, and the server believes the address only with that token (`TRUSTED_SITE`), so every visitor keeps their own limits. To check:

```bash
curl https://carepot.vercel.app/api/health
```

`"site":true` means the server accepted the token.

Passkeys belong to the name the app is served from. An account made on one domain doesn't sign in on another.

## A new version of the contract

1. Raise the version in `contracts/pot/Cargo.toml` and run `pnpm bindings` and `pnpm check`.
2. Build it as `.github/workflows/release.yml` does, put the wasm in `contracts/releases` and its hash at the top of `index.json`. CI builds it again and compares.
3. Put it on the network and make a new example family:

```bash
pnpm --filter @carepot/api release:upload
```

```bash
pnpm --filter @carepot/api example
```

4. Push a tag `v<version>`. GitHub builds the same code, attests it and publishes the release. Add the release's address to `index.json` as `page`, and pots made from it show the verified-build badge.

Testnet is reset now and then. After a reset, repeat step 3.

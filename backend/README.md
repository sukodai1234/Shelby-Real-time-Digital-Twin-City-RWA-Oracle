# Shelby RWA backend

Standalone Node.js backend for the ChatGPT Sites frontend. It is intended to be deployed as its own Vercel project with the project root set to `backend/`. The existing ChatGPT Sites website and its hosting configuration are not changed.

## Runtime and networks

- Node.js 22.13+ (Vercel Node.js runtime).
- Shelby SDK `@shelby-protocol/sdk@0.11.0`.
- Aptos TypeScript SDK `@aptos-labs/ts-sdk@5.1.0`.
- Shelby storage network: `Network.SHELBYNET`.
- Aptos status endpoint: `Network.TESTNET`.
- Mainnet is explicitly rejected by the backend configuration.

## Environment variables

Copy `.env.example` into Vercel's protected Environment Variables settings. Never commit real values.

| Variable | Required | Purpose |
| --- | --- | --- |
| `SHELBY_API_KEY` | Yes | Shelby application authentication |
| `SHELBY_ACCOUNT_ADDRESS` | Yes | Public address of the dedicated server signer |
| `APTOS_PRIVATE_KEY` | Yes for uploads | Ed25519 private key for the dedicated test account |
| `INGEST_API_TOKEN` | Yes for uploads | Separate secret authorizing ingestion requests |
| `SHELBY_LEGACY_ACCOUNT_ADDRESS` | Optional | Public address that owns historical blobs |
| `SHELBY_NETWORK` | Yes | Must be `shelbynet` |
| `APTOS_NETWORK` | Yes | Must be `testnet` |
| `SHELBY_BLOB_TTL_DAYS` | Optional | Blob retention; defaults to 30 days |
| `ENABLE_UPLOADS` | Optional | Must be `true` to enable upload route; defaults to false |
| `ALLOWED_ORIGINS` | Optional | Comma-separated exact browser origins |

Create a fresh Aptos test account dedicated to this service. The private key must be Ed25519 and must match `SHELBY_ACCOUNT_ADDRESS`. Fund it only with testnet assets. Do not use a personal wallet.

## API

- `GET /api/health`: process and configuration presence (never returns secrets).
- `GET /api/shelby/status`: checks Shelby coordination access.
- `GET /api/shelby/blobs?account=0x...&limit=50&offset=0`: lists blobs for the configured current or legacy public account.
- `GET /api/shelby/blob?account=0x...&blobName=...`: downloads a blob (maximum 5 MB).
- `GET /api/shelby/verify?account=0x...&blobName=...`: recomputes the payload SHA-256 and compares it with the hash embedded in the stored envelope.
- `GET /api/aptos/status`: reads Aptos Testnet ledger information.
- `POST /api/shelby/upload`: protected upload route. Requires `Authorization: Bearer <INGEST_API_TOKEN>`, `ENABLE_UPLOADS=true`, and a JSON body such as:

```json
{
  "source": "shelby-rwa-digital-twin",
  "data_type": "environmental-snapshot",
  "payload": {
    "city": "sample-city",
    "temperature_c": 28.5,
    "pm25": 12
  }
}
```

The blob name is derived from the canonical payload SHA-256, making identical payloads idempotent. Existing blob names are not overwritten. The API does not automatically migrate legacy blobs; it only enumerates and downloads data from a configured legacy public address.

## ChatGPT Sites integration and security boundary

The public read endpoints can be called from a browser after deployment and CORS configuration. The write endpoint is deliberately protected by a server-side bearer token. **Do not put `INGEST_API_TOKEN` in ChatGPT Sites client code, HTML, query parameters, or public settings.** Any secret shipped to a browser is public.

ChatGPT Sites must provide a trusted server-side action, authenticated connector, or another private server-to-server mechanism before it can call the write endpoint safely. Until that exists, keep uploads disabled or call the endpoint from a trusted operator environment. CORS is not authentication.

The in-memory process is stateless. For production public ingestion, add a durable rate limiter and persistent audit/idempotency store (for example Redis/Postgres) before enabling public write access.

## Deploy as a separate Vercel project

Create a new Vercel project connected to this GitHub repository, with:
- Project name: `shelby-rwa-backend`
- Framework: Node.js / Hono / Express auto-detection (Express app entrypoint is `server.ts`)
- Root directory: `backend`
- Node.js: 24.x
- Git branch for first preview: `feat/shelby-vercel-backend`

Do not repurpose the existing FastAPI project or change the ChatGPT Sites project. Add the protected environment variables only after confirming the Vercel project identity.

## Local checks

```bash
npm install
npm run typecheck
```

A real Shelby upload is not part of deployment validation. First verify the API, test account address, testnet funding, blob retention, and legacy account address. Then explicitly authorize one small test upload.

# Shelby server-side integration setup

## Selected operating mode

- Signing model: dedicated server-side Aptos account (Option B).
- Storage history: read existing Shelby blobs and write new datasets.
- Network: ShelbyNet test environment, backed by Aptos testnet infrastructure.
- No Aptos mainnet transactions are permitted by this configuration.

## Important network distinction

The current official Shelby SDK identifies `Network.SHELBYNET` as its main test network. Do not replace this with `Network.TESTNET` unless the installed SDK version explicitly documents that enum and Shelby confirms it is the correct network. ShelbyNet is the intended network for Shelby storage operations; Aptos testnet is the underlying blockchain environment.

## Server-only environment variables

Configure these in the actual hosting environment, not in browser code or committed files:

- `SHELBY_API_KEY`: server API key for Shelby.
- `SHELBY_ACCOUNT_ADDRESS`: dedicated Aptos account address that owns or will own the blobs.
- `APTOS_PRIVATE_KEY`: private key for the dedicated test account, stored only as a protected server secret.
- `SHELBY_NETWORK`: `shelbynet`.
- `APTOS_NETWORK`: `testnet`.

Never commit real values. Never paste private keys, seed phrases, or API keys into chat, GitHub issues, source files, or frontend environment variables. Use a fresh, low-balance test account dedicated to this application. Do not reuse a personal wallet.

## SDK requirements

Use the official Node entrypoint on the server:

```ts
import { ShelbyNodeClient } from "@shelby-protocol/sdk/node";
import { Account, Network } from "@aptos-labs/ts-sdk";
```

Initialize the client with `Network.SHELBYNET` and the server API key. Reconstruct the account signer from the protected server secret using the API supported by the pinned Aptos SDK version. Before coding against that API, pin and inspect the exact installed SDK version.

The Shelby SDK upload operation requires a signer; an API key alone does not authorize signing or pay for storage.

## Existing data migration

Do not assume historical blobs belong to the new dedicated server account. First enumerate blobs for the already-used account address, preserve the original blob names and metadata, and verify access by downloading a small sample. If the previous account address is unknown, the migration cannot safely proceed until the owner supplies that public address. Do not request its private key merely to enumerate public metadata or download accessible blobs.

## Upload workflow

1. Collect live readings from the existing environmental source module.
2. Validate and normalize the payload.
3. Serialize canonical JSON deterministically.
4. Compute SHA-256 over the exact canonical bytes.
5. Generate a unique, immutable blob name.
6. Upload using the server signer and explicit expiration policy.
7. Wait for the Shelby operation to complete and retain the returned storage/transaction metadata.
8. Download the stored blob and recompute the hash.
9. Mark the record verified only when the hashes match.
10. Use Shelby's protocol transaction/proof as the Aptos on-chain record. Do not create a second custom Move contract unless a separately justified application-level anchor is required.

Uploads must be idempotent. A failed on-chain storage operation must not create a local record marked as stored. Retrying must not silently overwrite an existing blob.

## Current repository observations

- Application source is under `web-app/`.
- The app uses React 19, TypeScript, Vite/Vinext, and Cloudflare's Vite plugin.
- `web-app/app/environment-api.ts` currently reads Open-Meteo weather and air-quality APIs; it does not write to Shelby.
- `web-app/app/bsi-engine.ts` is currently labeled BSI v2.2 and has no independent Temperature component. Do not claim v2.3 is implemented until the formula and historical calculations are deliberately migrated and tested.
- Both inspected Vercel projects currently return no visible environment variables.
- A previous Vercel deployment failed because the root build was detected as Python and attempted `uv lock`; verify the intended hosting target and project root before changing deployment settings.

## Required operator actions before a live test

1. Create a dedicated Aptos test account and fund it only with testnet assets.
2. Obtain a Shelby server API key.
3. Add the server secrets to the selected hosting project's protected environment settings.
4. Identify the public Aptos address previously used for existing Shelby uploads.
5. Confirm the Shelby blob expiration/retention policy before the first production-like upload.

Do not run a live upload or sign a transaction until the operator has configured these values and explicitly authorized a small test upload.

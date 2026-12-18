import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import {
  Account,
  Aptos,
  AptosConfig,
  Ed25519PrivateKey,
  Network,
  PrivateKey,
  PrivateKeyVariants,
} from "@aptos-labs/ts-sdk";
import { ShelbyNodeClient } from "@shelby-protocol/sdk/node";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb", strict: true }));

const PORT = Number(process.env.PORT ?? 3000);
const DEFAULT_ORIGIN = "https://shelby-rwa-demo.baokhoaqng.chatgpt.site";
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS ?? DEFAULT_ORIGIN)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    res.status(403).json({ error: "origin_not_allowed" });
    return;
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Access-Control-Max-Age", "600");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

type JsonObject = Record<string, unknown>;

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing server environment variable: ${name}`);
  return value;
}

function configured(name: string): boolean {
  return Boolean(process.env[name]?.trim());
}

function safeError(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 300) : "Unknown error";
}

function sha256(value: Uint8Array | string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function getAccount() {
  const expectedAddress = requiredEnv("SHELBY_ACCOUNT_ADDRESS").toLowerCase();
  const rawKey = requiredEnv("APTOS_PRIVATE_KEY");
  const formattedKey = PrivateKey.formatPrivateKey(rawKey, PrivateKeyVariants.Ed25519);
  const privateKey = new Ed25519PrivateKey(formattedKey);
  const account = Account.fromPrivateKey({ privateKey });
  if (account.accountAddress.toString().toLowerCase() !== expectedAddress) {
    throw new Error("APTOS_PRIVATE_KEY does not match SHELBY_ACCOUNT_ADDRESS");
  }
  return account;
}

function getShelbyClient() {
  if ((process.env.SHELBY_NETWORK ?? "shelbynet").toLowerCase() !== "shelbynet") {
    throw new Error("Only SHELBY_NETWORK=shelbynet is permitted");
  }
  return new ShelbyNodeClient({
    network: Network.SHELBYNET,
    apiKey: requiredEnv("SHELBY_API_KEY"),
  });
}

function getAptosClient() {
  if ((process.env.APTOS_NETWORK ?? "testnet").toLowerCase() !== "testnet") {
    throw new Error("Only APTOS_NETWORK=testnet is permitted");
  }
  return new Aptos(new AptosConfig({ network: Network.TESTNET }));
}

function allowedAccounts(): string[] {
  return [
    process.env.SHELBY_ACCOUNT_ADDRESS?.trim(),
    process.env.SHELBY_LEGACY_ACCOUNT_ADDRESS?.trim(),
  ].filter((value): value is string => Boolean(value));
}

function validateAccountAddress(value: string): string {
  const allowed = allowedAccounts().map((address) => address.toLowerCase());
  if (!allowed.includes(value.toLowerCase())) {
    throw new Error("Account address is not configured for this backend");
  }
  return value;
}

function authorizeIngest(req: Request, res: Response): boolean {
  if (process.env.ENABLE_UPLOADS !== "true") {
    res.status(503).json({ error: "uploads_disabled", message: "Set ENABLE_UPLOADS=true after configuring the test account." });
    return false;
  }
  const expected = process.env.INGEST_API_TOKEN;
  const provided = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!expected || !provided) {
    res.status(401).json({ error: "unauthorized" });
    return false;
  }
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  if (expectedBuffer.length !== providedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
    res.status(401).json({ error: "unauthorized" });
    return false;
  }
  return true;
}

async function listBlobs(accountAddress: string, limit = 100, offset = 0) {
  const client = getShelbyClient();
  return client.coordination.getAccountBlobs({
    account: accountAddress,
    pagination: { limit, offset },
  });
}

async function readBlob(accountAddress: string, blobName: string): Promise<Buffer> {
  const client = getShelbyClient();
  const blob = await client.download({ account: accountAddress, blobName });
  const reader = blob.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 5 * 1024 * 1024) throw new Error("Blob exceeds the 5 MB API read limit");
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "shelby-rwa-backend",
    runtime: "node",
    network: "shelbynet",
    aptosNetwork: "testnet",
    configured: {
      shelbyApiKey: configured("SHELBY_API_KEY"),
      accountAddress: configured("SHELBY_ACCOUNT_ADDRESS"),
      signer: configured("APTOS_PRIVATE_KEY"),
      ingestToken: configured("INGEST_API_TOKEN"),
    },
    uploadsEnabled: process.env.ENABLE_UPLOADS === "true",
  });
});

app.get("/api/shelby/status", async (_req, res) => {
  try {
    const client = getShelbyClient();
    const address = requiredEnv("SHELBY_ACCOUNT_ADDRESS");
    const result = await client.coordination.getAccountBlobs({
      account: address,
      pagination: { limit: 1, offset: 0 },
    });
    res.json({
      ok: true,
      network: "shelbynet",
      accountAddress: address,
      coordinationReachable: true,
      sampleResponseKeys: result && typeof result === "object" ? Object.keys(result) : [],
    });
  } catch (error) {
    res.status(503).json({ ok: false, error: "shelby_unavailable", detail: safeError(error) });
  }
});

app.get("/api/shelby/blobs", async (req, res) => {
  try {
    const account = validateAccountAddress(
      String(req.query.account ?? requiredEnv("SHELBY_ACCOUNT_ADDRESS")),
    );
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50)));
    const offset = Math.max(0, Number(req.query.offset ?? 0));
    const result = await listBlobs(account, limit, offset);
    res.json({ ok: true, account, limit, offset, result });
  } catch (error) {
    res.status(400).json({ ok: false, error: "blob_list_failed", detail: safeError(error) });
  }
});

app.get("/api/shelby/blob", async (req, res) => {
  try {
    const account = validateAccountAddress(
      String(req.query.account ?? requiredEnv("SHELBY_ACCOUNT_ADDRESS")),
    );
    const blobName = String(req.query.blobName ?? "");
    if (!blobName || blobName.length > 512 || blobName.includes("..")) {
      res.status(400).json({ error: "invalid_blob_name" });
      return;
    }
    const bytes = await readBlob(account, blobName);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("X-Content-SHA256", sha256(bytes));
    res.send(bytes);
  } catch (error) {
    res.status(404).json({ ok: false, error: "blob_read_failed", detail: safeError(error) });
  }
});

app.get("/api/shelby/verify", async (req, res) => {
  try {
    const account = validateAccountAddress(
      String(req.query.account ?? requiredEnv("SHELBY_ACCOUNT_ADDRESS")),
    );
    const blobName = String(req.query.blobName ?? "");
    if (!blobName || blobName.length > 512 || blobName.includes("..")) {
      res.status(400).json({ error: "invalid_blob_name" });
      return;
    }
    const bytes = await readBlob(account, blobName);
    const parsed = JSON.parse(bytes.toString("utf8")) as JsonObject;
    const payload = parsed.payload;
    const declaredHash = String(parsed.payload_hash ?? "");
    const actualHash = sha256(canonicalize(payload));
    res.json({
      ok: true,
      account,
      blobName,
      verified: Boolean(declaredHash) && declaredHash === actualHash,
      declaredHash,
      actualHash,
      storedBytesHash: sha256(bytes),
    });
  } catch (error) {
    res.status(400).json({ ok: false, error: "verification_failed", detail: safeError(error) });
  }
});

app.get("/api/aptos/status", async (_req, res) => {
  try {
    const aptos = getAptosClient();
    const ledger = await aptos.getLedgerInfo();
    res.json({
      ok: true,
      network: "testnet",
      chainId: ledger.chain_id,
      ledgerVersion: ledger.ledger_version,
      ledgerTimestamp: ledger.ledger_timestamp,
      accountAddress: process.env.SHELBY_ACCOUNT_ADDRESS ?? null,
    });
  } catch (error) {
    res.status(503).json({ ok: false, error: "aptos_unavailable", detail: safeError(error) });
  }
});

app.post("/api/shelby/upload", async (req, res) => {
  if (!authorizeIngest(req, res)) return;
  try {
    const body = req.body as JsonObject;
    if (!body || typeof body !== "object" || Array.isArray(body) || !("payload" in body)) {
      res.status(400).json({ error: "payload_object_required" });
      return;
    }
    const payload = body.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      res.status(400).json({ error: "payload_must_be_json_object" });
      return;
    }

    const canonicalPayload = canonicalize(payload);
    const payloadHash = sha256(canonicalPayload);
    const timestamp = new Date().toISOString();
    const recordId = `sha256-${payloadHash}`;
    const envelope = {
      record_id: recordId,
      timestamp,
      source: String(body.source ?? "chatgpt-sites"),
      data_type: String(body.data_type ?? "digital-twin-snapshot"),
      payload_hash: payloadHash,
      payload: JSON.parse(canonicalPayload),
      schema_version: "1.0",
      network: "shelbynet",
    };
    const blobName = `digital-twin/${recordId}.json`;
    const account = getAccount();
    const address = account.accountAddress.toString();

    const existing = await listBlobs(address, 100, 0) as any;
    const entries = Array.isArray(existing) ? existing : (existing?.blobs ?? existing?.data ?? []);
    const duplicate = entries.some((entry: any) =>
      entry?.blobNameSuffix === blobName || entry?.name === `@${address}/${blobName}`,
    );
    if (duplicate) {
      res.status(409).json({ ok: false, error: "duplicate_payload", recordId, blobName, payloadHash });
      return;
    }

    const ttlDays = Math.min(365, Math.max(1, Number(process.env.SHELBY_BLOB_TTL_DAYS ?? 30)));
    const client = getShelbyClient();
    const uploadResult = await client.upload({
      blobData: Buffer.from(JSON.stringify(envelope)),
      signer: account,
      blobName,
      expirationMicros: Date.now() * 1000 + ttlDays * 24 * 60 * 60 * 1_000_000,
    });

    res.status(201).json({
      ok: true,
      recordId,
      blobName,
      accountAddress: address,
      payloadHash,
      expirationDays: ttlDays,
      uploadSubmitted: true,
      verified: false,
      message: "Upload submitted. Call GET /api/shelby/verify after the blob is available.",
    });
  } catch (error) {
    res.status(502).json({ ok: false, error: "shelby_upload_failed", detail: safeError(error) });
  }
});

app.use((_req, res) => res.status(404).json({ error: "not_found" }));

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  res.status(500).json({ error: "internal_error", detail: safeError(error) });
});

export default app;

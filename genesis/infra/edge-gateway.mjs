import { DurableObject } from 'cloudflare:workers';
import { timingSafeEqual } from 'node:crypto';
import chain from '../chain.cjs';
import policy from '../gateway/policy.cjs';
import manifest from '../deployments/verified-mainnet.json';
import artifact from '../build/authority.json';

const ORIGIN = 'https://api.mandavex.dev';
const EDGE_RPC = ['https://bsc.nodereal.io', 'https://bsc-dataseed.bnbchain.org'];
const MAX_BYTES = 256 * 1024;
const JSON_LIMIT = 36 * 1024;
const ACTIONS = new Set(['enroll', 'rotate', 'revoke', 'release']);
const headers = {
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'referrer-policy': 'no-referrer', 'strict-transport-security': 'max-age=31536000',
};
const json = (status, payload) => Response.json(payload, { status, headers });

export function sqliteAdapter(sql) {
  return {
    exec: (statement) => sql.exec(statement),
    prepare: (statement) => ({
      get: (...values) => sql.exec(statement, ...values).toArray()[0],
      all: (...values) => sql.exec(statement, ...values).toArray(),
      run: (...values) => {
        const cursor = sql.exec(statement, ...values.map((v) => Buffer.isBuffer(v) ? Uint8Array.from(v).buffer : v));
        cursor.toArray();
        return { changes: cursor.rowsWritten };
      },
    }),
  };
}

async function readBounded(request, maximum, mediaType) {
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== mediaType || !request.body) throw new Error('INVALID_REQUEST_BODY');
  if (Number(request.headers.get('content-length') ?? 0) > maximum) throw new Error('BODY_LIMIT');
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > maximum) {
        await reader.cancel();
        throw new Error('BODY_LIMIT');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
}

function stagingAuthorized(request, secret) {
  const token = request.headers.get('authorization');
  return typeof secret === 'string' && /^[0-9a-f]{64}$/.test(secret) &&
    typeof token === 'string' && /^Bearer [0-9a-f]{64}$/.test(token) &&
    timingSafeEqual(Buffer.from(secret, 'hex'), Buffer.from(token.slice(7), 'hex'));
}

export class GenesisGateway extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const pins = new Map(Object.entries(JSON.parse(env.GENESIS_ENROLLMENT_PINS)).map(
      ([account, fingerprint]) => [policy.asAddress(account), policy.asId(fingerprint)],
    ));
    const domain = policy.makeDomain(manifest.chainId, manifest.contractAddress, env.GENESIS_GATEWAY_ID);
    const db = sqliteAdapter(ctx.storage.sql);
    ctx.storage.transactionSync(() => {
      policy.initializeLedger(db, domain);
      db.exec(`CREATE TABLE IF NOT EXISTS private_stage (
        task_id TEXT NOT NULL, revision INTEGER NOT NULL, artifact TEXT NOT NULL, bytes BLOB NOT NULL,
        PRIMARY KEY (task_id, revision, artifact)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS limits (kind TEXT PRIMARY KEY, minute INTEGER NOT NULL, used INTEGER NOT NULL) STRICT;`);
    });
    this.stageGet = db.prepare('SELECT bytes FROM private_stage WHERE task_id = ? AND revision = ? AND artifact = ?');
    this.stageAdd = db.prepare('INSERT OR IGNORE INTO private_stage (task_id, revision, artifact, bytes) VALUES (?, ?, ?, ?)');
    this.limitGet = db.prepare('SELECT minute, used FROM limits WHERE kind = ?');
    this.limitPut = db.prepare('INSERT INTO limits VALUES (?, ?, ?) ON CONFLICT(kind) DO UPDATE SET minute = excluded.minute, used = excluded.used');
    this.gateway = policy.createGatewayPolicy({
      db, domain, transaction: (work) => ctx.storage.transactionSync(work),
      lookupReleaseState: chain.releaseObserver(manifest, EDGE_RPC),
      authorizeEnrollment: async ({ principal, fingerprint }) =>
        pins.get(principal) === fingerprint && (await chain.checkIdentity(manifest, principal, EDGE_RPC)).agentId,
      readStaged: ({ taskId, revision, artifact }) => {
        const row = this.stageGet.get(taskId, revision, artifact);
        if (!row) throw new Error('STAGED_ARTIFACT_UNAVAILABLE');
        return new Uint8Array(row.bytes);
      },
    });
  }

  limited(kind, maximum) {
    return this.ctx.storage.transactionSync(() => {
      const minute = Math.floor(Date.now() / 60000);
      const prior = this.limitGet.get(kind);
      const used = prior?.minute === minute ? prior.used : 0;
      if (used >= maximum) return true;
      this.limitPut.run(kind, minute, used + 1);
      return false;
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.origin !== ORIGIN) return json(403, { error: 'UNEXPECTED_HOST' });
    try {
      const stage = /^\/operator\/stage\/(0x[0-9a-f]{64})\/([1-9][0-9]{0,9})\/(0x[0-9a-f]{64})$/.exec(url.pathname);
      if (request.method === 'PUT' && stage) {
        if (!stagingAuthorized(request, this.env.GENESIS_STAGER_TOKEN)) return json(403, { error: 'OPERATOR_REQUIRED' });
        const [, taskId, revision, hash] = stage;
        policy.asId(taskId);
        policy.asId(hash);
        policy.integer(Number(revision), 1, 0xffffffff);
        const bytes = await readBounded(request, MAX_BYTES, 'application/octet-stream');
        if (policy.sha256(bytes) !== hash) return json(400, { error: 'STAGED_ARTIFACT_COMMITMENT_MISMATCH' });
        this.ctx.storage.transactionSync(() => this.stageAdd.run(taskId, Number(revision), hash, bytes));
        return json(200, { bytes: bytes.length, artifact: hash });
      }
      if (request.method === 'POST') {
        if (request.headers.get('origin') !== ORIGIN || request.headers.get('sec-fetch-site') === 'cross-site') {
          return json(403, { error: 'FOREIGN_ORIGIN' });
        }
        const action = /^\/api\/gateway\/([a-z]+)$/.exec(url.pathname)?.[1];
        if (!ACTIONS.has(action)) return json(404, { error: 'OPERATION_UNAVAILABLE' });
        if (this.limited('write', 60)) return json(429, { error: 'RATE_LIMIT' });
        const body = JSON.parse((await readBounded(request, JSON_LIMIT, 'application/json')).toString('utf8'));
        if (!body || Array.isArray(body) || typeof body !== 'object') return json(400, { error: 'EXPECTED_OBJECT' });
        return json(200, await this.gateway[action](body));
      }
      if (request.method !== 'GET') return json(405, { error: 'METHOD_UNSUPPORTED' });
      if (url.pathname === '/api/config') {
        if (this.limited('config', 30)) return json(429, { error: 'RATE_LIMIT' });
        try {
          await chain.verifyActivation(manifest, artifact, EDGE_RPC);
        } catch (error) {
          console.warn('Genesis deployment check failed', error.message);
          return json(503, { error: 'DEPLOYMENT_OBSERVATION_UNAVAILABLE' });
        }
        return json(200, { ...manifest, deployed: true });
      }
      if (url.pathname === '/api/gateway') return json(200, {
        enabled: true, domain: this.gateway.domain, types: this.gateway.types, suite: this.gateway.suite,
      });
      const key = /^\/api\/gateway\/(key|history)\/(0x[0-9a-f]{40})$/i.exec(url.pathname);
      if (key) return json(200, key[1] === 'key' ? this.gateway.getKey(key[2]) : this.gateway.getKeyHistory(key[2]));
      const item = /^(\/api\/gateway\/passport|\/release)\/(0x[0-9a-f]{64})\/([1-9][0-9]{0,9})$/i.exec(url.pathname);
      if (item) {
        const published = this.gateway.readPublished(item[2].toLowerCase(), Number(item[3]));
        if (!published) return json(404, { error: 'NO_PUBLICATION' });
        return item[1] === '/release' ? new Response(published.bytes, { headers: {
          ...headers, 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="mandavex-artifact.bin"',
        } }) : json(200, published.passport);
      }
      return json(404, { error: 'NOT_FOUND' });
    } catch (error) {
      const code = /^[A-Z][A-Z0-9_]{2,70}$/.test(error.message) ? error.message : 'REQUEST_REJECTED';
      return json(code === 'BODY_LIMIT' ? 413 : 400, { error: code });
    }
  }
}

export default {
  fetch(request, env) {
    if (new URL(request.url).origin !== ORIGIN) return json(403, { error: 'UNEXPECTED_HOST' });
    return env.GENESIS_GATEWAY.getByName('canonical-genesis-v2').fetch(request);
  },
};

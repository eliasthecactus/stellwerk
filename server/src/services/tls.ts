/**
 * The certificate the server answers with. The server always speaks HTTPS. Without a certificate of its own it makes
 * a self-signed one and renews it before it expires. Administrators can instead request a certificate from their CA
 * (the key is made here and never leaves the server) or upload one with its key. Certificates mounted through
 * TLS_CERT and TLS_KEY take precedence and are reloaded when the files change.
 */
import crypto, { X509Certificate, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
// Has to come first: since version 2 the library below expects this one to be loaded and stops without it.
import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import { config } from '../config.js';
import { badRequest, HttpError } from '../http.js';
import { pemBlocks } from './certificates.js';

x509.cryptoProvider.set(webcrypto as Crypto);

type Source = 'self-signed' | 'uploaded' | 'files';
type State = { source: Exclude<Source, 'files'>; hosts?: string[] };
type Pending = { subject: string; altNames: string[]; createdAt: string };

const dir = path.join(config.dataDir, 'tls');
const file = (name: string) => path.join(dir, name);
const SELF_SIGNED_DAYS = 365;
/** A self-signed certificate is replaced when it has less than this left. */
const RENEW_DAYS = 30;
const ALG = {
  name: 'RSASSA-PKCS1-v1_5',
  hash: 'SHA-256',
  publicExponent: new Uint8Array([1, 0, 1]),
  modulusLength: 2048,
} as const;

let current: { cert: string; key: string; source: Source; mtime?: number } | null = null;
let server: { setSecureContext(o: tls.SecureContextOptions): void } | null = null;

const read = (name: string) => {
  try {
    return fs.readFileSync(file(name), 'utf8');
  } catch {
    return null;
  }
};
const write = (name: string, data: string, secret = false) => {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(name), data, { mode: secret ? 0o600 : 0o644 });
};
const readState = (): State | null => {
  try {
    return JSON.parse(read('state.json') ?? '');
  } catch {
    return null;
  }
};
const pemKey = (der: ArrayBuffer) =>
  `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der)
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n')}\n-----END PRIVATE KEY-----\n`;
const daysLeft = (pem: string) => (Date.parse(new X509Certificate(pem).validTo) - Date.now()) / 864e5;

/** Names the self-signed certificate is made for: the public address, this machine and TLS_HOSTNAMES. */
export function serverNames(): string[] {
  const names = new Set<string>();
  try {
    names.add(new URL(config.baseUrl).hostname.replace(/^\[|\]$/g, ''));
  } catch {
    /* invalid BASE_URL */
  }
  for (const n of [os.hostname(), 'localhost', '127.0.0.1', '::1', ...(process.env.TLS_HOSTNAMES ?? '').split(',')])
    if (n.trim()) names.add(n.trim().toLowerCase());
  return [...names];
}
const altName = (n: string) => (net.isIP(n) ? { type: 'ip' as const, value: n } : { type: 'dns' as const, value: n });

async function makeSelfSigned(): Promise<{ cert: string; key: string }> {
  const keys = (await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
  const names = serverNames();
  const cn = names.find((n) => !net.isIP(n)) ?? 'localhost';
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: crypto
      .randomBytes(16)
      .toString('hex')
      .replace(/^[89a-f]/, '1'),
    name: `CN=${cn.replace(/[,=+<>#;"\\]/g, '')}, O=${(process.env.TLS_ORGANIZATION || 'Stellwerk').replace(/[,=+<>#;"\\]/g, '')} (self-signed)`,
    notBefore: new Date(Date.now() - 5 * 60_000),
    notAfter: new Date(Date.now() + SELF_SIGNED_DAYS * 864e5),
    keys,
    signingAlgorithm: ALG,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension(names.map(altName)),
    ],
  });
  const pem = {
    cert: cert.toString('pem') + '\n',
    key: pemKey(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)),
  };
  write('server.key', pem.key, true);
  write('server.crt', pem.cert);
  write('state.json', JSON.stringify({ source: 'self-signed', hosts: names } satisfies State));
  return pem;
}

function apply(next: NonNullable<typeof current>) {
  current = next;
  server?.setSecureContext({ cert: next.cert, key: next.key });
}

/** The certificate and key to start with. Makes or renews the self-signed certificate if needed. */
export async function loadServerCertificate(): Promise<{ cert: string; key: string }> {
  if (config.tlsCert && config.tlsKey) {
    current = {
      cert: fs.readFileSync(config.tlsCert, 'utf8'),
      key: fs.readFileSync(config.tlsKey, 'utf8'),
      source: 'files',
      mtime: fs.statSync(config.tlsCert).mtimeMs,
    };
    return current;
  }
  const state = readState(),
    cert = read('server.crt'),
    key = read('server.key');
  if (cert && key && state) {
    current = { cert, key, source: state.source };
    if (state.source === 'uploaded' || !needsRenewal(cert, state)) return current;
  }
  const made = await makeSelfSigned();
  current = { ...made, source: 'self-signed' };
  return current;
}

function needsRenewal(cert: string, state: State): boolean {
  try {
    if (daysLeft(cert) < RENEW_DAYS) return true;
  } catch {
    return true;
  }
  const names = serverNames();
  return names.some((n) => !state.hosts?.includes(n));
}

/** Checks twice a day: renews the self-signed certificate, reloads mounted files after they changed. */
export function startCertificateRenewal(
  srv: unknown,
  log: { info(m: string): void; error(m: string): void },
): () => void {
  server = srv as typeof server;
  const tick = async () => {
    try {
      if (!current) return;
      if (current.source === 'files') {
        const mtime = fs.statSync(config.tlsCert).mtimeMs;
        if (mtime !== current.mtime) {
          apply({
            cert: fs.readFileSync(config.tlsCert, 'utf8'),
            key: fs.readFileSync(config.tlsKey, 'utf8'),
            source: 'files',
            mtime,
          });
          log.info('TLS certificate reloaded from TLS_CERT');
        }
      } else if (
        current.source === 'self-signed' &&
        needsRenewal(current.cert, readState() ?? { source: 'self-signed' })
      ) {
        apply({ ...(await makeSelfSigned()), source: 'self-signed' });
        log.info('Self-signed TLS certificate renewed');
      }
    } catch (err) {
      log.error(`TLS certificate check failed: ${(err as Error | null)?.message || err}`);
    }
  };
  const timer = setInterval(() => {
    void tick();
  }, 12 * 3600_000);
  timer.unref();
  return () => clearInterval(timer);
}

// ----- shown and changed under Settings, Certificates -----

const dn = (s: string) => s.split('\n').filter(Boolean).join(', ');
const describe = (pem: string) => {
  const certs = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  const x = new X509Certificate(certs[0] ?? pem);
  return {
    subject: dn(x.subject),
    issuer: dn(x.issuer),
    altNames: (x.subjectAltName ?? '')
      .split(', ')
      .filter(Boolean)
      .map((s) => s.replace(/^(DNS|IP Address):/, '')),
    validFrom: new Date(x.validFrom).toISOString(),
    validTo: new Date(x.validTo).toISOString(),
    fingerprint: x.fingerprint256,
    chainLength: certs.length,
    expired: Date.parse(x.validTo) < Date.now(),
    daysLeft: Math.floor(daysLeft(certs[0] ?? pem)),
  };
};

export function certificateStatus() {
  if (!current) throw new HttpError(503, 'The server certificate is not loaded');
  const pending = (() => {
    try {
      return JSON.parse(read('pending.json') ?? '') as Pending;
    } catch {
      return null;
    }
  })();
  return {
    source: current.source,
    renewsAutomatically: current.source === 'self-signed',
    renewDays: RENEW_DAYS,
    names: serverNames(),
    certificate: describe(current.cert),
    pending: pending && read('pending.csr') ? { ...pending, csr: read('pending.csr') } : null,
  };
}

export const serverCertificatePem = () => current?.cert ?? '';

const locked = () => {
  if (current?.source === 'files')
    throw badRequest('The certificate comes from TLS_CERT and TLS_KEY. Change the mounted files instead.');
};
const clean = (v: unknown, max = 64) =>
  String(v ?? '')
    .trim()
    .replace(/[,=+<>#;"\\\n\r]/g, '')
    .slice(0, max);

/** Makes a key and a certificate signing request. The key stays on the server until the signed certificate is uploaded. */
export async function createCsr(input: {
  commonName?: unknown;
  altNames?: unknown;
  organization?: unknown;
  unit?: unknown;
  locality?: unknown;
  state?: unknown;
  country?: unknown;
}) {
  locked();
  const cn = clean(input.commonName, 253).toLowerCase();
  if (!cn) throw badRequest('The common name is required, usually the host name, for example isms.example.com');
  const country = clean(input.country, 2).toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) throw badRequest('The country is a two-letter code such as CH');
  const raw = Array.isArray(input.altNames) ? input.altNames : String(input.altNames ?? '').split(/[\s,;]+/);
  const altNames = [...new Set([cn, ...raw.map((n) => clean(n, 253).toLowerCase())].filter(Boolean))];
  for (const n of altNames)
    if (!net.isIP(n) && !/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(n))
      throw badRequest(`"${n}" is not a host name`);
  const parts = [
    ['CN', cn],
    ['OU', clean(input.unit)],
    ['O', clean(input.organization)],
    ['L', clean(input.locality)],
    ['ST', clean(input.state)],
    ['C', country],
  ].filter(([, v]) => v);
  const subject = parts.map(([k, v]) => `${k}=${v}`).join(', ');
  const keys = (await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
  const csr = await x509.Pkcs10CertificateRequestGenerator.create({
    name: subject,
    keys,
    signingAlgorithm: ALG,
    extensions: [
      new x509.SubjectAlternativeNameExtension(altNames.map(altName)),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
    ],
  });
  write('pending.key', pemKey(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)), true);
  write('pending.csr', csr.toString('pem') + '\n');
  write('pending.json', JSON.stringify({ subject, altNames, createdAt: new Date().toISOString() } satisfies Pending));
  return certificateStatus();
}

export function cancelCsr() {
  for (const f of ['pending.key', 'pending.csr', 'pending.json']) fs.rmSync(file(f), { force: true });
  return certificateStatus();
}

/**
 * Installs a certificate (with its chain, leaf first or in any order) for the key of the open request, or for a key
 * uploaded with it. It is checked before it replaces the current one, and takes effect without a restart.
 */
export function installCertificate(input: { certificate?: unknown; key?: unknown }) {
  locked();
  const text = String(input.certificate ?? '');
  if (/PRIVATE KEY-----/.test(text) && !input.key) throw badRequest('Upload the key separately, in the key field.');
  const blocks = pemBlocks(text);
  if (!blocks.length) throw badRequest('This is not a certificate in PEM format (-----BEGIN CERTIFICATE-----).');
  const fromRequest = !input.key;
  const keyPem = fromRequest ? read('pending.key') : String(input.key);
  if (!keyPem)
    throw badRequest('There is no open certificate request. Create one first, or upload the key with the certificate.');
  if (/ENCRYPTED PRIVATE KEY|Proc-Type: 4,ENCRYPTED/.test(keyPem))
    throw badRequest('The key is protected with a password. Upload it without a password.');
  let key: crypto.KeyObject;
  try {
    key = crypto.createPrivateKey(keyPem);
  } catch {
    throw badRequest(
      'The key could not be read. Use a PEM key (-----BEGIN PRIVATE KEY----- or -----BEGIN RSA PRIVATE KEY-----).',
    );
  }
  let certs: X509Certificate[];
  try {
    certs = blocks.map((b) => new X509Certificate(b));
  } catch {
    throw badRequest('A certificate in the file could not be read.');
  }
  const leafIndex = certs.findIndex((c) => c.checkPrivateKey(key));
  if (leafIndex < 0)
    throw badRequest(
      fromRequest
        ? 'The certificate does not belong to the open request. Was it issued for another request?'
        : 'The certificate and the key do not belong together.',
    );
  const leaf = certs[leafIndex];
  if (Date.parse(leaf.validTo) < Date.now()) throw badRequest('The certificate has expired.');
  if (Date.parse(leaf.validFrom) > Date.now() + 5 * 60_000) throw badRequest('The certificate is not valid yet.');
  // Leaf first, then the rest in the order the issuers follow each other.
  const chain = [leaf];
  const rest = certs.filter((_, i) => i !== leafIndex);
  while (rest.length) {
    const i = rest.findIndex((c) => chain[chain.length - 1].checkIssued(c));
    if (i < 0) break;
    chain.push(...rest.splice(i, 1));
  }
  chain.push(...rest);
  const certPem = chain.map((c) => c.toString().trim()).join('\n') + '\n';
  const keyOut = key.export({ type: 'pkcs8', format: 'pem' }).toString();
  try {
    tls.createSecureContext({ cert: certPem, key: keyOut });
  } catch (e) {
    throw badRequest(`The certificate cannot be used: ${(e as Error).message}`);
  }
  write('server.key', keyOut, true);
  write('server.crt', certPem);
  write('state.json', JSON.stringify({ source: 'uploaded' } satisfies State));
  if (fromRequest) cancelCsr();
  apply({ cert: certPem, key: keyOut, source: 'uploaded' });
  return certificateStatus();
}

/** Goes back to a self-signed certificate, for example after the own one was revoked. */
export async function useSelfSigned() {
  locked();
  apply({ ...(await makeSelfSigned()), source: 'self-signed' });
  return certificateStatus();
}

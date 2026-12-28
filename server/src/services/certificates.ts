/**
 * Certificates the instance trusts in addition to the public ones: the root of an internal PKI, or the
 * self-signed certificate of an on-premises server. They apply to every outgoing TLS connection, so SMTP,
 * single sign-on, TOPdesk, d.3, the AI connection, Microsoft Graph and webhooks all accept them.
 */
import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { all, one, run } from '../db.js';
import { now, uuid } from '../crypto.js';
import { HttpError, badRequest, notFound } from '../http.js';

export type CertificateView = {
  id: string;
  name: string;
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  fingerprint: string;
  ca: boolean;
  selfSigned: boolean;
  expired: boolean;
  createdAt: string;
  createdBy: string;
};
type Row = {
  id: string;
  name: string;
  pem: string;
  subject: string;
  issuer: string;
  valid_from: string;
  valid_to: string;
  fingerprint: string;
  ca: number;
  created_at: string;
  created_by: string;
};

const BEGIN = '-----BEGIN CERTIFICATE-----',
  END = '-----END CERTIFICATE-----';
/**
 * The certificates in PEM text, each from its first line to its last. Reads the text once: the pattern
 * /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g looked for an end from every beginning anew.
 */
export function pemBlocks(text: string): string[] {
  const blocks: string[] = [];
  for (let at = 0; ;) {
    const start = text.indexOf(BEGIN, at);
    if (start < 0) break;
    // Something stands between the two lines, as the pattern asked for with `+`.
    const end = text.indexOf(END, start + BEGIN.length + 1);
    if (end < 0) break;
    at = end + END.length;
    blocks.push(text.slice(start, at));
  }
  return blocks;
}
const dn = (s: string) => s.split('\n').filter(Boolean).reverse().join(', ');
const cn = (s: string) =>
  s
    .split('\n')
    .find((l) => l.startsWith('CN='))
    ?.slice(3) ?? dn(s);

/** Reads PEM text (one certificate or a chain) or a single DER file sent as base64. */
export function parseCertificates(content: string): crypto.X509Certificate[] {
  const text = String(content ?? '').trim();
  if (!text) throw badRequest('The file is empty');
  if (/PRIVATE KEY-----/.test(text))
    throw badRequest('This file contains a private key. Upload only the certificate, never the key.');
  const blocks = pemBlocks(text);
  try {
    if (blocks.length) return blocks.map((b) => new crypto.X509Certificate(b));
    return [new crypto.X509Certificate(Buffer.from(text.replace(/\s+/g, ''), 'base64'))];
  } catch {
    throw badRequest('This is not a certificate. Use a .pem, .crt or .cer file (Base64 or DER).');
  }
}

const view = (r: Row): CertificateView => ({
  id: r.id,
  name: r.name,
  subject: r.subject,
  issuer: r.issuer,
  validFrom: r.valid_from,
  validTo: r.valid_to,
  fingerprint: r.fingerprint,
  ca: !!r.ca,
  selfSigned: r.subject === r.issuer,
  expired: Date.parse(r.valid_to) < Date.now(),
  createdAt: r.created_at,
  createdBy: r.created_by,
});

export const listCertificates = (): CertificateView[] =>
  all<Row>('SELECT * FROM certificates ORDER BY name, created_at').map(view);

export function addCertificates(input: { name?: unknown; content?: unknown }, actorLabel: string): CertificateView[] {
  const certs = parseCertificates(String(input.content ?? ''));
  if (certs.length > 20) throw badRequest('At most 20 certificates at once');
  const added: CertificateView[] = [];
  for (const [i, x] of certs.entries()) {
    const fingerprint = x.fingerprint256;
    if (one('SELECT id FROM certificates WHERE fingerprint = ?', fingerprint)) continue;
    const given = String(input.name ?? '')
      .trim()
      .slice(0, 120);
    const name = given ? (certs.length > 1 ? `${given} (${i + 1})` : given) : cn(x.subject);
    const id = uuid();
    run(
      'INSERT INTO certificates (id, name, pem, subject, issuer, valid_from, valid_to, fingerprint, ca, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id,
      name,
      x.toString(),
      dn(x.subject),
      dn(x.issuer),
      new Date(x.validFrom).toISOString(),
      new Date(x.validTo).toISOString(),
      fingerprint,
      x.ca ? 1 : 0,
      now(),
      actorLabel,
    );
    added.push(view(one<Row>('SELECT * FROM certificates WHERE id = ?', id)!));
  }
  applyCertificates();
  return added;
}

export function deleteCertificate(id: string): CertificateView {
  const r = one<Row>('SELECT * FROM certificates WHERE id = ?', id);
  if (!r) throw notFound('Certificate not found');
  run('DELETE FROM certificates WHERE id = ?', id);
  applyCertificates();
  return view(r);
}

let base: string[] | null = null;
let warned = false;

/** Puts the uploaded certificates next to the public ones (and those from NODE_EXTRA_CA_CERTS) as the default trust. */
export function applyCertificates(): void {
  // The types describe the newest Node.js. An older one does not have these two functions.
  const t = tls as Partial<typeof tls>;
  if (typeof t.setDefaultCACertificates !== 'function' || typeof t.getCACertificates !== 'function') {
    if (!warned) {
      warned = true;
      console.warn('This Node.js version cannot add trusted certificates at runtime. Use NODE_EXTRA_CA_CERTS instead.');
    }
    return;
  }
  base ??= t.getCACertificates('default');
  const own = all<{ pem: string }>('SELECT pem FROM certificates').map((r) => r.pem);
  t.setDefaultCACertificates([...base, ...own]);
}

// ----- checking a connection -----

export type CheckResult = {
  host: string;
  port: number;
  trusted: boolean;
  error: string | null;
  chain: {
    subject: string;
    issuer: string;
    validTo: string;
    fingerprint: string;
    pem: string;
    ca: boolean;
    known: boolean;
  }[];
};

/** Understands https://host, smtp://host:587 (STARTTLS), smtps://host and host:port. */
function target(input: string): { host: string; port: number; starttls: boolean } {
  const s = input.trim();
  const m = s.match(/^(?:(https|smtps?|ldaps):\/\/)?\[?([\w.-]+|[\da-f:]+)\]?(?::(\d+))?(?:\/.*)?$/i);
  if (!m) throw badRequest('Give an address like https://topdesk.example.local or smtp.example.local:587');
  const scheme = (m[1] ?? '').toLowerCase();
  const port = Number(m[3] ?? (scheme === 'smtp' ? 587 : scheme === 'smtps' ? 465 : scheme === 'ldaps' ? 636 : 443));
  if (!port || port > 65535) throw badRequest('The port is not valid');
  return { host: m[2], port, starttls: scheme === 'smtp' || (!scheme && (port === 25 || port === 587)) };
}

/** Opens a plain connection and asks an SMTP server to switch to TLS. */
function startTls(host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    let buf = '',
      step = 0;
    const fail = (msg: string) => {
      sock.destroy();
      reject(new Error(msg));
    };
    sock.setTimeout(10_000, () => fail('The server did not answer in time'));
    sock.on('error', (e) => reject(e));
    // A server that hangs up before STARTTLS was agreed would otherwise leave the check waiting for ever.
    sock.on('close', () => {
      if (step < 3) reject(new Error('The server closed the connection'));
    });
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      if (!/(^|\r\n)\d{3} [^\r\n]*\r\n$/.test(buf)) return;
      // The code of the last line: a reply has one line ("220 ready") or several, of which only the last has a space after the code.
      const before = buf.lastIndexOf('\r\n', buf.length - 3);
      const code = Number(buf.slice(before < 0 ? 0 : before + 2).slice(0, 3));
      buf = '';
      if (step === 0) {
        if (code !== 220) return fail(`The SMTP server answered ${code}`);
        step = 1;
        sock.write('EHLO stellwerk.local\r\n');
      } else if (step === 1) {
        if (code !== 250) return fail(`EHLO was answered with ${code}`);
        step = 2;
        sock.write('STARTTLS\r\n');
      } else if (step === 2) {
        if (code !== 220) return fail('The server does not offer STARTTLS');
        step = 3;
        sock.removeAllListeners('data');
        sock.setTimeout(0);
        resolve(sock);
      }
    });
  });
}

export async function checkConnection(input: unknown): Promise<CheckResult> {
  const { host, port, starttls } = target(String(input ?? ''));
  const known = new Set(all<{ fingerprint: string }>('SELECT fingerprint FROM certificates').map((r) => r.fingerprint));
  const socket = starttls
    ? await startTls(host, port).catch((e) => {
        throw new HttpError(502, `No connection: ${e.message}`);
      })
    : undefined;
  return new Promise((resolve, reject) => {
    const conn = tls.connect(
      { host, port, socket, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false, timeout: 10_000 },
      () => {
        const chain: CheckResult['chain'] = [];
        const seen = new Set<string>();
        let c: tls.DetailedPeerCertificate | undefined = conn.getPeerCertificate(true);
        while (c && c.raw && !seen.has(c.fingerprint256) && chain.length < 8) {
          seen.add(c.fingerprint256);
          const x = new crypto.X509Certificate(c.raw);
          chain.push({
            subject: dn(x.subject),
            issuer: dn(x.issuer),
            validTo: new Date(x.validTo).toISOString(),
            fingerprint: x.fingerprint256,
            pem: x.toString(),
            ca: x.ca,
            known: known.has(x.fingerprint256),
          });
          c = c.issuerCertificate;
        }
        const err = conn.authorizationError ? String(conn.authorizationError) : null;
        conn.end();
        resolve({ host, port, trusted: conn.authorized, error: err ? describe(err) : null, chain });
      },
    );
    conn.on('timeout', () => {
      conn.destroy();
      reject(new HttpError(502, 'The server did not answer in time'));
    });
    conn.on('error', (e: NodeJS.ErrnoException) =>
      reject(
        new HttpError(
          502,
          `No connection: ${e.code === 'ENOTFOUND' ? 'the name is not known' : e.code === 'ECONNREFUSED' ? 'refused' : e.message}`,
        ),
      ),
    );
  });
}

const describe = (code: string) =>
  (
    ({
      UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'The server certificate was issued by an authority that is not trusted.',
      UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'The authority that issued the certificate is not trusted.',
      SELF_SIGNED_CERT_IN_CHAIN: 'The chain ends in a root certificate that is not trusted.',
      DEPTH_ZERO_SELF_SIGNED_CERT: 'The server uses a self-signed certificate.',
      CERT_HAS_EXPIRED: 'The server certificate has expired.',
      ERR_TLS_CERT_ALTNAME_INVALID: 'The certificate is not issued for this name.',
    }) as Record<string, string>
  )[code] ?? code;

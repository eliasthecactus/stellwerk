import nodemailer from 'nodemailer';
import { all, run } from '../db.js';
import { now, uuid } from '../crypto.js';
import { escapeHtml } from '../http.js';
import type { OutboxRow } from '../rows.js';
import { getSettings, productName, type Settings } from './settings.js';

const LOGO_CID = 'brand-logo';
const LOGO_TAG = new RegExp(`<img src="cid:${LOGO_CID}"[^>]*>`);

/** The logo travels as an inline attachment: mail clients block images from the web but show attached ones. */
function withLogo(mail: Mail, s: Settings): { html: string; logo: Buffer | null } {
  if (!LOGO_TAG.test(mail.html)) return { html: mail.html, logo: null };
  const png = s.branding.mailLogo.replace(/^data:image\/png;base64,/, '');
  if (png) return { html: mail.html, logo: Buffer.from(png, 'base64') };
  // The logo was removed after the mail was queued.
  return {
    html: mail.html.replace(LOGO_TAG, escapeHtml((s.general.orgName || productName()).toUpperCase())),
    logo: null,
  };
}

export type Mail = { to: string; subject: string; text: string; html: string };
type Sender = (mail: Mail, settings: Settings) => Promise<void>;

let testSender: Sender | null = null;
/** Lets tests capture outgoing mail instead of sending it. */
export const setTestSender = (fn: Sender | null) => {
  testSender = fn;
};

async function sendSmtp(mail: Mail, s: Settings): Promise<void> {
  const c = s.mail.smtp;
  const transport = nodemailer.createTransport({
    host: c.host,
    port: c.port,
    secure: c.security === 'tls',
    requireTLS: c.security === 'starttls',
    ignoreTLS: c.security === 'none',
    auth: c.user ? { user: c.user, pass: c.password } : undefined,
    connectionTimeout: 15_000,
    socketTimeout: 30_000,
  });
  const { html, logo } = withLogo(mail, s);
  await transport.sendMail({
    from: s.mail.from,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    html,
    attachments: logo
      ? [{ filename: 'logo.png', content: logo, contentType: 'image/png', cid: LOGO_CID, contentDisposition: 'inline' }]
      : [],
  });
}

/** The answer of the sign-in: a token, or what went wrong. */
type TokenAnswer = { access_token?: string; expires_in?: number | string; error?: string; error_description?: string };

let graphToken: { key: string; token: string; expires: number } | null = null;

// Tests point these at a local stand-in.
let graphBase = 'https://graph.microsoft.com';
let graphLogin = 'https://login.microsoftonline.com';
export const setGraphMailEndpoints = (base: string | null, login: string | null) => {
  graphBase = base ?? 'https://graph.microsoft.com';
  graphLogin = login ?? 'https://login.microsoftonline.com';
  graphToken = null;
};

/** Exchange Online: sends through Microsoft Graph with an app registration (Mail.Send application permission). */
async function sendGraph(mail: Mail, s: Settings): Promise<void> {
  const g = s.mail.graph;
  const key = `${g.tenantId}:${g.clientId}`;
  if (!graphToken || graphToken.key !== key || graphToken.expires < Date.now() + 60_000) {
    const res = await fetch(`${graphLogin}/${encodeURIComponent(g.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: g.clientId,
        client_secret: g.clientSecret,
        scope: 'https://graph.microsoft.com/.default',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body: TokenAnswer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Microsoft sign-in failed: ${body.error_description || body.error || res.status}`);
    if (!body.access_token) throw new Error('Microsoft sign-in answered without an access token');
    // An answer that does not say how long the token lasts: it is asked for again after 50 minutes.
    graphToken = { key, token: body.access_token, expires: Date.now() + (Number(body.expires_in) || 3000) * 1000 };
  }
  const sender = g.sender || s.mail.from;
  const { html, logo } = withLogo(mail, s);
  const res = await fetch(`${graphBase}/v1.0/users/${encodeURIComponent(sender)}/sendMail`, {
    method: 'POST',
    headers: { authorization: `Bearer ${graphToken.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: mail.subject,
        body: { contentType: 'HTML', content: html },
        toRecipients: [{ emailAddress: { address: mail.to } }],
        attachments: logo
          ? [
              {
                '@odata.type': '#microsoft.graph.fileAttachment',
                name: 'logo.png',
                contentType: 'image/png',
                contentBytes: logo.toString('base64'),
                isInline: true,
                contentId: LOGO_CID,
              },
            ]
          : [],
      },
      saveToSentItems: false,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const body: { error?: { message?: string } } = await res.json().catch(() => ({}));
    throw new Error(`Microsoft Graph sendMail failed: ${body.error?.message || res.status}`);
  }
}

export async function sendNow(mail: Mail): Promise<void> {
  const s = getSettings();
  if (testSender) return testSender(mail, s);
  if (s.mail.transport === 'smtp') return sendSmtp(mail, s);
  if (s.mail.transport === 'graph') return sendGraph(mail, s);
  throw new Error('Mail is not configured');
}

export function renderMail(opts: { subject: string; body: string; action?: { label: string; url: string } }): {
  text: string;
  html: string;
} {
  const s = getSettings();
  const org = s.general.orgName || productName();
  const accent = s.branding.accent || '#4f46e5';
  const head = s.branding.mailLogo
    ? `<img src="cid:${LOGO_CID}" alt="${escapeHtml(org)}" height="36" style="height:36px;max-width:220px;display:block;border:0">`
    : escapeHtml(org.toUpperCase());
  const paragraphs = opts.body
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const button = opts.action
    ? `<p style="margin:22px 0"><a href="${escapeHtml(opts.action.url)}" style="background:${accent};color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:600;display:inline-block">${escapeHtml(opts.action.label)}</a></p>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f2433">
<div style="max-width:560px;margin:0 auto;padding:28px 16px">
<div style="font-size:13px;font-weight:700;letter-spacing:.04em;color:${accent};margin-bottom:14px">${head}</div>
<div style="background:#fff;border-radius:12px;padding:26px;border:1px solid #e6e7ee;font-size:15px;line-height:1.55">
<h1 style="font-size:18px;margin:0 0 16px">${escapeHtml(opts.subject)}</h1>${paragraphs}${button}</div>
<div style="font-size:12px;color:#8a8fa3;margin-top:14px">Sent by the ISMS of ${escapeHtml(org)}.</div></div></body></html>`;
  const text = opts.body + (opts.action ? `\n\n${opts.action.label}: ${opts.action.url}` : '');
  return { text, html };
}

/** Queues a mail. Delivery happens in the background with retries. */
export function enqueueMail(to: string, subject: string, body: string, action?: { label: string; url: string }): void {
  if (!to) return;
  const { text, html } = renderMail({ subject, body, action });
  run(
    'INSERT INTO outbox (id, recipient, subject, html, text, status, created_at) VALUES (?,?,?,?,?,?,?)',
    uuid(),
    to,
    subject,
    html,
    text,
    'queued',
    now(),
  );
}

let processing = false;
export async function processOutbox(): Promise<void> {
  if (processing) return;
  const s = getSettings();
  if (s.mail.transport === 'none' && !testSender) return;
  processing = true;
  try {
    for (const m of all<OutboxRow>(
      "SELECT * FROM outbox WHERE status = 'queued' AND attempts < 5 ORDER BY created_at LIMIT 20",
    )) {
      try {
        await sendNow({ to: m.recipient, subject: m.subject, text: m.text, html: m.html });
        run(
          "UPDATE outbox SET status = 'sent', sent_at = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?",
          now(),
          m.id,
        );
      } catch (err) {
        run(
          "UPDATE outbox SET attempts = attempts + 1, last_error = ?, status = CASE WHEN attempts >= 4 THEN 'failed' ELSE 'queued' END WHERE id = ?",
          String((err as Error | null)?.message || err).slice(0, 500),
          m.id,
        );
      }
    }
  } finally {
    processing = false;
  }
}

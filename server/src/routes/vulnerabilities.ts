import type { FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import { actorOf, authed, can, need } from '../http.js';
import { IdOf, IsoDate, Loose, Nullable, shape, type App } from '../schemas.js';
import { feedState, lookupCve, searchCves } from '../services/cve.js';
import { MAX_IMPORT_ROWS } from '../services/import.js';
import {
  addFinding,
  assetVulnerabilities,
  createAssetForHost,
  deleteFinding,
  findingsOf,
  importFindings,
  intelOf,
  setFindingState,
  unmappedHosts,
  vulnerabilityHousekeeping,
  vulnerabilitySummary,
} from '../services/vulnerabilities.js';
import { one } from '../db.js';
import { readable } from './records.js';

const ParamsOf = (description: string) => Type.Object({ id: IdOf(description) });
const VulnerabilityParams = ParamsOf('The id of the vulnerability record, or its reference such as VUL-0001');
const HostParams = ParamsOf('The id of the host, as the hosts of a record list it');
const AssetParams = ParamsOf('The id of the asset, or its reference such as AST-0001');
const CveParams = ParamsOf('A CVE ID such as CVE-2024-3400');

/** One of these words. Null says the same as leaving it out. */
const OneOf = (words: string[], description: string) =>
  Type.Optional(Type.Union([...words.map((w) => Type.Literal(w)), Type.Null()], { description }));

const NewHost = Type.Object({
  host: Loose(
    'The name of the host, with or without its domain. Kept in lower case. At most 255 characters, more is cut off. A host name or an IP address is needed',
  ),
  ip: Loose('The IP address of the host, or a network such as 10.0.0.0/24. At most 64 characters'),
  port: Type.Optional(
    Type.Union([Type.String(), Type.Integer(), Type.Null()], {
      description: 'The port: a number, or text that may name the protocol too, such as "443/tcp"',
    }),
  ),
  protocol: Loose(
    'The protocol, such as tcp or udp. Kept in lower case. Left out: what the port names. At most 10 characters, more is cut off',
  ),
  output: Loose('What was seen on the host, such as the output of a test. At most 8000 characters, more is cut off'),
  first_seen: Type.Optional(
    Type.Union([IsoDate, Type.String({ format: 'date-time' }), Type.Null(), Type.Literal('')], {
      description:
        'The day the host was first seen with the vulnerability. Of a date and time, the day counts. Left out, null or empty: today',
    }),
  ),
});
const HostState = Type.Object({
  state: Type.Union([Type.Literal('fixed'), Type.Literal('open')], {
    description: 'fixed: the host no longer has the vulnerability. open: it has it again, and is listed as reopened',
  }),
});
const Import = Type.Object({
  csv: Type.String({
    description: `The list as text: a header line, then one line per finding and host, at most ${MAX_IMPORT_ROWS}. Needs a column "title" or "cve", and a column "severity" or "cvss"`,
  }),
  source: OneOf(
    ['pentest', 'manual', 'supplier', 'cert'],
    'Where the findings come from, kept on every record the import makes. Left out or null: pentest',
  ),
  dryRun: Type.Optional(
    Nullable(Type.Boolean(), 'false saves. true, null or left out: only a preview of what each line would do'),
  ),
});
const HostAsset = Type.Object({
  host: Loose('The name of the host. A host name or an IP address is needed'),
  ip: Loose('Its IP address'),
  type: OneOf(
    ['hardware', 'infrastructure', 'application', 'service'],
    'The type of the asset. Left out or null: hardware',
  ),
  title: Loose(
    'The title of the asset. At most 300 characters, more is cut off. Left out, null or empty: the host name or the address',
  ),
});
const Search = Type.Object({
  q: Type.String({ description: 'A CVE ID, or words to search for: 3 to 120 characters' }),
});

/**
 * Vulnerability management beyond the register itself: the hosts of a record, the CVE details, the import of a
 * list of findings, hosts that are not in the asset register, and the public sources of CVE data.
 */
export function registerVulnerabilityRoutes(app: App): void {
  const editable = (req: FastifyRequest, recordId: string) => {
    need(req, 'vulnerabilities.update');
    return readable(req, recordId, 'vulnerabilities');
  };
  /** A host belongs to a record; changing it needs the right to edit that record. */
  const hostEditable = (req: FastifyRequest, hostId: string) => {
    const f = one<{ record_id: string | null }>('SELECT record_id FROM vuln_findings WHERE id = ?', hostId);
    editable(req, f?.record_id ?? '');
  };

  const summary = {
    summary:
      'Vulnerability figures: open by severity, past the deadline, known exploited, fixed in time over 90 days, hosts not in the asset register',
  };
  app.get('/api/vulnerabilities/summary', { schema: summary }, async (req) => {
    need(req, 'vulnerabilities.read');
    return vulnerabilitySummary(authed(req));
  });
  const hosts = {
    summary: 'The hosts of a vulnerability record, with the asset each is matched to',
    params: VulnerabilityParams,
  };
  app.get('/api/vulnerabilities/:id/findings', { schema: hosts }, async (req) =>
    findingsOf(readable(req, req.params.id, 'vulnerabilities').id, authed(req)),
  );
  const newHost = {
    summary: 'Add a host to a vulnerability record (by hand, for example from a test)',
    description:
      'The same host and port again makes no second entry: one that was fixed is open again, and the output is replaced when one is given.',
    params: VulnerabilityParams,
    body: NewHost,
    answers: { 201: 'The host' },
  };
  app.post('/api/vulnerabilities/:id/findings', { schema: newHost }, async (req, reply) => {
    const rec = editable(req, req.params.id);
    reply.code(201);
    return addFinding(rec.id, req.body, actorOf(req));
  });
  const hostState = {
    summary: 'Mark a host entered by hand fixed or open again',
    params: HostParams,
    body: HostState,
    answers: { 200: 'The host' },
  };
  app.patch('/api/vulnerability-findings/:id', { schema: hostState }, async (req) => {
    hostEditable(req, req.params.id);
    return setFindingState(req.params.id, req.body.state, actorOf(req));
  });
  const removal = {
    summary: 'Remove a host entered by hand',
    params: HostParams,
    answers: { 204: 'Removed' },
  };
  app.delete('/api/vulnerability-findings/:id', { schema: removal }, async (req, reply) => {
    hostEditable(req, req.params.id);
    deleteFinding(req.params.id, actorOf(req));
    reply.code(204);
  });
  const intel = {
    summary: 'What the NVD, CISA KEV and EPSS say about the CVEs of a record',
    params: VulnerabilityParams,
  };
  app.get('/api/vulnerabilities/:id/intel', { schema: intel }, async (req) =>
    intelOf(readable(req, req.params.id, 'vulnerabilities').id),
  );
  const ofAsset = {
    summary: 'The vulnerability records that affect an asset, and its open findings by severity',
    params: AssetParams,
  };
  app.get('/api/assets/:id/vulnerabilities', { schema: ofAsset }, async (req) => {
    need(req, 'vulnerabilities.read');
    return assetVulnerabilities(readable(req, req.params.id, 'assets').id, authed(req));
  });

  const findingsImport = {
    summary:
      'Import findings from CSV (for example a penetration test): one line per finding and host. With dryRun true (the default) only a preview',
    description:
      'Lines with the same title and CVEs make one record. A record that is still open with the same CVEs, or without CVEs the same title, gets the hosts added. Nothing is saved while a line has an error.',
    body: Import,
    answers: { 200: 'What each of the `lines` does, the `summary` in numbers, and whether it was a `dryRun`' },
  };
  app.post('/api/vulnerabilities/import', { schema: findingsImport }, async (req) => {
    const user = need(req, 'vulnerabilities.create');
    return importFindings(req.body, user, actorOf(req));
  });
  const unmapped = { summary: 'Hosts with open findings that match no asset' };
  app.get('/api/vulnerabilities/hosts', { schema: unmapped }, async (req) => {
    return unmappedHosts(need(req, 'vulnerabilities.read'));
  });
  const hostAsset = {
    summary: 'Create an asset for a host that is not in the register',
    description:
      'The asset is active and belongs to whoever asks. The findings of the host are matched to it. Needs the permission to create assets (`assets.create`).',
    body: HostAsset,
    answers: { 201: { description: 'The asset', schema: shape('Record') } },
  };
  app.post('/api/vulnerabilities/hosts/asset', { schema: hostAsset }, async (req, reply) => {
    need(req, 'vulnerabilities.read');
    need(req, 'assets.create');
    reply.code(201);
    return createAssetForHost(req.body, actorOf(req));
  });

  const search = {
    summary: 'Search the NVD by CVE ID or words (only when the source is switched on)',
    querystring: Search,
    answers: { 200: 'Up to 20 `items`, and the `total` the NVD knows' },
  };
  app.get('/api/cve/search', { schema: search }, async (req) => {
    need(req, 'vulnerabilities.read');
    return searchCves(req.query.q);
  });
  const cve = {
    summary: 'One CVE from the catalogue, looked up in the NVD when switched on and older than 7 days',
    params: CveParams,
    answers: { 200: 'The CVE as `item`, or null for one that nothing is known about' },
  };
  app.get('/api/cve/:id', { schema: cve }, async (req) => {
    need(req, 'vulnerabilities.read');
    return { item: await lookupCve(req.params.id) };
  });

  const feeds = { summary: 'Which public sources of CVE data are on, and when each was last reached' };
  app.get('/api/admin/vulnerability-feeds', { schema: feeds }, async (req) => {
    const user = authed(req);
    if (!can(user, 'admin.settings')) need(req, 'vulnerabilities.read');
    return feedState();
  });
  const refresh = {
    summary: 'Fetch CISA KEV and EPSS now and look up CVEs of open records in the NVD',
    answers: { 200: 'The sources, as GET answers them' },
  };
  app.post('/api/admin/vulnerability-feeds/refresh', { schema: refresh }, async (req) => {
    need(req, 'admin.settings');
    await vulnerabilityHousekeeping(true);
    return feedState();
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { actorOf, authed, can, need } from '../http.js';
import { feedState, lookupCve, searchCves } from '../services/cve.js';
import {
  addFinding, assetVulnerabilities, createAssetForHost, deleteFinding, findingsOf, importFindings, intelOf, setFindingState, unmappedHosts,
  vulnerabilityHousekeeping, vulnerabilitySummary,
} from '../services/vulnerabilities.js';
import { one } from '../db.js';
import { startTenableImport, tenableImports } from '../services/tenable.js';
import { readable } from './records.js';

/**
 * Vulnerability management beyond the register itself: the hosts of a record, the CVE details, the import of a
 * list of findings, hosts that are not in the asset register, and the public sources of CVE data.
 */
export function registerVulnerabilityRoutes(app: FastifyInstance): void {
  const id = (req: FastifyRequest) => (req.params as any).id as string;
  const editable = (req: FastifyRequest, recordId: string) => { need(req, 'vulnerabilities.update'); return readable(req, recordId, 'vulnerabilities'); };
  /** A host belongs to a record; changing it needs the right to edit that record. */
  const findingRecord = (req: FastifyRequest) => {
    const f = one<{ record_id: string | null }>('SELECT record_id FROM vuln_findings WHERE id = ?', id(req));
    editable(req, f?.record_id ?? '');
  };

  app.get('/api/vulnerabilities/summary', async (req) => { need(req, 'vulnerabilities.read'); return vulnerabilitySummary(authed(req)); });
  app.get('/api/vulnerabilities/:id/findings', async (req) => findingsOf(readable(req, id(req), 'vulnerabilities').id));
  app.post('/api/vulnerabilities/:id/findings', async (req, reply) => {
    const rec = editable(req, id(req));
    reply.code(201);
    return addFinding(rec.id, (req.body || {}) as any, actorOf(req));
  });
  app.patch('/api/vulnerability-findings/:id', async (req) => { findingRecord(req); return setFindingState(id(req), (req.body as any)?.state, actorOf(req)); });
  app.delete('/api/vulnerability-findings/:id', async (req, reply) => { findingRecord(req); deleteFinding(id(req), actorOf(req)); reply.code(204); });
  app.get('/api/vulnerabilities/:id/intel', async (req) => intelOf(readable(req, id(req), 'vulnerabilities').id));
  app.get('/api/assets/:id/vulnerabilities', async (req) => {
    need(req, 'vulnerabilities.read');
    return assetVulnerabilities(readable(req, id(req), 'assets').id, authed(req));
  });

  app.post('/api/vulnerabilities/import', async (req) => {
    const user = need(req, 'vulnerabilities.create');
    return importFindings((req.body || {}) as any, user, actorOf(req));
  });
  app.get('/api/vulnerabilities/hosts', async (req) => { need(req, 'vulnerabilities.read'); return unmappedHosts(); });
  app.post('/api/vulnerabilities/hosts/asset', async (req, reply) => {
    need(req, 'vulnerabilities.read');
    need(req, 'assets.create');
    reply.code(201);
    return createAssetForHost((req.body || {}) as any, actorOf(req));
  });

  app.get('/api/cve/search', async (req) => { need(req, 'vulnerabilities.read'); return searchCves((req.query as any)?.q); });
  app.get('/api/cve/:id', async (req) => { need(req, 'vulnerabilities.read'); return { item: await lookupCve(id(req)) }; });

  app.get('/api/admin/vulnerability-feeds', async (req) => {
    const user = authed(req);
    if (!can(user, 'admin.settings')) need(req, 'vulnerabilities.read');
    return feedState();
  });
  app.post('/api/admin/vulnerability-feeds/refresh', async (req) => {
    need(req, 'admin.settings');
    await vulnerabilityHousekeeping(true);
    return feedState();
  });

  /** Tenable: start a run now (in the background), and the last runs with their progress. */
  app.post('/api/admin/tenable/import', async (req, reply) => {
    need(req, 'admin.settings');
    const row = startTenableImport(actorOf(req), { full: (req.body as any)?.full === true });
    reply.code(202);
    return row;
  });
  app.get('/api/admin/tenable/imports', async (req) => {
    need(req, 'admin.settings');
    return tenableImports();
  });
}

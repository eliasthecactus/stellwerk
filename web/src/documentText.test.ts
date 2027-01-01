import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Field, ModuleDef } from './api';
import { documentParts, documentText } from './documentText';
import { cssString } from './components/PrintDocument';
import { setLocale } from './i18n';

const label = (en: string, de: string) => ({ en, de });
const field = (key: string, en: string, de: string, type: string, more: Partial<Field> = {}): Field => ({
  key,
  label: label(en, de),
  type,
  ...more,
});
const register = (key: string, contentFields: string[], fields: Field[]) =>
  ({
    key,
    label: label('Document', 'Dokument'),
    fields,
    controlled: { contentFields, versionField: 'version', approvedOnField: 'approved_on' },
  }) as unknown as ModuleDef;

const plans = register(
  'bc_plans',
  ['title', 'kind', 'scope', 'steps', 'rto', 'version', 'approved_on'],
  [
    field('kind', 'Kind', 'Art', 'select', {
      options: [{ value: 'playbook', label: label('Playbook', 'Ablaufplan') }],
    }),
    field('version', 'Version', 'Version', 'text'),
    field('scope', 'Scope', 'Umfang', 'textarea'),
    field('steps', 'Steps', 'Schritte', 'markdown'),
    field('rto', 'RTO', 'RTO', 'number'),
    field('last_exercised', 'Last exercised', 'Zuletzt geübt', 'date'),
    field('approved_on', 'Approved on', 'Freigegeben am', 'date'),
  ],
);
const policies = register(
  'policies',
  ['title', 'doc_type', 'version', 'summary', 'content', 'approved_on'],
  [
    field('doc_type', 'Type', 'Typ', 'select', {
      options: [{ value: 'policy', label: label('Policy', 'Richtlinie') }],
    }),
    field('summary', 'Summary', 'Zusammenfassung', 'textarea'),
    field('content', 'Content', 'Inhalt', 'markdown'),
  ],
);
const plan = {
  data: {
    kind: 'playbook',
    version: '1.0',
    scope: '',
    steps: '1. Lock the account',
    rto: 0,
    last_exercised: '2026-12-01',
    approved_on: '2026-12-01',
  },
};

// The language is also written to the page, and there is none in these tests.
vi.stubGlobal('document', { documentElement: {} });
afterEach(() => setLocale('en'));

describe('the text of a controlled document', () => {
  it('has the filled fields that belong to the content, short values apart from texts', () => {
    expect(documentParts(plans, plan)).toEqual({
      facts: [
        { key: 'kind', label: 'Kind', value: 'Playbook' },
        { key: 'rto', label: 'RTO', value: '0' },
      ],
      parts: [{ key: 'steps', label: 'Steps', text: '1. Lock the account', markdown: true }],
    });
  });

  it('is in the language of the reader and in the order of the fields', () => {
    setLocale('de');
    expect(documentText(plans, plan)).toBe('## Art\n\nAblaufplan\n\n## Schritte\n\n1. Lock the account\n\n## RTO\n\n0');
  });

  it('takes the text of a policy from the version, not from the fields', () => {
    const version = { summary: 'Short.', content: '# As approved', data: { doc_type: 'policy', content: 'older' } };
    expect(documentText(policies, version)).toBe('Short.\n\n# As approved');
    expect(documentText(policies, { data: { summary: 'Short.', content: 'The draft' } })).toBe('Short.\n\nThe draft');
  });

  it('falls back to the text kept with a version when its fields are missing', () => {
    expect(documentText(plans, { summary: '', content: '## Kind\n\nPlaybook', data: {} })).toBe('## Kind\n\nPlaybook');
  });
});

describe('cssString', () => {
  it('leaves nothing that could end the string', () => {
    expect(cssString('BCP-0004 · Zürich')).toBe('"BCP\\2d 0004 \\b7  Zürich"');
    const inside = cssString('1.0"; } body { display: none').slice(1, -1);
    expect(inside).not.toMatch(/["'(){};:\n]/);
    expect(cssString('a\nb\\c')).toBe('"a\\a b\\5c c"');
  });
});

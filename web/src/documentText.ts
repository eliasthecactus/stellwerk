import type { Field, ModuleDef } from './api';
import { L, t, fmtDate, fmtDateTime } from './i18n';

/** The text of a controlled document: a published version, or the working copy of the record. */
export type DocumentContent = { summary?: string; content?: string; data: Record<string, unknown> };
/** A short value: the strategy of a plan, its recovery time. */
export type Fact = { key: string; label: string; value: string };
/** A longer text with its heading. The summary and the text of a policy have none: they are the document itself. */
export type Part = { key: string; label: string | null; text: string; markdown: boolean };

const LONG = ['textarea', 'markdown'];

function valueOf(f: Field, v: unknown): string {
  if (f.options) return L(f.options.find((o) => o.value === v)?.label) || String(v);
  if (f.type === 'boolean') return t(v ? 'Yes' : 'No');
  if (f.type === 'date') return fmtDate(String(v));
  if (f.type === 'datetime') return fmtDateTime(String(v));
  return String(v);
}

/**
 * What a document says, in the language of the person who reads it: the fields that belong to its content and hold
 * something, the short ones apart from the texts. The version number and the day of approval are left out, because
 * they say something about the document and are shown with it.
 *
 * A published version also carries its text as one piece (`content`), with the English names of the fields. It is used
 * only where the fields themselves are missing.
 */
export function documentParts(mod: ModuleDef, doc: DocumentContent): { facts: Fact[]; parts: Part[] } {
  const facts: Fact[] = [],
    parts: Part[] = [];
  const c = mod.controlled;
  const about = new Set(['title', c?.versionField, c?.approvedOnField]);
  // The columns of a version are the text of a policy as it was approved. The working copy has it in its fields.
  const data = mod.key === 'policies' ? { ...doc.data, ...textOf(doc) } : doc.data;
  for (const f of mod.fields) {
    const v = data[f.key];
    if (!c?.contentFields.includes(f.key) || about.has(f.key) || v === null || v === undefined || v === '') continue;
    const label = L(f.label);
    if (LONG.includes(f.type))
      parts.push({
        key: f.key,
        label: mod.key === 'policies' ? null : label,
        text: String(v),
        markdown: f.type === 'markdown',
      });
    else facts.push({ key: f.key, label, value: valueOf(f, v) });
  }
  if (!facts.length && !parts.length && doc.content)
    parts.push({ key: 'content', label: null, text: doc.content, markdown: true });
  return { facts, parts };
}

const textOf = ({ summary, content }: DocumentContent) => ({
  ...(summary === undefined ? {} : { summary }),
  ...(content === undefined ? {} : { content }),
});

/** The same as one text in Markdown, to read a version and to compare two of them. */
export function documentText(mod: ModuleDef, doc: DocumentContent): string {
  const { facts, parts } = documentParts(mod, doc);
  if (mod.key === 'policies') return parts.map((p) => p.text).join('\n\n');
  const section = (label: string | null, text: string) => (label ? `## ${label}\n\n${text}` : text);
  // In the order of the fields, so that a version reads like the record.
  const order = new Map(mod.fields.map((f, i) => [f.key, i]));
  return [
    ...facts.map((f) => ({ key: f.key, text: section(f.label, f.value) })),
    ...parts.map((p) => ({ key: p.key, text: section(p.label, p.text) })),
  ]
    .sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0))
    .map((x) => x.text)
    .join('\n\n');
}

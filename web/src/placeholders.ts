/** What a template leaves to be filled in: `[[name, phone]]` in the texts of a record. */
import type { PersonFound } from '../../server/src/shared';

// The same as in server/src/services/templates.ts, which refuses a review while one is left.
const OPEN = /\[\[([^[\]\n]{1,100})\]\]/g;

/** One placeholder: the field it is in, and which one of that field, counted from 0. */
export type Gap = { field: string; at: number; asks: string };
export type GapLine = { field: string; parts: (string | Gap)[] };

/** The lines that have something to fill in, in their order, without the marks of a list or of bold text. */
export function gapLines(texts: [field: string, text: unknown][]): GapLine[] {
  return texts.flatMap(([field, text]) => {
    if (typeof text !== 'string') return [];
    let at = 0;
    return text.split('\n').flatMap((line) => {
      const parts: GapLine['parts'] = [];
      let from = 0;
      const say = (s: string) => {
        const plain = s.replaceAll('**', '');
        if (plain.trim()) parts.push(plain);
      };
      for (const m of line.matchAll(OPEN)) {
        say(from ? line.slice(from, m.index) : line.slice(0, m.index).replace(/^(- |#+ )/, ''));
        parts.push({ field, at: at++, asks: m[1] });
        from = m.index + m[0].length;
      }
      if (!from) return [];
      // A full stop alone says nothing behind a field to type into.
      if (/[^\s.,;:]/.test(line.slice(from))) say(line.slice(from));
      return [{ field, parts }];
    });
  });
}

/** The text with its placeholders replaced, by their number. One without an answer stays. */
export function fillGaps(text: string, answers: Record<number, string>): string {
  let at = 0;
  return text.replace(OPEN, (open) => answers[at++]?.trim() || open);
}

/** Whether somebody can be looked up for it: "name, phone", "Name oder Funktion", but not "company, phone". */
export function asksForPerson(asks: string): boolean {
  const first = asks.split(',')[0].trim();
  return /^((two |zwei )?namen?s?\b|(contact|kontakt)$)/i.test(first) && !/organi[sz]ation/i.test(first);
}

/** The part that asks for the number, such as "phone", or null. */
const phonePart = (asks: string) =>
  asks
    .split(',')
    .map((p) => p.trim())
    .find((p) => /^(phone|telefon)\b/i.test(p)) ?? null;

export type PersonChoice = { person: PersonFound; phone: { kind: 'mobile' | 'office'; number: string } | null };

/** What there is to choose from: everybody once, or once per number where a number is asked for. */
export const choicesFor = (asks: string, people: PersonFound[]): PersonChoice[] =>
  people.flatMap((person): PersonChoice[] =>
    phonePart(asks) && person.phones?.length
      ? person.phones.map((phone) => ({ person, phone }))
      : [{ person, phone: null }],
  );

/** What goes into the document. A number that is not known stays open, so that nobody approves the gap unseen. */
export function answerWith(asks: string, { person, phone }: PersonChoice): string {
  const name = person.name || person.email;
  const number = phonePart(asks);
  return number ? `${name}, ${phone?.number ?? `[[${number}]]`}` : name;
}

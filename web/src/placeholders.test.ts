import { describe, expect, it } from 'vitest';
import { answerWith, asksForPerson, choicesFor, fillGaps, gapLines } from './placeholders';
import type { PersonFound } from '../../server/src/shared';

const anna: PersonFound = {
  name: 'Anna Muster',
  email: 'anna@example.com',
  source: 'm365',
  phones: [
    { kind: 'mobile', number: '079 000 00 01' },
    { kind: 'office', number: '031 000 00 01' },
  ],
};
const ben: PersonFound = { name: 'Ben Beispiel', email: 'ben@example.com', source: 'user' };

describe('filling in a template', () => {
  const roles = '- **Lead:** [[name, phone]], deputy [[name, phone]]\n- **Nobody**\n\n7. Call [[phone]] *now*';

  it('shows the lines with something to fill in, as text', () => {
    expect(
      gapLines([
        ['title', 'Plan'],
        ['scope', null],
        ['roles', roles],
      ]),
    ).toEqual([
      {
        field: 'roles',
        parts: [
          'Lead: ',
          { field: 'roles', at: 0, asks: 'name, phone' },
          ', deputy ',
          { field: 'roles', at: 1, asks: 'name, phone' },
        ],
      },
      { field: 'roles', parts: ['7. Call ', { field: 'roles', at: 2, asks: 'phone' }, ' *now*'] },
    ]);
  });

  it('leaves a full stop at the end away', () => {
    expect(gapLines([['content', '1. Use [[product]].']])[0].parts).toHaveLength(2);
  });

  it('replaces the one that was answered and nothing else', () => {
    expect(fillGaps(roles, { 1: ' Anna $& Muster ', 2: '  ' })).toBe(
      '- **Lead:** [[name, phone]], deputy Anna $& Muster\n- **Nobody**\n\n7. Call [[phone]] *now*',
    );
  });

  it('writes the name and the chosen number, and leaves a number open that nobody knows', () => {
    expect(choicesFor('name, phone', [anna, ben]).map((c) => answerWith('name, phone', c))).toEqual([
      'Anna Muster, 079 000 00 01',
      'Anna Muster, 031 000 00 01',
      'Ben Beispiel, [[phone]]',
    ]);
    expect(choicesFor('Name oder Funktion', [anna]).map((c) => answerWith('Name oder Funktion', c))).toEqual([
      'Anna Muster',
    ]);
    expect(answerWith('Name, Telefon', { person: ben, phone: null })).toBe('Ben Beispiel, [[Telefon]]');
  });

  it('looks for people where a template of the library asks for one, in both languages', () => {
    type Library = { templates: { texts: Record<'en' | 'de', { data: Record<string, string> }> }[] };
    const [file] = Object.values(
      import.meta.glob<string>('../../server/templates.json', { eager: true, query: '?raw', import: 'default' }),
    );
    const library = JSON.parse(file) as Library;
    const people = (l: 'en' | 'de') => {
      const gaps = library.templates.flatMap((t) =>
        gapLines(Object.entries(t.texts[l].data)).flatMap((line) => line.parts.filter((p) => typeof p !== 'string')),
      );
      return gaps.map((g) => asksForPerson(g.asks));
    };
    expect(people('en').filter(Boolean).length).toBeGreaterThan(50);
    // The same places, whatever the language.
    expect(people('de')).toEqual(people('en'));
    for (const no of ['company, phone', 'name of the organisation', 'Name der Organisation', 'number', 'Nummer'])
      expect(asksForPerson(no), no).toBe(false);
  });
});

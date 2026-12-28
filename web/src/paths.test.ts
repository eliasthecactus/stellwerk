import { describe, expect, it } from 'vitest';
import { at, withAt, type At, type Path, type PathTo } from './paths';

type Sample = {
  name: string;
  mail: { port: number; security: 'tls' | 'none'; on: boolean };
  deadlines: { id: string; hours: number }[];
  tags: string[];
  byType: Record<string, { users: string[] }>;
};
const sample: Sample = {
  name: 'Stellwerk',
  mail: { port: 587, security: 'tls', on: true },
  deadlines: [
    { id: 'a', hours: 24 },
    { id: 'b', hours: 72 },
  ],
  tags: ['x'],
  byType: { policy: { users: ['u1'] } },
};

/** `true` when the two types are the same, and otherwise nothing fits. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

describe('paths', () => {
  it('reads what is at a path', () => {
    expect(at(sample, 'name')).toBe('Stellwerk');
    expect(at(sample, 'mail.port')).toBe(587);
    expect(at(sample, 'deadlines.1.hours')).toBe(72);
    expect(at(sample, 'tags.0')).toBe('x');
    expect(at(sample, 'byType')).toEqual({ policy: { users: ['u1'] } });
    expect(at(sample, 'mail')).toBe(sample.mail);
  });

  it('changes one place in a copy', () => {
    const next = withAt(sample, 'mail.port', 25);
    expect(next.mail).toEqual({ port: 25, security: 'tls', on: true });
    expect(sample.mail.port).toBe(587);
    expect(next).not.toBe(sample);
    expect(next.deadlines).toEqual(sample.deadlines);
  });

  it('changes an entry of a list, and a list as a whole', () => {
    const i: number = 1;
    expect(withAt(sample, `deadlines.${i}.hours`, 48).deadlines).toEqual([
      { id: 'a', hours: 24 },
      { id: 'b', hours: 48 },
    ]);
    expect(withAt(sample, 'deadlines', []).deadlines).toEqual([]);
    expect(withAt(sample, 'byType', {}).byType).toEqual({});
    expect(withAt(sample, 'mail', { port: 1, security: 'none', on: false }).mail.security).toBe('none');
  });

  it('knows the paths of a value and what each holds', () => {
    const same: [
      Same<At<Sample, 'mail.security'>, 'tls' | 'none'>,
      Same<At<Sample, `deadlines.${number}.hours`>, number>,
      Same<At<Sample, 'deadlines'>, { id: string; hours: number }[]>,
      Same<At<Sample, `tags.${number}`>, string>,
      Same<PathTo<Sample, string>, 'name' | 'mail.security' | `deadlines.${number}.id` | `tags.${number}`>,
      Same<PathTo<Sample, number>, 'mail.port' | `deadlines.${number}.hours`>,
    ] = [true, true, true, true, true, true];
    expect(same.every(Boolean)).toBe(true);
    const paths: Path<Sample>[] = ['name', 'mail', 'mail.on', 'deadlines', 'deadlines.0', 'deadlines.0.id', 'byType'];
    expect(paths).toHaveLength(7);
  });

  it('refuses a path that does not exist and a value that does not fit', () => {
    // @ts-expect-error there is no such place
    at(sample, 'mail.host');
    // @ts-expect-error what is under a map with free keys has no path
    at(sample, 'byType.policy');
    // @ts-expect-error a port is a number
    withAt(sample, 'mail.port', '25');
    // @ts-expect-error not one of the two
    withAt(sample, 'mail.security', 'starttls');
    // @ts-expect-error an entry needs its number
    at(sample, 'deadlines.hours');
    expect(true).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { safeNext } from './api';

describe('where to go after signing in', () => {
  it('keeps a path inside the application', () => {
    expect(safeNext('/m/risks/abc?tab=history')).toBe('/m/risks/abc?tab=history');
    expect(safeNext('/work')).toBe('/work');
  });
  it('never leaves the application', () => {
    for (const bad of [
      '//evil.example',
      '/\\evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '/login?next=/x',
      '/api/auth/logout',
      '/a\nb',
      null,
      undefined,
      '',
    ])
      expect(safeNext(bad)).toBe('/');
  });
});

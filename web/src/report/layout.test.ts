import { describe, expect, it } from 'vitest';
import { layout, padOf, tilesPerRow } from './layout';
import type { Block, Definition, Resolved } from './model';

describe('report layout', () => {
  it('shows every tile of a narrow block that continues on further pages', () => {
    const block: Block = {
      id: 'k',
      type: 'kpis',
      x: 0,
      y: 0,
      w: 6,
      h: 2,
      options: { display: 'tiles', overflow: 'continue' },
    };
    const def: Definition = {
      format: 'slide',
      header: { logo: false, title: true },
      footer: { text: '', pageNumbers: true, period: true },
      fields: [],
      pages: [{ id: 'p', title: '', blocks: [block] }],
    };
    const rows = Array.from({ length: 30 }, (_x, i) => ({ id: String(i) }));
    const data = {
      language: 'en',
      texts: { pages: {}, blocks: {}, footer: '' },
      blocks: { k: { rows } },
    } as unknown as Resolved;
    const placed = layout(def, data).flatMap((p) => p.blocks);
    expect(placed.length).toBeGreaterThan(1);
    // The renderers cut the tiles like this: rows of the page times the tiles that fit the width the block is drawn in.
    const shown = placed.flatMap((b) => {
      const per = tilesPerRow(b.rect.w - 2 * padOf(b.block));
      return rows.slice(b.from * per, b.to * per);
    });
    expect(shown.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(new Set(placed.map((b) => `${b.rect.x}/${b.rect.w}`)).size).toBe(1);
  });
});

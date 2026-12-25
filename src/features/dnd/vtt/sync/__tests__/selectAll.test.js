import { describe, it, expect } from 'vitest';
import { selectAll, selectCampaignRows } from '../selectAll';

// Nachbau einer Supabase-Abfrage mit Zeilen-Obergrenze pro Anfrage.
function fakeDb(rows, cap = 1000, { failAt = -1 } = {}) {
  const calls = [];
  const sb = {
    from(table) {
      const q = { table, opts: null, filters: [], order: null };
      const api = {
        select(cols, opts) { q.opts = opts || null; return api; },
        eq(col, val) { q.filters.push([col, val]); return api; },
        order(col) { q.order = col; return api; },
        async range(a, b) {
          calls.push({ ...q, a, b });
          if (calls.length - 1 === failAt) return { data: null, error: { message: 'kaputt' } };
          const hit = rows.filter((r) => q.filters.every(([c, v]) => r[c] === v));
          const end = Math.min(b, a + cap - 1);
          return { data: hit.slice(a, end + 1), error: null, count: q.opts?.count === 'exact' ? hit.length : null };
        },
      };
      return api;
    },
  };
  return { sb, calls };
}

const make = (n, cid = 'c1') => Array.from({ length: n }, (_, i) => ({ id: `w${String(i).padStart(5, '0')}`, campaign_id: cid }));

describe('selectAll', () => {
  it('lädt mehr als 1000 Zeilen vollständig (Wände ganzer Karten fehlten sonst)', async () => {
    const { sb, calls } = fakeDb([...make(2345), ...make(10, 'andere')]);
    const { data, error } = await selectCampaignRows(sb, 'vtt_walls', 'c1');
    expect(error).toBeNull();
    expect(data).toHaveLength(2345);
    expect(new Set(data.map((r) => r.id)).size).toBe(2345);
    expect(calls).toHaveLength(3);
    expect(calls[0].opts).toEqual({ count: 'exact' });
    expect(calls[1].opts).toBeNull();
    expect(calls.every((c) => c.order === 'id')).toBe(true);
  });

  it('kommt mit einer kleineren Projekt-Grenze zurecht', async () => {
    const { sb } = fakeDb(make(1200), 500);
    const { data } = await selectCampaignRows(sb, 'vtt_walls', 'c1');
    expect(data).toHaveLength(1200);
  });

  it('braucht bei wenigen Zeilen nur eine Anfrage', async () => {
    const { sb, calls } = fakeDb(make(42));
    const { data } = await selectCampaignRows(sb, 'vtt_walls', 'c1');
    expect(data).toHaveLength(42);
    expect(calls).toHaveLength(1);
  });

  it('meldet Fehler weiter', async () => {
    const { sb } = fakeDb(make(1500), 1000, { failAt: 1 });
    const { data, error } = await selectCampaignRows(sb, 'vtt_walls', 'c1');
    expect(error?.message).toBe('kaputt');
    expect(data).toHaveLength(1000);
  });

  it('ohne Gesamtzahl: weiter, solange volle Seiten kommen', async () => {
    let n = 0;
    const rows = make(2000);
    const r = await selectAll(() => ({ range: async (a, b) => { n++; return { data: rows.slice(a, b + 1), error: null }; } }));
    expect(r.data).toHaveLength(2000);
    expect(n).toBe(3);
  });
});

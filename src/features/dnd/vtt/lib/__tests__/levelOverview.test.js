import { describe, it, expect } from 'vitest';
import { levelOverviewLayout, levelTileAt, overviewAlpha, levelDims } from '../levelOverview';

const MAP = {
  width: 1000, height: 800, imageUrl: 'base.webp',
  levels: [
    { id: 'eg', name: 'Erdgeschoss', floor: 0 },
    { id: 'og', name: 'Obergeschoss', floor: 1, imageUrl: 'og.webp', width: 600, height: 400 },
    { id: 'k', name: 'Keller', floor: -1 },
  ],
};

describe('levelOverviewLayout', () => {
  it('keine Übersicht mit nur einer Ebene', () => {
    expect(levelOverviewLayout({ ...MAP, levels: [MAP.levels[0]] }, 'eg')).toEqual([]);
  });

  it('aktive Ebene bei (0,0), Rest nach Stockwerk sortiert daneben', () => {
    const t = levelOverviewLayout(MAP, 'eg');
    expect(t.map((x) => x.id)).toEqual(['k', 'eg', 'og']);
    const eg = t.find((x) => x.id === 'eg');
    expect(eg).toMatchObject({ x: 0, y: 0, w: 1000, h: 800, active: true, imageUrl: 'base.webp' });
    const k = t.find((x) => x.id === 'k');
    expect(k.x + k.w).toBeLessThan(0); // links mit Abstand
    const og = t.find((x) => x.id === 'og');
    expect(og.x).toBeGreaterThan(1000);
    expect(og).toMatchObject({ w: 600, h: 400, imageUrl: 'og.webp' });
    expect(og.y).toBe(200); // vertikal an der aktiven zentriert
  });

  it('Wechsel der aktiven Ebene verschiebt alles um deren Position', () => {
    const a = levelOverviewLayout(MAP, 'eg');
    const b = levelOverviewLayout(MAP, 'og');
    const ogA = a.find((x) => x.id === 'og');
    const egB = b.find((x) => x.id === 'eg');
    expect(egB.x).toBeCloseTo(-ogA.x, 6);
    expect(b.find((x) => x.id === 'og')).toMatchObject({ x: 0, y: 0, active: true });
  });

  it('unbekannte aktive Ebene fällt auf die Basis zurück', () => {
    const t = levelOverviewLayout(MAP, 'gibtsnicht');
    expect(t.find((x) => x.active).id).toBe('eg');
  });

  it('levelTileAt findet nur nicht-aktive Kacheln', () => {
    const t = levelOverviewLayout(MAP, 'eg');
    expect(levelTileAt(t, 500, 400)).toBeNull();
    const og = t.find((x) => x.id === 'og');
    expect(levelTileAt(t, og.x + 10, og.y + 10).id).toBe('og');
  });

  it('levelDims nutzt das eigene Bild nur, wenn vorhanden', () => {
    expect(levelDims(MAP, MAP.levels[2])).toEqual({ w: 1000, h: 800, imageUrl: 'base.webp' });
  });
});

describe('overviewAlpha', () => {
  it('blendet beim Rauszoomen ein', () => {
    expect(overviewAlpha(1)).toBe(0);
    expect(overviewAlpha(0.8)).toBe(0);
    expect(overviewAlpha(0.3)).toBe(1);
    const mid = overviewAlpha(0.675);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);
  });
});

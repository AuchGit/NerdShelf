// Supabase (PostgREST) liefert pro Anfrage höchstens so viele Zeilen, wie in
// den Projekt-Einstellungen unter „Max rows" steht (Standard 1000). Kampagnen-
// Tabellen wie vtt_walls haben schnell mehr: jedes gerade Wandstück ist eine
// Zeile, ein Wald mit 150 Bäumen allein ~600. Ohne Seiten fehlten dann still
// die Wände ganzer Karten.
//
// Die erste Anfrage fragt die Gesamtzahl mit ab; danach wird weitergeladen,
// bis alle Zeilen da sind. So passt es auch, wenn das Projekt eine kleinere
// Grenze eingestellt hat.

export const PAGE_SIZE = 1000;

/**
 * Alle Zeilen einer Abfrage seitenweise laden.
 * @param {(withCount: boolean) => any} makeQuery baut die Abfrage neu (from/select/eq/order),
 *   bei withCount mit select(…, { count: 'exact' }); .range() hängt selectAll an.
 * @returns {Promise<{ data: any[] | null, error: any }>}
 */
export async function selectAll(makeQuery, { pageSize = PAGE_SIZE, maxPages = 500 } = {}) {
  const rows = [];
  let total = null;
  for (let page = 0; page < maxPages; page++) {
    const from = rows.length;
    const { data, error, count } = await makeQuery(page === 0).range(from, from + pageSize - 1);
    if (error) return { data: rows.length ? rows : null, error };
    if (page === 0 && typeof count === 'number') total = count;
    const got = Array.isArray(data) ? data : [];
    rows.push(...got);
    if (!got.length) break;
    if (total != null ? rows.length >= total : got.length < pageSize) break;
  }
  return { data: rows, error: null };
}

/** Alle Zeilen einer Kampagnen-Tabelle (stabil nach id sortiert). */
export function selectCampaignRows(sb, table, campaignId, columns = '*') {
  return selectAll((withCount) => sb.from(table)
    .select(columns, withCount ? { count: 'exact' } : undefined)
    .eq('campaign_id', campaignId)
    .order('id', { ascending: true }));
}

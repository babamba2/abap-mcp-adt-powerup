"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.viewBaseTables = viewBaseTables;
/**
 * The tables a dictionary view reads (DD26S), so the table blocklist also holds when
 * rows are asked for by a view name: a view over a protected table is checked as
 * that table, through views built on views.
 *
 * Not covered: a CDS entity asked for by a name that differs from its dictionary
 * view (a view entity has none) is not found in DD26S and counts as no view.
 */
const NAME = /^(\/[A-Z0-9_]+\/)?[A-Z0-9_]{1,30}$/;
/** Levels of views over views followed; a deeper chain cannot be judged. */
const DEPTH = 10;
/** Per connection: view name → the tables it is built on directly ([] = not a view). */
const known = new WeakMap();
/**
 * @param connection cache owner
 * @param names table / view names of a statement
 * @param run runs one SELECT on the connected system and returns its rows
 * @returns every table and view those views are built on, without the names themselves
 * @throws when the dictionary cannot be read: the caller refuses the read
 */
async function viewBaseTables(connection, names, run) {
    const cache = known.get(connection) ?? new Map();
    known.set(connection, cache);
    const upper = (v) => String(v ?? '')
        .trim()
        .toUpperCase();
    const wanted = [...new Set(names.map(upper))].filter((n) => NAME.test(n));
    const seen = new Set(wanted);
    const found = [];
    let level = wanted;
    for (let depth = 0; level.length; depth++) {
        if (depth >= DEPTH) {
            throw new Error(`views are nested more than ${DEPTH} levels deep`);
        }
        const ask = level.filter((n) => !cache.has(n));
        if (ask.length) {
            const rows = await run(`SELECT VIEWNAME, TABNAME FROM DD26S WHERE VIEWNAME IN (${ask.map((n) => `'${n}'`).join(', ')}) AND AS4LOCAL = 'A'`);
            for (const n of ask) {
                const bases = rows
                    .filter((r) => upper(r.VIEWNAME) === n)
                    .map((r) => upper(r.TABNAME))
                    .filter(Boolean);
                cache.set(n, [...new Set(bases)]);
            }
        }
        level = [...new Set(level.flatMap((n) => cache.get(n) ?? []))].filter((t) => !seen.has(t));
        for (const t of level) {
            seen.add(t);
            found.push(t);
        }
        // a name DD26S gave that cannot stand in a statement is checked but not asked for
        level = level.filter((n) => NAME.test(n));
    }
    return found;
}
//# sourceMappingURL=viewBases.js.map
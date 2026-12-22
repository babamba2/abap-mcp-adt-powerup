"use strict";
/**
 * Table extraction blocklist (defense-in-depth, server-side).
 *
 * Even when a downstream client (Claude Code, custom MCP host) does not
 * enforce an extraction policy, this guard refuses row-returning calls
 * (`GetTableContents`, `GetSqlQuery`) against tables containing PII,
 * credentials, payroll, banking, or other protected data.
 *
 * Schema-only calls (`GetTable`, `GetStructure`, `GetView`,
 * `GetDataElement`, `GetDomain`) are unaffected — they return DDIC
 * metadata, not rows.
 *
 * ## Profiles
 *   - `minimal`  — PII + credentials only
 *   - `standard` — minimal + Protected Business Data        (default)
 *   - `strict`   — standard + Audit/Security + Comm/Workflow
 *   - `off`     — disable the guard (NOT recommended); HR data stays closed
 *
 * HR data has its own switch, `MCP_HR_DATA` (block | allow, see hrData.ts): blocked on every
 * profile, "off" included, unless the user set it to allow.
 *
 * Configure via env:
 *   - `MCP_BLOCKLIST_PROFILE`  — one of the profile names above
 *   - `MCP_BLOCKLIST_EXTEND`   — comma-separated extra names/patterns (always denied)
 *   - `MCP_ALLOW_TABLE`        — comma-separated names to whitelist for the
 *                                current process (audited via stderr)
 *
 * Patterns use `*` as `[A-Z0-9_]*` and are matched case-insensitively.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isAggregateOnly = isAggregateOnly;
exports.aggregateExempt = aggregateExempt;
exports.extractTablesFromSql = extractTablesFromSql;
exports.checkTables = checkTables;
exports.formatRefusal = formatRefusal;
exports.formatAskPrompt = formatAskPrompt;
exports.partitionHits = partitionHits;
exports.evaluateHits = evaluateHits;
exports.activeProfile = activeProfile;
const hrData_1 = require("./hrData");
const personalMask_1 = require("./personalMask");
const TIER_ORDER = {
    minimal: 1,
    standard: 2,
    strict: 3,
};
const RAW = [
    {
        category: 'Banking / Payment',
        tier: 'minimal',
        action: 'deny',
        why: 'Customer/vendor bank account credentials',
        names: [
            'BNKA',
            'KNBK',
            'LFBK',
            'BUT0BK',
            'T012K',
            'REGUH',
            'REGUP',
            'PAYR',
            'FPLT',
            'FPLTC',
            'CCARD',
            'TCRCO',
            'BSEGC',
            'FPAYH',
            'FPAYHX',
            'FPAYP',
            'FPAYPX',
        ],
    },
    {
        category: 'Customer / Vendor Master PII',
        tier: 'minimal',
        action: 'deny',
        why: 'Name, address, tax ID, DUNS, BP core PII',
        names: [
            'KNA1',
            'KNB1',
            'KNVK',
            'KNVV',
            'KNVL',
            'LFA1',
            'LFB1',
            'LFM1',
            'LFM2',
            'BUT000',
            'BUT020',
            'BUT021',
            'BUT021_FS',
            'BUT050',
            'BUT051',
            'BUT100',
            'BUT0ID',
            'BUT0BANK',
        ],
    },
    {
        category: 'Addresses / Communication',
        tier: 'minimal',
        action: 'deny',
        why: 'Address, phone, fax, email, URL — PII',
        names: [
            'ADRC',
            'ADRP',
            'ADR2',
            'ADR3',
            'ADR6',
            'ADR7',
            'ADR9',
            'ADR11',
            'ADR12',
            'ADR13',
            'ADRT',
            'ADRCT',
        ],
    },
    {
        category: 'Authentication / Authorization / Security',
        tier: 'minimal',
        action: 'deny',
        why: 'Password hashes, auth values, RFC secrets, crypto keys',
        names: [
            'USR02',
            'USH02',
            'USRBF2',
            'USR01',
            'USR04',
            'USR10',
            'USR12',
            'USR21',
            'USR22',
            'USR40',
            'USR41',
            'USR_CUST',
            'AGR_1251',
            'AGR_USERS',
            'AGR_AGRS',
            // role -> generated profile and role change times: opened only by the role-matrix
            // triage script (its own server process, MCP_ALLOW_TABLE)
            'AGR_1016',
            'AGR_TIMEB',
            'PRGN_CUST',
            'RFCDES',
            'RSECACTB',
            'RSECTAB',
            'SNCSYSACL',
            'SSF_PSE_D',
        ],
    },
    {
        category: hrData_1.HR_CATEGORY,
        tier: 'minimal',
        action: 'deny',
        why: 'Employee PII, salary, payroll results, medical data',
        names: [
            'PA*',
            'PB9*',
            'PD9*',
            'HRP*',
            'PCL1',
            'PCL2',
            'PCL3',
            'PCL4',
            'PCL5',
            'T526',
        ],
    },
    {
        category: 'Tax / Government IDs',
        tier: 'minimal',
        action: 'deny',
        why: 'Tax IDs, VAT registrations, national IDs',
        names: [
            'DFKKBPTAXNUM',
            'TFKTAXNUMTYPE',
            'J_1BTXIC3',
            'J_1BNFDOC',
            'KNAS',
            'LFAS',
            'BUT0TX',
        ],
    },
    {
        category: 'Protected Business Data',
        tier: 'standard',
        action: 'ask',
        why: 'Transactional data with linked customer/vendor PII; allow only with user-authorized scope and anonymization',
        names: [
            'VBRK',
            'VBRP',
            'VBAK',
            'VBAP',
            'VBPA',
            'EKKO',
            'EKPO',
            'BKPF',
            'BSEG',
            'ACDOCA',
            'FAGLFLEXA',
            'FAGLFLEXT',
            'CDHDR',
            'CDPOS',
            'STXH',
            'STXL',
        ],
    },
    {
        category: 'Audit / Security Logs',
        tier: 'strict',
        action: 'deny',
        why: 'May contain PII in message vars, user activity traces',
        names: [
            'BALDAT',
            'BALHDR',
            'SLG1',
            'SLGD',
            'RSAU_BUF_DATA',
            'SNAP',
            'SMONI',
            'SWNCMONI',
            'SWNCT*',
            'STAD',
            'STATTRACE',
            'DBTABLOG',
        ],
    },
    {
        category: 'Communication & Workflow',
        tier: 'strict',
        action: 'deny',
        why: 'Mail body, workflow context, broadcast records',
        names: [
            'SOOD',
            'SOC3',
            'SOST',
            'SOFM',
            'SWWWIHEAD',
            'SWWCONT',
            'SWWLOGHIST',
            'BCST_SR',
            'BCST_CAM',
        ],
    },
];
const COMPILED = RAW.map((e) => {
    const exact = new Set();
    const patterns = [];
    for (const raw of e.names) {
        const upper = raw.toUpperCase();
        if (upper.includes('*')) {
            patterns.push(new RegExp(`^${upper.replace(/\*/g, '[A-Z0-9_]*')}$`));
        }
        else {
            exact.add(upper);
        }
    }
    return {
        category: e.category,
        tier: e.tier,
        action: e.action,
        why: e.why,
        exact,
        patterns,
    };
});
function readProfile() {
    const raw = (process.env.MCP_BLOCKLIST_PROFILE || '').toLowerCase().trim();
    if (raw === 'off' ||
        raw === 'minimal' ||
        raw === 'standard' ||
        raw === 'strict') {
        return raw;
    }
    return 'standard';
}
function readSetEnv(name) {
    const out = new Set();
    const raw = process.env[name];
    if (!raw)
        return out;
    for (const tok of raw.split(/[,\s]+/)) {
        const t = tok.trim().toUpperCase();
        if (t)
            out.add(t);
    }
    return out;
}
function readExtendPatterns() {
    const exact = new Set();
    const patterns = [];
    for (const t of readSetEnv('MCP_BLOCKLIST_EXTEND')) {
        if (t.includes('*'))
            patterns.push(new RegExp(`^${t.replace(/\*/g, '[A-Z0-9_]*')}$`));
        else
            exact.add(t);
    }
    return { exact, patterns };
}
/**
 * True when a SELECT returns only counts over non-personal fields. Allowed projection
 * items: COUNT(*), COUNT([DISTINCT] col) — col a plain, non-personal field. MIN / MAX
 * return a real value (MAX(STCD1) is a tax number), AVG and SUM of a narrow WHERE are one
 * person's value (SUM(BET01) of one row is a salary), so none of them qualify. The WHERE
 * clause may name non-personal fields only: COUNT(*) … WHERE <personal field> = 'x' would be
 * an existence probe for one person.
 *
 * Rejects: subqueries, UNION / INTERSECT / EXCEPT, JOIN, GROUP BY / HAVING (grouping
 * keys come back), any personal field anywhere in the statement.
 * Shape only — whether the blocklist may be skipped is decided by aggregateExempt().
 */
function isAggregateOnly(sql) {
    // literals out first: their contents are data, not field names
    const norm = sql
        .replace(/'(?:[^']|'')*'/g, "'L'")
        .replace(/\s+/g, ' ')
        .trim();
    if (/\b(UNION|INTERSECT|EXCEPT|JOIN|GROUP\s+BY|HAVING)\b/i.test(norm))
        return false;
    if (/\(\s*SELECT\b/i.test(norm))
        return false;
    const m = norm.match(/^SELECT\s+(.+?)\s+FROM\s+(.*)$/i);
    if (!m)
        return false;
    const projection = m[1];
    const items = splitTopLevel(projection, ',');
    if (items.length === 0)
        return false;
    const aggRe = /^(?:COUNT\s*\(\s*\*\s*\)|COUNT\s*\(\s*(?:DISTINCT\s+)?([A-Z0-9_./~]+)\s*\))(?:\s+AS\s+[A-Z0-9_]+)?$/i;
    for (const item of items) {
        const a = item.trim().match(aggRe);
        if (!a)
            return false;
        const col = a[1];
        if (col && (0, personalMask_1.isPersonalField)(col.split('~').pop() ?? col))
            return false;
    }
    // every field the rest of the statement names must be non-personal
    const rest = m[2];
    const where = rest.match(/\bWHERE\b(.*)$/i)?.[1] ?? '';
    for (const tok of where.match(/[A-Z_][A-Z0-9_/~]*/gi) ?? []) {
        if (WHERE_WORDS.has(tok.toUpperCase()))
            continue;
        if ((0, personalMask_1.isPersonalField)(tok.split('~').pop() ?? tok))
            return false;
    }
    return true;
}
/**
 * Credential, security and HR tables: a count with a WHERE on them is an oracle (a
 * password-hash prefix, one person's record), so they never skip the blocklist.
 */
const NEVER_EXEMPT = [
    /^USR\d\d/,
    /^USH\d\d/,
    /^UST\d\d/,
    /^USRACL/,
    /^RSECTAB$/,
    /^RSECACTB$/,
    /^RSECSTORE/,
    /^RFCDES$/,
    /^SSF_PSE/,
    /^PA\d{4}$/,
    /^PB\d{4}$/,
    /^HRP\d{4}$/,
    /^PCL\d$/,
    /^AGR_/,
];
/**
 * Whether a GetSqlQuery may skip the blocklist: an aggregate-only shape (isAggregateOnly),
 * no credential / security / HR table, and every blocklist hit an "ask" one — a "deny"
 * table always goes through the normal check.
 */
function aggregateExempt(sql, tables) {
    if (!isAggregateOnly(sql))
        return false;
    const upper = tables.map((t) => String(t).trim().toUpperCase());
    if (upper.some((t) => NEVER_EXEMPT.some((re) => re.test(t))))
        return false;
    return checkTables(upper).every((hit) => hit.action === 'ask');
}
/** Words of a simple WHERE clause that are not field names. */
const WHERE_WORDS = new Set([
    'AND',
    'OR',
    'NOT',
    'IN',
    'BETWEEN',
    'LIKE',
    'IS',
    'NULL',
    'INITIAL',
    'ESCAPE',
    'EQ',
    'NE',
    'LT',
    'GT',
    'LE',
    'GE',
    'L',
    'UP',
    'TO',
    'ROWS',
    'ORDER',
    'BY',
    'ASCENDING',
    'DESCENDING',
    'ASC',
    'DESC',
    'PRIMARY',
    'KEY',
    'CLIENT',
    'SPECIFIED',
]);
function splitTopLevel(s, sep) {
    const out = [];
    let depth = 0;
    let buf = '';
    for (const ch of s) {
        if (ch === '(')
            depth++;
        else if (ch === ')')
            depth--;
        if (ch === sep && depth === 0) {
            out.push(buf);
            buf = '';
        }
        else {
            buf += ch;
        }
    }
    if (buf.trim())
        out.push(buf);
    return out;
}
/** Keywords that end a FROM clause (at the FROM's own bracket depth). */
const FROM_END_RE = /^(?:WHERE|GROUP|ORDER|HAVING|UNION|EXCEPT|INTERSECT|INTO|APPENDING|UP|FIELDS|FOR|OFFSET|LIMIT|BYPASSING|CLIENT|USING|WITH)$/i;
/**
 * Extract candidate table names from a freestyle SQL string.
 * Every name of every FROM clause counts, not only the first: `FROM a`,
 * `JOIN b`, the old comma join `FROM a, b` / `FROM a AS x, b y` and
 * bracketed sources `FROM ( a ), b`. Over-collecting is safe here — a
 * name that is not a table never matches the blocklist. The first FROM
 * name comes first (callers use it as the output name).
 */
function extractTablesFromSql(sql) {
    const out = new Set();
    const tokens = String(sql ?? '').match(/[A-Za-z0-9_/~]+|\(|\)|,|'(?:[^']|'')*'|\S/g) ?? [];
    const isName = (t) => !!t && /^[A-Za-z0-9_/]+$/.test(t) && !/^SELECT$/i.test(t);
    /** first name at i, skipping opening brackets */
    const nameAt = (i) => {
        let j = i;
        while (tokens[j] === '(')
            j++;
        return isName(tokens[j]) ? tokens[j].toUpperCase() : undefined;
    };
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (/^JOIN$/i.test(t)) {
            const n = nameAt(i + 1);
            if (n)
                out.add(n);
            continue;
        }
        if (!/^FROM$/i.test(t))
            continue;
        const first = nameAt(i + 1);
        if (first)
            out.add(first);
        // Walk the FROM clause: a top-level comma starts another source.
        let depth = 0;
        for (let j = i + 1; j < tokens.length; j++) {
            const u = tokens[j];
            if (u === '(')
                depth++;
            else if (u === ')') {
                if (depth === 0)
                    break; // end of a sub-query's FROM
                depth--;
            }
            else if (depth === 0 && FROM_END_RE.test(u))
                break;
            else if (u === ',' && depth === 0) {
                const n = nameAt(j + 1);
                if (n)
                    out.add(n);
            }
            // a nested sub-query's own FROM is handled by the outer loop
        }
    }
    return [...out];
}
function matchOne(name, profile) {
    const upper = name.toUpperCase();
    const hrOpen = (0, hrData_1.hrDataAllowed)();
    if (!hrOpen && (0, hrData_1.isHrTable)(upper))
        return {
            table: upper,
            category: hrData_1.HR_CATEGORY,
            tier: 'minimal',
            action: 'deny',
            why: 'Employee data; the user opens it with the profile setting MCP_HR_DATA=allow',
        };
    if (profile === 'off')
        return null;
    const maxTier = TIER_ORDER[profile];
    for (const e of COMPILED) {
        if (TIER_ORDER[e.tier] > maxTier)
            continue;
        if (hrOpen && e.category === hrData_1.HR_CATEGORY)
            continue;
        if (e.exact.has(upper) || e.patterns.some((p) => p.test(upper))) {
            return {
                table: upper,
                category: e.category,
                tier: e.tier,
                action: e.action,
                why: e.why,
            };
        }
    }
    return null;
}
/**
 * Check a list of candidate table names against the active blocklist.
 * Whitelisted entries (`MCP_ALLOW_TABLE`) are removed from the result and
 * logged to stderr for audit.
 */
function checkTables(names) {
    const profile = readProfile();
    const allow = readSetEnv('MCP_ALLOW_TABLE');
    const extend = readExtendPatterns();
    const hits = [];
    const seen = new Set();
    for (const raw of names) {
        const upper = raw.toUpperCase();
        if (seen.has(upper))
            continue;
        seen.add(upper);
        if (allow.has(upper)) {
            process.stderr.write(`[mcp-abap-adt][blocklist] AUDIT: MCP_ALLOW_TABLE bypass for ${upper}\n`);
            continue;
        }
        let m = matchOne(upper, profile);
        if (!m && profile !== 'off') {
            if (extend.exact.has(upper) ||
                extend.patterns.some((p) => p.test(upper))) {
                m = {
                    table: upper,
                    category: 'User-extended blocklist',
                    tier: 'minimal',
                    action: 'deny',
                    why: 'Listed in MCP_BLOCKLIST_EXTEND',
                };
            }
        }
        if (m)
            hits.push(m);
    }
    return hits;
}
/**
 * Build a human-readable refusal message for a set of blocklist hits.
 */
function formatRefusal(hits, profile = readProfile()) {
    const lines = hits
        .map((h) => `  - ${h.table} — ${h.category} (${h.action}): ${h.why}`)
        .join('\n');
    return (`mcp-abap-adt blocklist (profile: ${profile}) — row extraction refused:\n${lines}\n\n` +
        `Schema metadata is allowed (GetTable / GetStructure / GetView / GetDataElement / GetDomain). ` +
        `For row data, use a released CDS view that masks PII, anonymized test data, or COUNT/SUM aggregates. ` +
        `For an audited one-off bypass set MCP_ALLOW_TABLE=<NAME[,NAME...]> in the server environment.`);
}
/**
 * Build a user-confirmation prompt for 'ask'-tier hits. The caller is
 * expected to surface this to the user and re-invoke the tool with
 * `acknowledge_risk: true` once the user has authorized the extraction.
 */
function formatAskPrompt(hits, profile = readProfile()) {
    const lines = hits
        .map((h) => `  - ${h.table} — ${h.category}: ${h.why}`)
        .join('\n');
    return (`mcp-abap-adt blocklist (profile: ${profile}) — user confirmation required for row extraction:\n${lines}\n\n` +
        `These tables contain sensitive business data. If the user has authorized this extraction, ` +
        `re-invoke the tool with \`acknowledge_risk: true\` to proceed. ` +
        `The approval will be logged to stderr for audit. ` +
        `Prefer a released CDS view that masks PII, anonymized test data, or COUNT/SUM aggregates when possible.`);
}
/**
 * Partition hits by action. 'deny' hits are hard-blocked; 'ask' hits may
 * be bypassed with an explicit user acknowledgement (`acknowledge_risk`).
 */
function partitionHits(hits) {
    const deny = [];
    const ask = [];
    for (const h of hits) {
        if (h.action === 'ask')
            ask.push(h);
        else
            deny.push(h);
    }
    return { deny, ask };
}
/**
 * Evaluate blocklist hits against a user-provided acknowledgement flag.
 * Returns one of:
 *   - { kind: 'pass' }             — no hits, or ask-only + acknowledged
 *   - { kind: 'deny',    message } — contains a 'deny' hit (hard block)
 *   - { kind: 'ask',     message } — contains 'ask' hits and not acknowledged
 *   - { kind: 'approved', tables } — ask-only AND acknowledged (caller must audit-log)
 */
function evaluateHits(hits, acknowledgeRisk, profile = readProfile()) {
    if (hits.length === 0)
        return { kind: 'pass' };
    const { deny, ask } = partitionHits(hits);
    if (deny.length > 0) {
        return { kind: 'deny', message: formatRefusal(hits, profile) };
    }
    if (!acknowledgeRisk) {
        return { kind: 'ask', message: formatAskPrompt(ask, profile) };
    }
    return { kind: 'approved', tables: ask.map((h) => h.table) };
}
function activeProfile() {
    return readProfile();
}
//# sourceMappingURL=tableBlocklist.js.map
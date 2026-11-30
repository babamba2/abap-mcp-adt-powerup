"use strict";
/**
 * Message class (SE91) XML of ADT: /sap/bc/adt/messageclass/<name>,
 * content type application/vnd.sap.adt.mc.messageclass+xml. Measured on S/4HANA (2026-11-27):
 *   <mc:messageClass adtcore:name="ZTEST_MSAG" adtcore:masterLanguage="EN" …>
 *     <atom:link …/> <adtcore:packageRef adtcore:name="ZTEST_PKG" …/>
 *     <mc:messages mc:msgno="000" mc:msgtext="…" mc:selfexplainatory="true" mc:documented="false" …>
 *       <atom:link …/>
 *     </mc:messages>
 *   </mc:messageClass>
 * Pure string work (no SAP), so the merge is unit-tested.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MESSAGE_TEXT_MAX = exports.MESSAGE_CLASS_CONTENT_TYPE = void 0;
exports.escapeXml = escapeXml;
exports.parseMessageClass = parseMessageClass;
exports.normalizeMessageNumber = normalizeMessageNumber;
exports.validateMessageChanges = validateMessageChanges;
exports.applyMessageChanges = applyMessageChanges;
exports.MESSAGE_CLASS_CONTENT_TYPE = 'application/vnd.sap.adt.mc.messageclass+xml';
/** Longest message text (T100-TEXT is CHAR 73). */
exports.MESSAGE_TEXT_MAX = 73;
/** XML attribute value of an attribute in a tag, unescaped ('' when missing). */
function attr(tag, name) {
    const m = new RegExp(`\\s${name.replace(':', '\\:')}="([^"]*)"`).exec(tag);
    return m ? unescapeXml(m[1]) : '';
}
function escapeXml(s) {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}
function unescapeXml(s) {
    return s
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
        .replace(/&amp;/g, '&');
}
/** Opening tags of the mc:messages elements, in document order. */
function messageTags(xml) {
    return [...xml.matchAll(/<mc:messages\b[^>]*>/g)].map((m) => m[0]);
}
/**
 * Parses the message class XML.
 * @param xml response of GET /sap/bc/adt/messageclass/<name>
 */
function parseMessageClass(xml) {
    const root = /<mc:messageClass\b[^>]*>/.exec(xml)?.[0] ?? '';
    const pkg = /<adtcore:packageRef\b[^>]*>/.exec(xml)?.[0] ?? '';
    return {
        name: attr(root, 'adtcore:name'),
        description: attr(root, 'adtcore:description'),
        packageName: attr(pkg, 'adtcore:name'),
        masterLanguage: attr(root, 'adtcore:masterLanguage'),
        messages: messageTags(xml).map((tag) => ({
            number: attr(tag, 'mc:msgno'),
            text: attr(tag, 'mc:msgtext'),
            selfExplanatory: attr(tag, 'mc:selfexplainatory') === 'true',
            documented: attr(tag, 'mc:documented') === 'true',
        })),
    };
}
/** Normalizes a message number to three digits ("1" → "001"); null when it is not 0-999. */
function normalizeMessageNumber(n) {
    const s = String(n).trim();
    if (!/^\d{1,3}$/.test(s))
        return null;
    return s.padStart(3, '0');
}
/**
 * Checks the requested changes before anything is locked.
 * @returns error texts (empty = fine)
 */
function validateMessageChanges(upserts, deletes) {
    const errors = [];
    const seen = new Set();
    for (const u of upserts) {
        const nr = normalizeMessageNumber(u.number);
        if (!nr)
            errors.push(`message number "${u.number}" is not 000-999`);
        else if (seen.has(nr))
            errors.push(`message ${nr} is given twice`);
        else
            seen.add(nr);
        if (typeof u.text !== 'string' || !u.text.trim())
            errors.push(`message ${u.number}: text is empty`);
        else if ([...u.text].length > exports.MESSAGE_TEXT_MAX)
            errors.push(`message ${u.number}: text is ${[...u.text].length} characters, at most ${exports.MESSAGE_TEXT_MAX}`);
    }
    for (const d of deletes) {
        const nr = normalizeMessageNumber(d);
        if (!nr)
            errors.push(`delete number "${d}" is not 000-999`);
        else if (seen.has(nr))
            errors.push(`message ${nr} is both changed and deleted`);
    }
    return errors;
}
/**
 * The message class XML to PUT: the root element and the package reference as read, then every message
 * after the changes (sorted by number) as a plain mc:messages element. Links of the read are dropped
 * (the server builds them). Unchanged messages keep their flags.
 * @param xml the current XML (GET)
 * @param upserts messages to add or change
 * @param deletes message numbers to remove
 * @returns new XML plus what changed
 */
function applyMessageChanges(xml, upserts, deletes) {
    const info = parseMessageClass(xml);
    const byNr = new Map(info.messages.map((m) => [m.number, { ...m }]));
    const added = [];
    const changed = [];
    const deleted = [];
    const missing = [];
    for (const d of deletes) {
        const nr = normalizeMessageNumber(d);
        if (!nr)
            continue;
        if (byNr.delete(nr))
            deleted.push(nr);
        else
            missing.push(nr);
    }
    for (const u of upserts) {
        const nr = normalizeMessageNumber(u.number);
        if (!nr)
            continue;
        const prev = byNr.get(nr);
        const selfExplanatory = u.self_explanatory ?? prev?.selfExplanatory ?? true;
        if (prev) {
            if (prev.text !== u.text || prev.selfExplanatory !== selfExplanatory)
                changed.push(nr);
            byNr.set(nr, { ...prev, text: u.text, selfExplanatory });
        }
        else {
            added.push(nr);
            byNr.set(nr, {
                number: nr,
                text: u.text,
                selfExplanatory,
                documented: false,
            });
        }
    }
    const root = /<mc:messageClass\b[^>]*>/.exec(xml)?.[0];
    if (!root)
        throw new Error('Not a message class document (no mc:messageClass element)');
    const pkg = /<adtcore:packageRef\b[^>]*\/>/.exec(xml)?.[0] ?? '';
    const messages = [...byNr.values()]
        .sort((a, b) => a.number.localeCompare(b.number))
        .map((m) => `<mc:messages mc:msgno="${m.number}" mc:msgtext="${escapeXml(m.text)}" mc:selfexplainatory="${m.selfExplanatory}" mc:documented="${m.documented}"/>`)
        .join('');
    const head = /^<\?xml[^>]*\?>/.exec(xml)?.[0] ??
        '<?xml version="1.0" encoding="utf-8"?>';
    return {
        xml: `${head}${root}${pkg}${messages}</mc:messageClass>`,
        added,
        changed,
        deleted,
        missing,
    };
}
//# sourceMappingURL=messageClassXml.js.map
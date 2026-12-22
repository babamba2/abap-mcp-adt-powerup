"use strict";
/**
 * Tier-based readonly enforcement for MCP tool calls.
 *
 * This is the server-side layer of the two-layer defense described in
 * docs/architecture: a client-side PreToolUse hook (sc4sap plugin) rejects
 * calls quickly and explains the reason; this guard is the uncircumventable
 * last line of defense that fires even when the hook is missing, disabled,
 * or never installed.
 *
 * Block matrix (Strict policy, see sc4sap multi-profile-design.md §4):
 *
 *   Tool family                                DEV   QA   PRD
 *   Create* / Update* / Delete*                 ✓    ✗    ✗
 *   CreateTransport                             ✓    ✗    ✗   (subset of Create*)
 *   CreateProgramVariant                        ✓    ✓    ✗   (test input values, no object; SAP
 *                                                   also refuses a production client)
 *   Patch* / Write* / Activate*                 ✓    ✗    ✗
 *   RunUnitTest                                 ✓    ✓    ✗
 *   RuntimeRunProgramWithProfiling              ✓    ✗    ✗
 *   RuntimeRunClassWithProfiling                ✓    ✗    ✗
 *   RunClass (console class run)                ✓    ✗    ✗
 *   RuntimeCreateProfilerTraceParameters        ✓    ✗    ✗
 *   RenderSmartForm / RenderAdobeForm           ✓    ✗    ✗   (run the form's code)
 *   GetStandardText                             ✓    ✗    ✗   (free text by name)
 *   RuntimeAnalyze* / RuntimeGet* / List*       ✓    ✓    ✓
 *   Get* / Read* / Search*                      ✓    ✓    ✓
 *   PreviewBusinessAction / ExecuteBusinessAction ✓  ✓    ✗   (business writes; SAP
 *                                                   also refuses a production client)
 *
 * Known unguarded vector (deliberately NOT blocked, tracked separately):
 * `RuntimeCallDispatch` invokes an arbitrary ZMCP_ADT_DISPATCH action. The
 * action name is a runtime argument, so a write action (SSF_UPLOAD, …) is
 * indistinguishable from a read one (SSF_EXISTS, CUA_FETCH, …) at this layer,
 * which only sees the tool name.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkToolAllowed = checkToolAllowed;
exports.guardTool = guardTool;
const types_js_1 = require("@modelcontextprotocol/sdk/types.js");
const profile_1 = require("./profile");
/**
 * Prefixes that indicate a mutating operation on SAP.
 *
 * `Patch`, `Write` and `Activate` match exactly one registered tool each today
 * (`PatchGuiStatus`, `WriteTextElementsBulk`, `ActivateObjects`); they are
 * prefixes rather than literals so a future sibling is covered the day it
 * ships. `Create` matches by `startsWith`, so `RuntimeCreate…` is not caught
 * here and stays in RUNTIME_EXECUTION_TOOLS below.
 */
const MUTATION_PREFIXES = [
    'Create',
    'Update',
    'Delete',
    'Patch',
    'Write',
    'Activate',
];
/** Tools that execute ABAP code and may have state-changing side effects. */
const RUNTIME_EXECUTION_TOOLS = new Set([
    'RunUnitTest',
    'RuntimeRunProgramWithProfiling',
    'RuntimeRunClassWithProfiling',
    // Runs a console class (IF_OO_ADT_CLASSRUN) and returns its output — executes code like the runs above.
    'RunClass',
    // Configures a server-side profiler trace. Grouped with the runs it sets up,
    // which are already blocked on QA/PRD — so no usable capability is lost.
    'RuntimeCreateProfilerTraceParameters',
    // Run a form's generated function module (its context / initialization code
    // may read the database) — only on development systems.
    'RenderSmartForm',
    'RenderAdobeForm',
]);
/**
 * Business-action tools that change business data in SAP (ZMCP_BIZ_EXECUTE
 * PREVIEW / EXECUTE). Allowed on DEV and QA (test documents), never on PRD.
 */
const BUSINESS_WRITE_TOOLS = new Set([
    'PreviewBusinessAction',
    'ExecuteBusinessAction',
]);
/**
 * Read tools that stay on development systems: they read free text by name
 * (SO10 standard texts can carry business wording).
 */
const DEV_ONLY_READ_TOOLS = new Set(['GetStandardText']);
/** Tools that are allowed on QA despite being in RUNTIME_EXECUTION_TOOLS. */
const QA_RUNTIME_ALLOWLIST = new Set(['RunUnitTest']);
/**
 * Mutations allowed on QA: a selection screen variant is test input, no repository object or customizing.
 */
const QA_MUTATION_ALLOWLIST = new Set([
    'CreateProgramVariant',
]);
function isMutation(toolName) {
    return MUTATION_PREFIXES.some((p) => toolName.startsWith(p));
}
/**
 * Returns `null` if the tool is allowed on the given tier, else a short reason
 * string that explains why it is blocked.
 */
function checkToolAllowed(toolName, tier) {
    if (tier === 'DEV')
        return null;
    if (BUSINESS_WRITE_TOOLS.has(toolName)) {
        return tier === 'PRD'
            ? `${toolName} changes business data and is blocked on PRD profiles.`
            : null;
    }
    if (tier === 'QA' && QA_MUTATION_ALLOWLIST.has(toolName))
        return null;
    if (isMutation(toolName)) {
        return `${toolName} mutates SAP objects; only DEV profiles may mutate.`;
    }
    if (DEV_ONLY_READ_TOOLS.has(toolName)) {
        return `${toolName} reads free text by name and is allowed on DEV profiles only.`;
    }
    if (RUNTIME_EXECUTION_TOOLS.has(toolName)) {
        if (tier === 'QA' && QA_RUNTIME_ALLOWLIST.has(toolName)) {
            return null;
        }
        return `${toolName} executes ABAP code on the server and is blocked on ${tier} profiles.`;
    }
    return null;
}
/**
 * Throws an `McpError` if the named tool is not allowed on the currently
 * active profile's tier. Called by the registration wrapper in
 * BaseHandlerGroup so every tool is guarded from a single chokepoint.
 */
function guardTool(toolName) {
    // `ReloadProfile` must always be allowed — it is how the user escapes the
    // readonly state by switching back to a DEV profile. It does not touch SAP.
    if (toolName === 'ReloadProfile')
        return;
    const tier = (0, profile_1.getActiveTier)();
    const reason = checkToolAllowed(toolName, tier);
    if (!reason)
        return;
    const alias = (0, profile_1.getActiveAlias)() ?? '(legacy)';
    throw new types_js_1.McpError(types_js_1.ErrorCode.MethodNotFound, `ERR_READONLY_TIER: ${reason} Active profile: ${alias} (tier=${tier}). ` +
        'Switch to a DEV profile via sap-option to perform this operation.');
}
//# sourceMappingURL=readonlyGuard.js.map
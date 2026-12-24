"use strict";
/**
 * Keeps an ADT connection stateful while it holds an object lock.
 *
 * An ADT lock lives in the ABAP session that took it. The client library asks
 * for a stateful session for the LOCK request only and goes back to stateless
 * right after it, so the PUT leaves without `x-sap-adt-sessiontype: stateful`.
 * Whether the lock survives that is up to the SAP system: where such a request
 * is handled as stateless, SAP closes the session, the lock is gone and the
 * PUT fails with 423 "Resource ... is not locked (invalid lock handle)".
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.holdSessionWhileLocked = holdSessionWhileLocked;
/** Connections that are handled already. */
const prepared = new WeakSet();
/** Object path of a request, without query; LOCK and UNLOCK may differ in case. */
function objectPath(url) {
    return url.split('?')[0].toLowerCase();
}
/**
 * Makes a connection wait with a switch to stateless until its locks are
 * released (UNLOCK sent, or the locked object deleted). The connection itself
 * is changed, not wrapped: the client library replaces `makeAdtRequest` on it
 * too, and handlers also send requests over it directly.
 *
 * @param connection ADT connection of the current tool call; a second call
 *   with the same connection does nothing
 */
function holdSessionWhileLocked(connection) {
    if (prepared.has(connection))
        return;
    prepared.add(connection);
    const send = connection.makeAdtRequest.bind(connection);
    const applySessionType = connection.setSessionType.bind(connection);
    const locked = new Set();
    let statelessPending = false;
    const release = (path) => {
        if (!locked.delete(path) || locked.size > 0 || !statelessPending)
            return;
        statelessPending = false;
        applySessionType('stateless');
    };
    connection.setSessionType = (type) => {
        statelessPending = type === 'stateless' && locked.size > 0;
        if (!statelessPending)
            applySessionType(type);
    };
    connection.makeAdtRequest = async (options) => {
        const url = String(options.url ?? '');
        const path = objectPath(url);
        if (/[?&]_action=UNLOCK\b/i.test(url)) {
            try {
                return await send(options);
            }
            finally {
                // a failed UNLOCK is not repeated, so the session is let go either way
                release(path);
            }
        }
        const response = await send(options);
        if (/[?&]_action=LOCK\b/i.test(url))
            locked.add(path);
        else if (options.method?.toUpperCase() === 'DELETE')
            release(path);
        return response;
    };
}
//# sourceMappingURL=lockSession.js.map
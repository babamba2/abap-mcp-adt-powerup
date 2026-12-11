/**
 * Source backend selector and ADT block.
 *
 * SAP_SOURCE_BACKEND = 'adt' (default) | 'odata'. In odata mode no request to
 * /sap/bc/adt may leave the process. The block is installed on the connection
 * classes themselves, so it covers every connection whoever creates it:
 * makeAdtRequest, fetchCsrfToken and the axios instance (all HTTP traffic of
 * a connection) are refused, and connect() (discovery + CSRF) does nothing.
 *
 * The value is read on every call, so ReloadProfile takes effect at once.
 * There is no automatic fallback in either direction.
 *
 * Keep this module free of other lib imports: lib/utils.ts imports it.
 */

import * as connectionLib from '@babamba2/mcp-abap-connection';

export type SourceBackend = 'adt' | 'odata';

const SETTING = 'SAP_SOURCE_BACKEND';

function rawValue(): string {
  return (process.env[SETTING] ?? '').trim().toLowerCase();
}

export function getSourceBackend(): SourceBackend {
  const v = rawValue();
  if (v === '' || v === 'adt') return 'adt';
  if (v === 'odata') return 'odata';
  throw new Error(
    `${SETTING} must be 'adt' | 'odata' (got '${v}'). Default is 'adt'. ` +
      'Set it in the profile settings.',
  );
}

/** False for 'odata' and for an invalid value (fail closed, never throws). */
export function isAdtAllowed(): boolean {
  const v = rawValue();
  return v === '' || v === 'adt';
}

function blockedKind(url: unknown): 'ADT' | 'SOAP RFC' | undefined {
  let path = String(url ?? '');
  try {
    path = new URL(path, 'http://local').pathname;
    path = decodeURIComponent(path);
  } catch {
    // keep what could be parsed
  }
  path = path.replace(/\/{2,}/g, '/').toLowerCase();
  if (path.includes('/sap/bc/adt')) return 'ADT';
  if (path.includes('/sap/bc/soap')) return 'SOAP RFC';
  return undefined;
}

/** Throws on an ADT or SOAP RFC URL when the source backend is not 'adt'. */
export function assertAdtRequestAllowed(url: unknown): void {
  if (isAdtAllowed()) return;
  const kind = blockedKind(url);
  if (!kind) return;
  getSourceBackend(); // an invalid value reports itself
  throw new Error(
    `${SETTING}=odata: ${kind} request blocked (${String(url)}). ` +
      `This tool needs ${kind}, which this profile does not allow. ` +
      `There is no automatic fallback; only the ${SETTING} setting of the profile changes this.`,
  );
}

const PATCHED = Symbol.for('mcp-abap-adt.adtBlock');

type Method = (this: any, ...args: any[]) => any;

function wrap(
  proto: any,
  name: string,
  make: (original: Method) => Method,
): void {
  if (!Object.hasOwn(proto, name)) return;
  const original = proto[name];
  if (typeof original !== 'function' || original[PATCHED]) return;
  const wrapped: any = make(original);
  wrapped[PATCHED] = true;
  proto[name] = wrapped;
}

const guardedInstances = new WeakSet<object>();

function installAdtBlock(): void {
  const lib = connectionLib as any;
  for (const cls of [
    lib.BaseAbapConnection,
    lib.JwtAbapConnection,
    lib.SamlAbapConnection,
    lib.RfcAbapConnection,
  ]) {
    // each class and the shared abstract class above it (absent in a mock)
    let proto = cls?.prototype;
    while (proto && proto !== Object.prototype) {
      wrap(
        proto,
        'connect',
        (original) =>
          async function (...args) {
            if (!isAdtAllowed()) return;
            return original.apply(this, args);
          },
      );
      wrap(
        proto,
        'makeAdtRequest',
        (original) =>
          async function (...args) {
            assertAdtRequestAllowed(args[0]?.url);
            return original.apply(this, args);
          },
      );
      wrap(
        proto,
        'fetchCsrfToken',
        (original) =>
          async function (...args) {
            // whatever URL it is given, it fetches from ADT discovery
            assertAdtRequestAllowed('/sap/bc/adt/discovery');
            return original.apply(this, args);
          },
      );
      wrap(
        proto,
        'getAxiosInstance',
        (original) =>
          function (...args) {
            const instance = original.apply(this, args);
            if (instance?.interceptors && !guardedInstances.has(instance)) {
              guardedInstances.add(instance);
              instance.interceptors.request.use((config: any) => {
                assertAdtRequestAllowed(config.url);
                return config;
              });
            }
            return instance;
          },
      );
      proto = Object.getPrototypeOf(proto);
    }
  }
}

installAdtBlock();

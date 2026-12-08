/**
 * The ZMCP_ADT_UTILS route of the transport tools: dispatcher action CTS_MANAGE → FM ZMCP_CTS_MANAGE
 * (companion ABAP: sc4sap/abap/zmcp_cts_manage.abap). Used where ADT cannot create or change a request
 * (BASIS < 7.50: the /sap/bc/cts/transportrequests endpoint has no create). Pure helpers, unit-tested.
 *
 * Scope: create a request, record objects on it, change description / target / owner.
 * No release, no delete, no task handling — by design.
 */

export const CTS_MANAGE_ACTION = 'CTS_MANAGE';

export const CTS_MANAGE_INSTALL_HINT =
  'The ZMCP_ADT_UTILS route of the transport tools is not installed on this system: it needs FM ZMCP_CTS_MANAGE ' +
  '(function group ZMCP_ADT_UTILS) and the CTS_MANAGE branch in ZMCP_ADT_DISPATCH. ' +
  'Sources and install steps: sc4sap/abap/README.md (zmcp_cts_manage.abap).';

/** ADT answer of a legacy system (BASIS < 7.50) to a create call. */
export function isCreateUnsupportedOnLegacy(message: string): boolean {
  return /not supported on legacy SAP systems/i.test(message);
}

/** True when the error says the SAP side of CTS_MANAGE is missing (old dispatcher or no FM). */
export function isCtsManageMissing(message: string): boolean {
  return (
    /Unknown action:\s*CTS_MANAGE/i.test(message) ||
    /ZMCP_CTS_MANAGE[\s\S]*(not found|does not exist|FU_NOT_FOUND)/i.test(
      message,
    ) ||
    /FU_NOT_FOUND[\s\S]*ZMCP_CTS_MANAGE/i.test(message)
  );
}

export interface CtsCreateParams {
  action: 'CREATE';
  type: 'workbench' | 'customizing';
  description: string;
  target: string;
}

export interface CtsAddObjectParams {
  action: 'ADD_OBJECT';
  request: string;
  objects: { pgmid: string; object: string; obj_name: string }[];
}

export interface CtsChangeParams {
  action: 'CHANGE';
  request: string;
  description: string;
  target: string;
  owner: string;
}

export function ctsCreateParams(args: {
  transport_type?: string;
  description: string;
  target_system?: string;
}): CtsCreateParams {
  return {
    action: 'CREATE',
    type: args.transport_type === 'customizing' ? 'customizing' : 'workbench',
    description: args.description.trim(),
    // 'LOCAL' is the ADT tool's word for "no target"; the FM reads an empty target as a local request
    target:
      normalizeTarget(args.target_system) === 'LOCAL'
        ? ''
        : normalizeTarget(args.target_system),
  };
}

export function ctsAddObjectParams(
  request: string,
  objects: { pgmid?: string; object: string; obj_name: string }[],
): CtsAddObjectParams {
  return {
    action: 'ADD_OBJECT',
    request: request.trim().toUpperCase(),
    objects: objects.map((o) => ({
      pgmid: (o.pgmid ?? 'R3TR').trim().toUpperCase(),
      object: o.object.trim().toUpperCase(),
      obj_name: o.obj_name.trim().toUpperCase(),
    })),
  };
}

/**
 * Fields left out stay as they are in SAP. `target` '-' (or 'LOCAL') clears the target.
 */
export function ctsChangeParams(args: {
  request: string;
  description?: string;
  target_system?: string;
  owner?: string;
}): CtsChangeParams {
  const target = normalizeTarget(args.target_system);
  return {
    action: 'CHANGE',
    request: args.request.trim().toUpperCase(),
    description: (args.description ?? '').trim(),
    target: target === 'LOCAL' ? '-' : target,
    owner: (args.owner ?? '').trim().toUpperCase(),
  };
}

function normalizeTarget(target?: string): string {
  return (target ?? '').trim().toUpperCase();
}

/** Result of ZMCP_CTS_MANAGE as the dispatcher returns it. */
export interface CtsManageResult {
  request?: string;
  task?: string;
  type?: string;
  description?: string;
  target?: string;
  owner?: string;
  client?: string;
  status?: string;
  added?: string[];
  changed?: string[];
}

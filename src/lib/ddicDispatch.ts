/**
 * DDIC on S/4HANA with SAP_SOURCE_BACKEND=odata. ADT is blocked and the S/4
 * gateway service has no Ddic* function imports, so the ECC DDIC function
 * modules are reached through Dispatch (action SOURCE → ZMCP_ADT_SOURCE
 * action DDIC → ZMCP_ADT_DDIC_ROUTE). Same signatures and error behaviour as
 * the odataRfc helpers. adt mode and ECC never come here.
 */

import type { IAbapConnection } from '@babamba2/mcp-abap-adt-interfaces';
import { isAdtAllowed } from './adtBlock';
import { callDispatch, type DdicResult } from './odataRfc';

function isEcc(): boolean {
  return process.env.SAP_VERSION?.toUpperCase() === 'ECC';
}

/** True when DDIC tools must go through ZMCP_ADT_DDIC_* instead of ADT. */
export function usesDdicBridge(): boolean {
  return isEcc() || !isAdtAllowed();
}

/** True for S/4HANA in odata mode: the bridge is reached through Dispatch. */
export function ddicViaDispatch(): boolean {
  return !isEcc() && !isAdtAllowed();
}

async function route(
  connection: IAbapConnection,
  params: Record<string, string>,
  failsFrom: number,
): Promise<DdicResult> {
  const { result: envelope } = await callDispatch(connection, 'SOURCE', {
    action: 'DDIC',
    ...params,
  });
  const label = `ZMCP_ADT_DDIC_ROUTE (${params.fm} ${params.op ?? ''} ${params.name})`;
  // an unreadable answer is never a success
  if (typeof envelope?.subrc !== 'number') {
    throw new Error(
      `${label}: answer without a return code (is ZMCP_ADT_SOURCE up to date?)`,
    );
  }
  const { subrc, message = '' } = envelope;
  if (subrc >= failsFrom) {
    throw new Error(`${label} error (subrc=${subrc}): ${message}`);
  }
  let result: any = {};
  try {
    result = JSON.parse(envelope.result || '{}');
  } catch {
    throw new Error(`${label}: unreadable result`);
  }
  return { subrc, message, result };
}

interface WriteParams {
  name: string;
  devclass?: string;
  transport?: string;
  payload_json?: string;
}

function write(fm: 'TABL' | 'DTEL' | 'DOMA' | 'TTYP') {
  return (
    connection: IAbapConnection,
    action: 'CREATE' | 'UPDATE' | 'DELETE',
    params: WriteParams,
  ) =>
    route(
      connection,
      {
        fm,
        op: action,
        name: params.name,
        devclass: params.devclass ?? '',
        transport: params.transport ?? '',
        payload_json: params.payload_json ?? '',
        // only a caller that sends dd07v replaces the fixed values
        replace_values: params.payload_json?.includes('"dd07v"') ? 'X' : '',
        // DeleteStructure / DeleteTable must only drop their own table class
        expect:
          action === 'DELETE' && params.payload_json
            ? String(JSON.parse(params.payload_json).expect ?? '')
            : '',
      },
      1,
    );
}

function read(fm: 'TABL_READ' | 'DTEL_READ' | 'DOMA_READ') {
  return (
    connection: IAbapConnection,
    params: { name: string; version?: 'A' | 'I' },
  ) =>
    route(
      connection,
      { fm, name: params.name, version: params.version ?? 'A' },
      8,
    );
}

// '-' is off; the ABAP side reads an empty flag as the default (on)
const flag = (value?: boolean) => (value === false ? '-' : 'X');

/** Replacements for the odataRfc DDIC helpers, by export name. */
export const dispatchDdic: Record<string, (...args: any[]) => any> = {
  callDdicTabl: write('TABL'),
  callDdicDtel: write('DTEL'),
  callDdicDoma: write('DOMA'),
  callDdicTtyp: write('TTYP'),
  callDdicActivate: (connection: IAbapConnection, type: string, name: string) =>
    route(connection, { fm: 'ACTIVATE', type, name }, 8),
  callDdicTablRead: read('TABL_READ'),
  callDdicDtelRead: read('DTEL_READ'),
  callDdicDomaRead: read('DOMA_READ'),
  callDdicBadi: (
    connection: IAbapConnection,
    params: {
      badi_definition: string;
      customer_only?: boolean;
      active_only?: boolean;
      include_methods?: boolean;
    },
  ) =>
    route(
      connection,
      {
        fm: 'BADI',
        name: params.badi_definition,
        customer_only: flag(params.customer_only),
        active_only: flag(params.active_only),
        include_methods: flag(params.include_methods),
      },
      8,
    ),
};

// ---------------------------------------------------------------------------
// UPDATE payloads: only what the caller passed. The ABAP side puts these on
// top of the current definition, so a default here would overwrite it.
// ---------------------------------------------------------------------------

const sent = (value: unknown) => value !== undefined && value !== null;
const bool = (value: boolean) => (value ? 'X' : '');

export function domainChangesPayload(
  args: {
    description?: string;
    datatype?: string;
    length?: number;
    decimals?: number;
    conversion_exit?: string;
    lowercase?: boolean;
    sign_exists?: boolean;
    value_table?: string;
    fixed_values?: Array<{ low: string; text: string }>;
  },
  domainName: string,
): string {
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  const dd01v: Record<string, string> = { DOMNAME: domainName };
  if (args.description) dd01v.DDTEXT = args.description;
  if (args.datatype) dd01v.DATATYPE = args.datatype.toUpperCase();
  if (sent(args.length)) {
    dd01v.LENG = pad(args.length as number, 6);
    dd01v.OUTPUTLEN = dd01v.LENG;
  }
  if (sent(args.decimals)) dd01v.DECIMALS = pad(args.decimals as number, 6);
  if (sent(args.lowercase)) dd01v.LOWERCASE = bool(!!args.lowercase);
  if (sent(args.sign_exists)) dd01v.SIGNFLAG = bool(!!args.sign_exists);
  if (sent(args.conversion_exit))
    dd01v.CONVEXIT = args.conversion_exit as string;
  if (sent(args.value_table)) dd01v.ENTITYTAB = args.value_table as string;
  if (!sent(args.fixed_values)) return JSON.stringify({ dd01v });

  const values = args.fixed_values as Array<{ low: string; text: string }>;
  dd01v.VALEXI = bool(values.length > 0);
  return JSON.stringify({
    dd01v,
    dd07v: values.map((value, i) => ({
      DOMNAME: domainName,
      VALPOS: pad(i + 1, 4),
      DDLANGUAGE: 'E',
      DOMVALUE_L: value.low,
      DDTEXT: value.text,
    })),
  });
}

/** DD04V columns of a data element with a built-in type (no domain). */
export function builtInTypeFields(
  dataType: string,
  length: number,
  decimals = 0,
): Record<string, string> {
  const pad6 = (n: number) => String(n).padStart(6, '0');
  return {
    DOMNAME: '',
    REFKIND: '',
    DATATYPE: dataType.toUpperCase(),
    LENG: pad6(length),
    DECIMALS: pad6(decimals),
    OUTPUTLEN: pad6(length),
  };
}

/** Search help and SET/GET parameter as DD04V fields; only what was sent. */
export function dataElementHelpFields(args: {
  search_help?: string;
  search_help_parameter?: string;
  set_get_parameter?: string;
}): Record<string, string> {
  const fields: Record<string, string> = {};
  if (args.search_help) fields.SHLPNAME = args.search_help.toUpperCase();
  if (args.search_help_parameter) {
    fields.SHLPFIELD = args.search_help_parameter.toUpperCase();
  }
  if (args.set_get_parameter) {
    fields.MEMORYID = args.set_get_parameter.toUpperCase();
  }
  return fields;
}

export function dataElementChangesPayload(
  args: {
    search_help?: string;
    search_help_parameter?: string;
    set_get_parameter?: string;
    description?: string;
    field_label_short?: string;
    field_label_medium?: string;
    field_label_long?: string;
    field_label_heading?: string;
  },
  dataElementName: string,
  typeFields: Record<string, string>,
): string {
  const dd04v: Record<string, string> = {
    ROLLNAME: dataElementName,
    ...typeFields,
    ...dataElementHelpFields(args),
  };
  if (args.description) dd04v.DDTEXT = args.description;
  if (args.field_label_heading) {
    dd04v.REPTEXT = args.field_label_heading;
    dd04v.HEADLEN = '55';
  }
  if (args.field_label_short) {
    dd04v.SCRTEXT_S = args.field_label_short;
    dd04v.SCRLEN1 = '10';
  }
  if (args.field_label_medium) {
    dd04v.SCRTEXT_M = args.field_label_medium;
    dd04v.SCRLEN2 = '20';
  }
  if (args.field_label_long) {
    dd04v.SCRTEXT_L = args.field_label_long;
    dd04v.SCRLEN3 = '40';
  }
  return JSON.stringify({ dd04v });
}

/**
 * ECC branch of UpdateTable / UpdateStructure: add, change and remove fields.
 * ECC has no DDL source, and DDIF_TABL_PUT replaces the whole definition, so
 * only the requested changes are sent. ZMCP_ADT_DDIC_TABL action ALTER_FIELDS
 * reads the current definition, applies them, refuses to report success when
 * another field would change, and refuses a change that can lose rows unless
 * allow_data_loss is set.
 */

import { oldFunctionModuleHint } from '../../../lib/eccDdicLookup';
import type { HandlerContext } from '../../../lib/handlers/interfaces';
import {
  callDdicActivate,
  callDdicTabl,
  eccBridgePath,
} from '../../../lib/rfcBackend';
import {
  type AxiosResponse,
  ErrorCode,
  McpError,
  return_response,
} from '../../../lib/utils';
import { buildEccFieldRow, type EccTableField } from './handleCreateTableEcc';

// structures allow 30; SAP itself refuses more than 16 in a database table
const FIELD_RE = /^[A-Z][A-Z0-9_]{0,29}$/;

/** A change names only the attributes to replace. */
export interface EccFieldChange extends EccTableField {}

export interface EccAlterArgs {
  add_fields?: EccTableField[];
  change_fields?: EccFieldChange[];
  remove_fields?: string[];
  allow_data_loss?: boolean;
  transport_request?: string;
  activate?: boolean;
}

const FIELD_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    key: { type: 'boolean' },
    not_null: { type: 'boolean' },
    data_element: { type: 'string' },
    data_type: {
      type: 'string',
      description:
        'Built-in type (CHAR, NUMC, DEC, DATS, ...) instead of data_element.',
    },
    length: { type: 'number' },
    decimals: { type: 'number' },
    description: {
      type: 'string',
      description: 'Built-in typed fields only.',
    },
    reference_table: {
      type: 'string',
      description: 'For CURR / QUAN fields. Default: this object.',
    },
    reference_field: { type: 'string' },
  },
  required: ['name'],
} as const;

export const ALTER_FIELDS_PROPERTIES = {
  add_fields: {
    type: 'array',
    description:
      'ECC only (SAP_VERSION=ECC): new fields. ECC has no DDL source, so ddl_code is not used there. A key field goes after the last key.',
    items: FIELD_SCHEMA,
  },
  change_fields: {
    type: 'array',
    description:
      'ECC only: existing own fields to change. Send only the attributes to replace.',
    items: FIELD_SCHEMA,
  },
  remove_fields: {
    type: 'array',
    description: 'ECC only: names of own fields to delete.',
    items: { type: 'string' },
  },
  allow_data_loss: {
    type: 'boolean',
    description:
      'ECC only. A remove, type / length / key change on a table with rows is refused without it. Set it ONLY after the user approved that exact change in this conversation.',
  },
} as const;

function fieldName(value: string | undefined, seen: Set<string>): string {
  const name = (value ?? '').toUpperCase();
  if (!FIELD_RE.test(name) || seen.has(name)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `Invalid or repeated field name "${value}" (A-Z, 0-9, _; max 30 characters).`,
    );
  }
  seen.add(name);
  return name;
}

const flag = (value: boolean) => (value ? 'X' : '-');

function changeRow(change: EccFieldChange, name: string) {
  const row: Record<string, string> = { FIELDNAME: name };
  if (change.data_element) row.ROLLNAME = change.data_element.toUpperCase();
  if (change.data_type) row.DATATYPE = change.data_type.toUpperCase();
  if (change.length !== undefined) row.LENG = String(change.length);
  if (change.decimals !== undefined) row.DECIMALS = String(change.decimals);
  if (change.description) row.DDTEXT = change.description.slice(0, 60);
  if (change.reference_table)
    row.REFTABLE = change.reference_table.toUpperCase();
  if (change.reference_field)
    row.REFFIELD = change.reference_field.toUpperCase();
  if (change.key !== undefined) row.KEYFLAG = flag(change.key);
  if (change.not_null !== undefined) row.NOTNULL = flag(change.not_null);
  if (Object.keys(row).length === 1) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `change_fields ${name}: give at least one attribute to change.`,
    );
  }
  if (row.ROLLNAME && (row.DATATYPE || row.LENG || row.DECIMALS)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `change_fields ${name}: give data_element or a built-in type, not both.`,
    );
  }
  return row;
}

export function buildAlterPayload(args: EccAlterArgs, objectName: string) {
  const { add_fields = [], change_fields = [], remove_fields = [] } = args;
  if (!add_fields.length && !change_fields.length && !remove_fields.length) {
    throw new McpError(
      ErrorCode.InvalidParams,
      'On ECC pass add_fields, change_fields or remove_fields; ddl_code is not supported there.',
    );
  }
  // one field appears in one operation only
  const seen = new Set<string>();
  const add = add_fields.map((field) =>
    buildEccFieldRow(field, fieldName(field?.name, seen), objectName, 0),
  );
  const change = change_fields.map((field) =>
    changeRow(field, fieldName(field?.name, seen)),
  );
  const remove = remove_fields.map((name) => fieldName(name, seen));
  return {
    add,
    change,
    remove,
    allow_data_loss: args.allow_data_loss === true ? 'X' : '',
  };
}

export async function handleAlterFieldsEcc(
  context: HandlerContext,
  objectName: string,
  args: EccAlterArgs,
) {
  const { connection, logger } = context;
  const payload = buildAlterPayload(args, objectName);
  const activate = args.activate !== false;

  logger?.info(
    `ECC: ${objectName} add ${payload.add.length}, change ${payload.change.length}, remove ${payload.remove.length}`,
  );
  try {
    await callDdicTabl(connection, 'ALTER_FIELDS', {
      name: objectName,
      transport: args.transport_request,
      payload_json: JSON.stringify(payload),
    });
    if (activate) {
      await callDdicActivate(connection, 'TABL', objectName);
    }
  } catch (error: any) {
    const message = error?.message || String(error);
    throw new McpError(
      ErrorCode.InternalError,
      `Failed to change fields of ${objectName}: ${message}${oldFunctionModuleHint(error)}`,
    );
  }

  return return_response({
    data: JSON.stringify({
      success: true,
      name: objectName,
      added_fields: payload.add.map((row) => row.FIELDNAME),
      changed_fields: payload.change.map((row) => row.FIELDNAME),
      removed_fields: payload.remove,
      activated: activate,
      transport_request: args.transport_request || 'local',
      path: eccBridgePath(),
    }),
  } as AxiosResponse);
}

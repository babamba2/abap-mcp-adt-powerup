/**
 * The ZMCP_ADT_UTILS route of UpdateMessageClass: dispatcher action MSAG_UPDATE → FM ZMCP_MSAG_UPDATE
 * (companion ABAP: sc4sap/abap/zmcp_msag_update.abap). It writes T100 / T100U the way SE91 does and records
 * every touched message as LIMU MESS on the request, so it can delete messages (ADT refuses that on
 * S/4HANA) and stands in where the ADT message class API fails. Pure helpers, unit-tested.
 */

import { type MessageUpsert, normalizeMessageNumber } from './messageClassXml';

export const MSAG_UPDATE_ACTION = 'MSAG_UPDATE';

export const MSAG_UPDATE_INSTALL_HINT =
  'The ZMCP_ADT_UTILS route of UpdateMessageClass is not installed on this system: it needs FM ZMCP_MSAG_UPDATE ' +
  '(function group ZMCP_ADT_UTILS) and the MSAG_UPDATE branch in ZMCP_ADT_DISPATCH. ' +
  'Sources and install steps: sc4sap/abap/README.md (zmcp_msag_update.abap).';

/** IV_PARAMS of MSAG_UPDATE (the FM reads upserts / deletes from the same JSON). */
export interface MsagUpdateParams {
  message_class: string;
  transport: string;
  upserts: { number: string; text: string; self_explanatory: 'X' | '-' | '' }[];
  deletes: string[];
}

/**
 * Builds the dispatcher params. Numbers are three digits; the self-explanatory flag is X / - / ''
 * ('' = as before, a new message self-explanatory — the same default as the ADT route).
 */
export function msagUpdateParams(
  name: string,
  upserts: MessageUpsert[],
  deletes: string[],
  transport?: string,
): MsagUpdateParams {
  return {
    message_class: name.trim().toUpperCase(),
    transport: (transport ?? '').trim().toUpperCase(),
    upserts: upserts.map((u) => ({
      number: normalizeMessageNumber(u.number) ?? String(u.number),
      text: u.text,
      self_explanatory:
        u.self_explanatory === true
          ? 'X'
          : u.self_explanatory === false
            ? '-'
            : '',
    })),
    deletes: deletes.map((d) => normalizeMessageNumber(d) ?? String(d)),
  };
}

/** True when the error says the SAP side of MSAG_UPDATE is missing (old dispatcher or no FM). */
export function isMsagUpdateMissing(message: string): boolean {
  return (
    /Unknown action:\s*MSAG_UPDATE/i.test(message) ||
    /ZMCP_MSAG_UPDATE[\s\S]*(not found|does not exist|FU_NOT_FOUND)/i.test(
      message,
    ) ||
    /FU_NOT_FOUND[\s\S]*ZMCP_MSAG_UPDATE/i.test(message)
  );
}

/** Result of ZMCP_MSAG_UPDATE as the dispatcher returns it. */
export interface MsagUpdateResult {
  message_class?: string;
  package?: string;
  master_language?: string;
  korrnum?: string;
  local?: boolean;
  added?: string[];
  changed?: string[];
  deleted?: string[];
}

/**
 * HR data (personal data) — one switch per connection profile: `MCP_HR_DATA` in sap.env.
 *
 *   block — default, also for a missing or unknown value: no read path returns HR rows, whatever
 *           `MCP_BLOCKLIST_PROFILE` says ("off" included)
 *   allow — the user opened HR data: the HR rules here and in ZMCP_ADT_DISPATCH step aside; the SAP
 *           authority of the user, the other blocklist categories and the masking stay
 *
 * The value comes from the active profile only: lib/profile.ts wipes the variable before a profile is applied,
 * so a launcher or a shell cannot open it for one call.
 */

/** Category name of the HR entry in the table blocklist. */
export const HR_CATEGORY = 'HR / Payroll / Personnel';

/** SAP's HR tables by name; narrower than PA*, which also matches PAYR or PARTNER. */
const HR_TABLES =
  /^(?:P[AB]\d{4}|PD9\w*|T526|HRP\w*|HRT\w*|PCL\w*|CATS\w*|TEVEN|PTEX\w*|PTREQ\w*)$/;

/** Whether the active profile opens HR data. */
export function hrDataAllowed(): boolean {
  return (process.env.MCP_HR_DATA ?? '').trim().toLowerCase() === 'allow';
}

/** True for a table that is HR data by its name (customer tables are judged in SAP by their fields). */
export function isHrTable(name: string): boolean {
  return HR_TABLES.test(name.trim().toUpperCase());
}

/** The dispatcher parameter of a row or job log read: sent only when the profile opens HR data. */
export function hrDispatchParam(): { allow_hr?: 'X' } {
  return hrDataAllowed() ? { allow_hr: 'X' } : {};
}

const HR_REFUSAL =
  /personal data\)|holds HR data|cannot be checked|view without known base tables/i;

/** Adds to an HR refusal of the dispatcher who can change it, or that the installed dispatcher does not know the switch. */
export function explainHrRefusal(message: string): string {
  if (!HR_REFUSAL.test(message)) return message;
  return hrDataAllowed()
    ? `${message}. MCP_HR_DATA=allow is set, but the ZMCP_ADT_DISPATCH installed on this system does not know it yet: upload the current dispatcher source`
    : `${message}. HR data is blocked by the profile setting MCP_HR_DATA (default: block). Only the user changes it, in the settings: report this and look for no other way to the data`;
}

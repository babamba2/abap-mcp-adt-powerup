/**
 * ReadDataElement / ReadDomain / ReadTable / ReadStructure without ADT (odata
 * mode, ECC and S/4HANA): the DDIC read bridge, in the Read* answer shape.
 * source_code holds the bridge JSON; there is no ADT metadata XML.
 */

import type { IAbapConnection } from '@babamba2/mcp-abap-adt-interfaces';
import type { callDdicTablRead } from './rfcBackend';
import { return_error, return_response } from './utils';

export async function readDdicViaBridge(
  connection: IAbapConnection,
  read: typeof callDdicTablRead,
  nameKey: string,
  name: string,
  version: 'active' | 'inactive',
) {
  const objectName = name.toUpperCase();
  const bridge = await read(connection, {
    name: objectName,
    version: version === 'inactive' ? 'I' : 'A',
  });
  if (bridge.subrc !== 0) {
    return return_error(
      new Error(bridge.message || `${objectName} could not be read`),
    );
  }
  return return_response({
    data: JSON.stringify(
      {
        success: true,
        [nameKey]: objectName,
        version,
        source_code: JSON.stringify(bridge.result),
        metadata: null,
      },
      null,
      2,
    ),
  } as any);
}

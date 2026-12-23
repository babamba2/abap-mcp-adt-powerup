/**
 * CreateFunctionGroup must not report success for a group that does not exist
 * when SAP answers the create call with one of its known misleading errors.
 */
jest.mock('../../lib/clients', () => ({ createAdtClient: jest.fn() }));
jest.mock('../../lib/utils', () => ({
  ...jest.requireActual('../../lib/utils'),
  parseValidationResponse: () => ({ valid: true }),
}));

import { handleCreateFunctionGroup } from '../../handlers/function/high/handleCreateFunctionGroup';
import { createAdtClient } from '../../lib/clients';

const context = { connection: {}, logger: undefined } as any;
const args = { function_group_name: 'zfg_test', package_name: '$TMP' };

function mockGroup(read: jest.Mock) {
  const error: any = new Error('Request failed with status code 400');
  error.response = {
    status: 400,
    data: '<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><message lang="EN">Kerberos library not loaded</message></exc:exception>',
  };
  const activate = jest.fn();
  (createAdtClient as jest.Mock).mockReturnValue({
    getFunctionGroup: () => ({
      validate: jest
        .fn()
        .mockResolvedValue({ validationResponse: { status: 200, data: '' } }),
      create: jest.fn().mockRejectedValue(error),
      activate,
      read,
    }),
  });
  return activate;
}

describe('CreateFunctionGroup after a known SAP error', () => {
  it('reports an error when the group cannot be read back', async () => {
    const read = jest.fn().mockResolvedValue(undefined);
    mockGroup(read);
    const result: any = await handleCreateFunctionGroup(context, args);
    expect(read).toHaveBeenCalledWith({ functionGroupName: 'ZFG_TEST' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('was not created');
    expect(result.content[0].text).toContain('Kerberos library not loaded');
  });

  it('reports an error when the read back itself fails', async () => {
    mockGroup(jest.fn().mockRejectedValue(new Error('timeout')));
    const result: any = await handleCreateFunctionGroup(context, args);
    expect(result.isError).toBe(true);
  });

  it('reports success without activation when the group exists', async () => {
    const activate = mockGroup(jest.fn().mockResolvedValue({ errors: [] }));
    const result: any = await handleCreateFunctionGroup(context, args);
    expect(result.isError).toBeFalsy();
    const answer = JSON.parse(result.content[0].text);
    expect(answer).toMatchObject({ success: true, activated: false });
    expect(activate).not.toHaveBeenCalled();
  });
});

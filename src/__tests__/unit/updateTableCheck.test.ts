/**
 * UpdateTable / UpdateStructure check the DDL they are given, name its errors
 * instead of SBD_MESSAGES/007, and do not report a cancelled activation as a
 * success (issue #4).
 */
jest.mock('../../lib/clients', () => ({ createAdtClient: jest.fn() }));

import { handleUpdateStructure } from '../../handlers/structure/high/handleUpdateStructure';
import { handleUpdateTable } from '../../handlers/table/high/handleUpdateTable';
import { createAdtClient } from '../../lib/clients';

const CHECK_OK =
  '<chkrun:checkRunReports xmlns:chkrun="http://www.sap.com/adt/checkrun"><chkrun:checkReport chkrun:status="processed"/></chkrun:checkRunReports>';
const CHECK_ERROR =
  '<chkrun:checkRunReports xmlns:chkrun="http://www.sap.com/adt/checkrun"><chkrun:checkReport chkrun:status="processed"><chkrun:checkMessageList><chkrun:checkMessage chkrun:type="E" chkrun:shortText="Token is missing"/></chkrun:checkMessageList></chkrun:checkReport></chkrun:checkRunReports>';
const ACTIVATION_CANCELLED =
  '<chkl:messages xmlns:chkl="http://www.sap.com/abapxml/checklist"><msg type="E"><shortText><txt>Activation was cancelled.</txt></shortText></msg></chkl:messages>';
const ACTIVATION_WARNING =
  '<chkl:messages xmlns:chkl="http://www.sap.com/abapxml/checklist"><msg type="W"><shortText><txt>Check the technical settings</txt></shortText></msg></chkl:messages>';

function saveRefused() {
  const error: any = new Error('Request failed with status code 409');
  error.response = {
    status: 409,
    data: "Can't save due to errors in source; execute check for details",
  };
  return error;
}

const kinds = [
  {
    name: 'UpdateTable',
    getter: 'getTable',
    run: (context: any, activate: boolean) =>
      handleUpdateTable(context, {
        table_name: 'ztest',
        ddl_code: 'define table ztest { }',
        activate,
      }),
  },
  {
    name: 'UpdateStructure',
    getter: 'getStructure',
    run: (context: any, activate: boolean) =>
      handleUpdateStructure(context, {
        structure_name: 'ztest',
        ddl_code: 'define table ztest { }',
        activate,
      }),
  },
];

describe.each(kinds)('$name', ({ getter, run }) => {
  const savedVersion = process.env.SAP_VERSION;
  beforeAll(() => {
    process.env.SAP_VERSION = 'S4';
  });
  afterAll(() => {
    if (savedVersion === undefined) delete process.env.SAP_VERSION;
    else process.env.SAP_VERSION = savedVersion;
  });

  function setup(checkAnswer: string, activation = '') {
    const object = {
      lock: jest.fn().mockResolvedValue('HANDLE'),
      unlock: jest.fn().mockResolvedValue({}),
      check: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      activate: jest
        .fn()
        .mockResolvedValue({ activateResult: { data: activation } }),
    };
    (createAdtClient as jest.Mock).mockReturnValue({ [getter]: () => object });
    const makeAdtRequest = jest
      .fn()
      .mockResolvedValue({ status: 200, data: checkAnswer });
    return { object, context: { connection: { makeAdtRequest } } as any };
  }

  it('sends the new DDL to the check and stops on its errors', async () => {
    const { object, context } = setup(CHECK_ERROR);
    const result: any = await run(context, true);
    const body = context.connection.makeAdtRequest.mock.calls[0][0].data;
    expect(body).toContain(
      Buffer.from('define table ztest { }').toString('base64'),
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Token is missing');
    expect(object.update).not.toHaveBeenCalled();
    expect(object.unlock).toHaveBeenCalled();
  });

  it('without activation it saves, and names the errors only if SAP refuses', async () => {
    const saved = setup(CHECK_ERROR);
    const ok: any = await run(saved.context, false);
    expect(ok.isError).toBeFalsy();
    expect(saved.object.update).toHaveBeenCalled();

    const refused = setup(CHECK_ERROR);
    refused.object.update.mockRejectedValue(saveRefused());
    const result: any = await run(refused.context, false);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Token is missing');
  });

  it('keeps the SAP answer when the check found nothing', async () => {
    const { object, context } = setup(CHECK_OK);
    object.update.mockRejectedValue(saveRefused());
    const result: any = await run(context, true);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Can't save due to errors");
  });

  it('reports a cancelled activation as an error', async () => {
    const { context } = setup(CHECK_OK, ACTIVATION_CANCELLED);
    const result: any = await run(context, true);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('saved but not activated');
    expect(result.content[0].text).toContain('Activation was cancelled.');
  });

  it('returns activation warnings of a successful activation', async () => {
    const { context } = setup(CHECK_OK, ACTIVATION_WARNING);
    const result: any = await run(context, true);
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      activated: true,
      activation_warnings: ['W: Check the technical settings'],
    });
  });
});

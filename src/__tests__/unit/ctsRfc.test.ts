import {
  ctsAddObjectParams,
  ctsChangeParams,
  ctsCreateParams,
  isCreateUnsupportedOnLegacy,
  isCtsManageMissing,
} from '../../handlers/transport/ctsRfc';

describe('isCreateUnsupportedOnLegacy', () => {
  it('matches the ADT answer of a BASIS < 7.50 system', () => {
    expect(
      isCreateUnsupportedOnLegacy(
        'Failed to create transport: Creating transport requests is not supported on legacy SAP systems (BASIS < 7.50). The /sap/bc/cts/transportrequests endpoint does not support create operations.',
      ),
    ).toBe(true);
  });
  it('does not match other create errors', () => {
    expect(isCreateUnsupportedOnLegacy('403 Forbidden')).toBe(false);
    expect(isCreateUnsupportedOnLegacy('No authorization')).toBe(false);
  });
});

describe('isCtsManageMissing', () => {
  it('detects an old dispatcher and a missing FM', () => {
    expect(isCtsManageMissing('Unknown action: CTS_MANAGE')).toBe(true);
    expect(isCtsManageMissing('ZMCP_CTS_MANAGE: function does not exist')).toBe(
      true,
    );
    expect(isCtsManageMissing('FU_NOT_FOUND ZMCP_CTS_MANAGE')).toBe(true);
  });
  it('ignores a refusal of the FM itself', () => {
    expect(isCtsManageMissing('CTS_MANAGE: development clients only')).toBe(
      false,
    );
  });
});

describe('ctsCreateParams', () => {
  it('maps type and an empty / LOCAL target', () => {
    expect(
      ctsCreateParams({
        description: ' [GL][WB] test ',
        transport_type: 'customizing',
      }),
    ).toEqual({
      action: 'CREATE',
      type: 'customizing',
      description: '[GL][WB] test',
      target: '',
    });
    expect(
      ctsCreateParams({ description: 'x', target_system: ' local ' }).target,
    ).toBe('');
  });
  it('defaults to workbench and upper-cases a target', () => {
    const p = ctsCreateParams({ description: 'x', target_system: 'qas' });
    expect(p.type).toBe('workbench');
    expect(p.target).toBe('QAS');
  });
});

describe('ctsAddObjectParams', () => {
  it('upper-cases, defaults pgmid to R3TR', () => {
    expect(
      ctsAddObjectParams(' devk900001 ', [
        { object: 'prog', obj_name: ' zfoo ' },
        { pgmid: 'limu', object: 'reps', obj_name: 'zbar' },
      ]),
    ).toEqual({
      action: 'ADD_OBJECT',
      request: 'DEVK900001',
      objects: [
        { pgmid: 'R3TR', object: 'PROG', obj_name: 'ZFOO' },
        { pgmid: 'LIMU', object: 'REPS', obj_name: 'ZBAR' },
      ],
    });
  });
});

describe('ctsChangeParams', () => {
  it('leaves out fields as empty strings and turns LOCAL into "-"', () => {
    expect(
      ctsChangeParams({ request: 'devk900001', description: ' new ' }),
    ).toEqual({
      action: 'CHANGE',
      request: 'DEVK900001',
      description: 'new',
      target: '',
      owner: '',
    });
    expect(
      ctsChangeParams({ request: 'A', target_system: 'LOCAL', owner: ' bob ' }),
    ).toMatchObject({ target: '-', owner: 'BOB' });
  });
});

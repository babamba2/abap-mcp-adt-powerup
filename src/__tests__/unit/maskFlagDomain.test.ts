/**
 * Masked reads: CHAR 1 fields whose domain is a plain 'X' / blank flag stay clear
 * like XFELD (ECC), personal shapes still win, and every masked column carries
 * the reason. Names and values are invented; the domain read is a stub.
 */
jest.mock('../../lib/rfcBackend', () => ({
  callDdicTablRead: jest.fn(),
  callDdicDomaRead: jest.fn(),
}));
jest.mock('../../lib/clients', () => ({ createAdtClient: jest.fn() }));

import { markFlagDomains } from '../../lib/policy/maskedRead';
import {
  ddicFromTableData,
  isFlagDomain,
  maskRows,
  type TableDdic,
} from '../../lib/policy/personalMask';

const SALT = '0123456789abcdef';
const KEY = Buffer.from('c'.repeat(64), 'hex');
const conn = {} as any;

const FLAG = {
  datatype: 'CHAR',
  leng: 1,
  fixed_values: [
    { low: 'X', high: '' },
    { low: '', high: '' },
  ],
};

describe('isFlagDomain', () => {
  it('accepts CHAR 1 with fixed values X and blank', () => {
    expect(isFlagDomain(FLAG)).toBe(true);
    expect(isFlagDomain({ ...FLAG, fixed_values: [{ low: 'X' }] })).toBe(true);
  });
  it.each([
    ['other value', { ...FLAG, fixed_values: [{ low: 'X' }, { low: 'M' }] }],
    ['interval', { ...FLAG, fixed_values: [{ low: 'A', high: 'Z' }] }],
    ['blank only', { ...FLAG, fixed_values: [{ low: '' }] }],
    ['no fixed values', { ...FLAG, fixed_values: [] }],
    ['length 2', { ...FLAG, leng: 2 }],
    ['NUMC', { ...FLAG, datatype: 'NUMC' }],
    ['nothing', {}],
  ])('refuses %s', (_why, domain) => {
    expect(isFlagDomain(domain as any)).toBe(false);
  });
});

describe('markFlagDomains (ECC)', () => {
  const ddic = (): TableDdic => ({
    WERKS: { rollname: 'WERKS_D', domname: 'WERKS', datatype: 'CHAR', leng: 4 },
    ZZFLAG: {
      rollname: 'ZFLAG_DE',
      domname: 'ZFLAGDOM',
      datatype: 'CHAR',
      leng: 1,
    },
    ZZKIND: {
      rollname: 'ZKIND',
      domname: 'ZKINDDOM',
      datatype: 'CHAR',
      leng: 1,
    },
    ZZSEXM: {
      rollname: 'BU_XSEXM',
      domname: 'ZFLAGDOM',
      datatype: 'CHAR',
      leng: 1,
    },
    ZZLONG: {
      rollname: 'ZLONG',
      domname: 'ZLONGDOM',
      datatype: 'CHAR',
      leng: 2,
    },
  });

  it('marks only non-personal CHAR 1 fields of a flag domain', async () => {
    const d = ddic();
    const read = jest.fn(async (_c: any, p: { name: string }) => ({
      subrc: 0,
      message: '',
      result:
        p.name === 'ZFLAGDOM'
          ? FLAG
          : { ...FLAG, fixed_values: [{ low: 'A' }, { low: 'B' }] },
    }));
    await markFlagDomains(conn, d, read as any);
    expect(d.ZZFLAG.flag).toBe(true);
    expect(d.ZZKIND.flag).toBeUndefined();
    expect(d.ZZSEXM.flag).toBeUndefined(); // personal: never looked at
    expect(d.ZZLONG.flag).toBeUndefined();
    const asked = read.mock.calls.map((c) => c[1].name).sort();
    expect(asked).toEqual(['ZFLAGDOM', 'ZKINDDOM']); // WERKS is on the clear list
  });

  it('leaves the field masked when the domain cannot be read', async () => {
    const d = ddic();
    await markFlagDomains(conn, d, (async () => {
      throw new Error('not readable');
    }) as any);
    await markFlagDomains(conn, d, (async () => ({
      subrc: 4,
      message: 'not found',
      result: FLAG,
    })) as any);
    expect(d.ZZFLAG.flag).toBeUndefined();
    const r = maskRows([{ ZZFLAG: 'X' }], SALT, [], {
      ddic: d,
      table: 'ZT_TEST',
      secret: KEY,
    });
    expect(r.rows[0].ZZFLAG).not.toBe('X');
    expect(r.reasons.ZZFLAG).toBe('not_on_allow_list');
  });

  it('never looks at a custom gender / sensitive flag', async () => {
    const d: TableDdic = {
      ZZXSEXF: {
        rollname: 'ZGENDER_F',
        domname: 'ZYESNO',
        datatype: 'CHAR',
        leng: 1,
      },
      ZZHCAP: {
        rollname: 'ZDISAB_FLAG',
        domname: 'ZYESNO',
        datatype: 'CHAR',
        leng: 1,
      },
    };
    const read = jest.fn(async () => ({ subrc: 0, message: '', result: FLAG }));
    await markFlagDomains(conn, d, read as any);
    expect(read).not.toHaveBeenCalled();
    const r = maskRows([{ ZZXSEXF: 'X', ZZHCAP: 'X' }], SALT, [], {
      ddic: d,
      table: 'ZT_TEST',
      secret: KEY,
    });
    expect(r.reasons).toEqual({
      ZZXSEXF: 'personal_pattern',
      ZZHCAP: 'personal_pattern',
    });
  });
});

describe('maskRows with flag domains and reasons', () => {
  const rows = [
    { WERKS: '1000', ZZFLAG: 'X', ZZKIND: 'B', ZZSEXM: 'X', NAME1: 'Hong' },
    { WERKS: '1000', ZZFLAG: '', ZZKIND: 'A', ZZSEXM: '', NAME1: 'Kim' },
  ];
  const d: TableDdic = {
    WERKS: { rollname: 'WERKS_D', domname: 'WERKS', datatype: 'CHAR', leng: 4 },
    ZZFLAG: {
      rollname: 'ZFLAG_DE',
      domname: 'ZFLAGDOM',
      datatype: 'CHAR',
      leng: 1,
      flag: true,
    },
    ZZKIND: {
      rollname: 'ZKIND',
      domname: 'ZKINDDOM',
      datatype: 'CHAR',
      leng: 1,
    },
    ZZSEXM: {
      rollname: 'BU_XSEXM',
      domname: 'ZFLAGDOM',
      datatype: 'CHAR',
      leng: 1,
      flag: true,
    },
    NAME1: {
      rollname: 'NAME1_GP',
      domname: 'NAME',
      datatype: 'CHAR',
      leng: 35,
    },
  };

  it('keeps the flag clear, masks the rest and says why', () => {
    const r = maskRows(rows, SALT, [], {
      ddic: d,
      table: 'ZT_TEST',
      secret: KEY,
    });
    expect(r.rows.map((x) => x.ZZFLAG)).toEqual(['X', '']);
    expect(r.rows[0].WERKS).toBe('1000');
    expect(r.rows[0].ZZKIND).not.toBe('B');
    expect(r.rows[0].ZZSEXM).not.toBe('X'); // personal wins over flag
    expect(r.masked).toEqual(['NAME1', 'ZZKIND', 'ZZSEXM']);
    expect(r.reasons).toEqual({
      NAME1: 'personal_pattern',
      ZZKIND: 'not_on_allow_list',
      ZZSEXM: 'personal_pattern',
    });
  });

  it('an extra field is masked as personal even when it is a flag', () => {
    const r = maskRows(rows, SALT, ['ZZFLAG'], {
      ddic: d,
      table: 'ZT_TEST',
      secret: KEY,
    });
    expect(r.rows[0].ZZFLAG).not.toBe('X');
    expect(r.reasons.ZZFLAG).toBe('personal_pattern');
  });

  it('names columns without DDIC and SELECT expressions', () => {
    const r = maskRows([{ ZZNEW: 'abc', CNT: '3' }], SALT, [], {
      ddic: d,
      columns: new Map([
        ['ZZNEW', 'ZZNEW'],
        ['CNT', null as any],
      ]),
      table: 'ZT_TEST',
      secret: KEY,
    });
    expect(r.reasons).toEqual({ ZZNEW: 'no_ddic', CNT: 'not_a_table_field' });
  });
});

describe('ddicFromTableData keeps the length', () => {
  it('reads leng from the ECC bridge rows', () => {
    const d = ddicFromTableData(
      JSON.stringify({
        fields: [
          {
            fieldname: 'ZZFLAG',
            rollname: 'ZFLAG_DE',
            domname: 'ZFLAGDOM',
            datatype: 'CHAR',
            leng: 1,
          },
          { fieldname: 'TXT', datatype: 'CHAR', leng: '000040' },
        ],
      }),
    );
    expect(d?.ZZFLAG.leng).toBe(1);
    expect(d?.TXT.leng).toBe(40);
  });

  it('a foreign-key row of the same field does not wipe its DDIC', () => {
    const d = ddicFromTableData(
      JSON.stringify({
        fields: [
          {
            fieldname: 'WERKS',
            rollname: 'WERKS_D',
            domname: 'WERKS',
            datatype: 'CHAR',
            leng: 4,
          },
        ],
        foreign_keys: [{ fieldname: 'WERKS', checktable: 'T001W' }],
        foreign_key_fields: [
          {
            fieldname: 'WERKS',
            primpos: 2,
            fortable: 'ZT_TEST',
            forkey: 'WERKS',
          },
        ],
      }),
    );
    expect(d?.WERKS).toEqual({
      rollname: 'WERKS_D',
      domname: 'WERKS',
      datatype: 'CHAR',
      leng: 4,
    });
  });
});

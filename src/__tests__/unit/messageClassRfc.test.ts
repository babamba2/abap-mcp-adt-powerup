import {
  isMsagUpdateMissing,
  msagUpdateParams,
} from '../../handlers/message_class/messageClassRfc';

describe('msagUpdateParams', () => {
  it('normalizes the class, numbers, transport and the self-explanatory flag', () => {
    const p = msagUpdateParams(
      ' zmm_msg ',
      [
        { number: '1', text: 'Material & not found', self_explanatory: true },
        { number: '20', text: 'Plant &1', self_explanatory: false },
        { number: '300', text: 'Keep flag' },
      ],
      ['5'],
      ' devk900001 ',
    );
    expect(p).toEqual({
      message_class: 'ZMM_MSG',
      transport: 'DEVK900001',
      upserts: [
        { number: '001', text: 'Material & not found', self_explanatory: 'X' },
        { number: '020', text: 'Plant &1', self_explanatory: '-' },
        { number: '300', text: 'Keep flag', self_explanatory: '' },
      ],
      deletes: ['005'],
    });
  });

  it('sends an empty transport for a local class', () => {
    expect(msagUpdateParams('ZX', [], ['1']).transport).toBe('');
  });
});

describe('isMsagUpdateMissing', () => {
  it('recognizes an old dispatcher and a missing FM', () => {
    expect(
      isMsagUpdateMissing(
        'ZMCP_ADT_DISPATCH error (action=MSAG_UPDATE, subrc=4): Unknown action: MSAG_UPDATE',
      ),
    ).toBe(true);
    expect(
      isMsagUpdateMissing('Function module ZMCP_MSAG_UPDATE not found'),
    ).toBe(true);
  });

  it('does not hide a real refusal of the FM', () => {
    expect(
      isMsagUpdateMissing(
        'ZMCP_ADT_DISPATCH error (action=MSAG_UPDATE, subrc=4): MSAG_UPDATE: nothing changed in ZX - 002 does not exist',
      ),
    ).toBe(false);
  });
});

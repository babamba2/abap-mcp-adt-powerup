import {
  applyMessageChanges,
  normalizeMessageNumber,
  parseMessageClass,
  validateMessageChanges,
} from '../../handlers/message_class/messageClassXml';

// Shape measured on S/4HANA (GET /sap/bc/adt/messageclass/ztest_msag, 2026-11-27), shortened.
const XML =
  '<?xml version="1.0" encoding="utf-8"?><mc:messageClass adtcore:responsible="DEV" adtcore:masterLanguage="EN" adtcore:name="ZTEST_MSAG" adtcore:type="MSAG/N" adtcore:version="active" xmlns:mc="http://www.sap.com/adt/MessageClass" xmlns:adtcore="http://www.sap.com/adt/core">' +
  '<atom:link href="/sap/bc/adt/messageclass/ztest_msag" rel="self" xmlns:atom="http://www.w3.org/2005/Atom"/>' +
  '<adtcore:packageRef adtcore:uri="/sap/bc/adt/packages/ztest_pkg" adtcore:type="DEVC/K" adtcore:name="ZTEST_PKG"/>' +
  '<mc:messages mc:msgno="000" mc:msgtext="Form of address must not be empty" mc:selfexplainatory="true" mc:documented="false" adtcore:name=""><atom:link href="/x" rel="y" xmlns:atom="http://www.w3.org/2005/Atom"/></mc:messages>' +
  '<mc:messages mc:msgno="001" mc:msgtext="Material &amp;1 &quot;&amp;2&quot; missing" mc:selfexplainatory="false" mc:documented="true" adtcore:name=""><atom:link href="/x" rel="y" xmlns:atom="http://www.w3.org/2005/Atom"/></mc:messages>' +
  '</mc:messageClass>';

describe('message class XML', () => {
  it('parses package, master language and messages (entities decoded)', () => {
    const info = parseMessageClass(XML);
    expect(info.name).toBe('ZTEST_MSAG');
    expect(info.packageName).toBe('ZTEST_PKG');
    expect(info.masterLanguage).toBe('EN');
    expect(info.messages).toEqual([
      {
        number: '000',
        text: 'Form of address must not be empty',
        selfExplanatory: true,
        documented: false,
      },
      {
        number: '001',
        text: 'Material &1 "&2" missing',
        selfExplanatory: false,
        documented: true,
      },
    ]);
  });

  it('adds, changes and deletes, keeping untouched messages and their flags', () => {
    const r = applyMessageChanges(
      XML,
      [
        { number: '1', text: 'Material &1 not found' },
        { number: '5', text: 'New <one> & more' },
      ],
      ['000'],
    );
    expect(r.added).toEqual(['005']);
    expect(r.changed).toEqual(['001']);
    expect(r.deleted).toEqual(['000']);
    expect(r.missing).toEqual([]);
    const back = parseMessageClass(r.xml);
    expect(back.messages).toEqual([
      {
        number: '001',
        text: 'Material &1 not found',
        selfExplanatory: false,
        documented: true,
      },
      {
        number: '005',
        text: 'New <one> & more',
        selfExplanatory: true,
        documented: false,
      },
    ]);
    expect(back.packageName).toBe('ZTEST_PKG');
    expect(r.xml).toContain('mc:msgtext="New &lt;one&gt; &amp; more"');
    expect(r.xml).not.toContain('atom:link'); // the server builds the links
    expect(r.xml.startsWith('<?xml')).toBe(true);
  });

  it('reports a delete of a number that is not there', () => {
    expect(applyMessageChanges(XML, [], ['777']).missing).toEqual(['777']);
  });

  it('validates numbers, empty and long texts, duplicates', () => {
    expect(normalizeMessageNumber('7')).toBe('007');
    expect(normalizeMessageNumber('1000')).toBeNull();
    expect(
      validateMessageChanges([{ number: 'x', text: 'a' }], []),
    ).toHaveLength(1);
    expect(
      validateMessageChanges([{ number: '1', text: ' ' }], []),
    ).toHaveLength(1);
    expect(
      validateMessageChanges([{ number: '1', text: 'x'.repeat(74) }], []),
    ).toHaveLength(1);
    expect(
      validateMessageChanges(
        [
          { number: '1', text: 'a' },
          { number: '001', text: 'b' },
        ],
        [],
      ),
    ).toHaveLength(1);
    expect(
      validateMessageChanges([{ number: '1', text: 'a' }], ['001']),
    ).toHaveLength(1);
    expect(
      validateMessageChanges([{ number: '1', text: 'x'.repeat(73) }], ['2']),
    ).toEqual([]);
  });
});

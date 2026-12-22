/**
 * Unit tests for src/lib/readonlyGuard.ts
 *
 * Exercises the block matrix via `checkToolAllowed` (pure) and the throwing
 * `guardTool` bound to the module-level active tier state.
 */

describe('readonlyGuard — checkToolAllowed (pure matrix)', () => {
  const { checkToolAllowed } = require('../../lib/readonlyGuard');

  const mutations = [
    'CreateClass',
    'CreateTransport',
    'CreateProgram',
    'UpdateClass',
    'UpdateFunctionModule',
    'DeleteTable',
    'DeleteStructure',
    'CreateSmartForm',
    'DeleteSmartForm',
    'DeleteAdobeForm',
    // These three mutate SAP but match none of Create/Update/Delete. They were
    // reachable on QA and PRD until the prefix list grew to cover them.
    'ActivateObjects',
    'PatchGuiStatus',
    'WriteTextElementsBulk',
  ];
  const runtimeExec = [
    'RuntimeRunProgramWithProfiling',
    'RuntimeRunClassWithProfiling',
    'RunClass',
    'RuntimeCreateProfilerTraceParameters',
  ];
  const reads = [
    'GetClass',
    'ReadProgram',
    'SearchObject',
    'GetSqlQuery',
    'RuntimeAnalyzeDump',
    'RuntimeListDumps',
    'RuntimeGetDumpById',
    'ValidateServiceBinding',
    // Near-misses for the runtime blocklist above. If someone ever "simplifies"
    // it to a bare `Runtime` prefix, these are the reads that would silently die
    // on QA and PRD — so they are asserted explicitly.
    'RuntimeAnalyzeProfilerTrace',
    'RuntimeGetProfilerTraceData',
    'RuntimeListProfilerTraceFiles',
    'RuntimeGetGatewayErrorLog',
    'RuntimeListSystemMessages',
  ];

  it('DEV tier allows everything', () => {
    for (const t of [...mutations, ...runtimeExec, 'RunUnitTest', ...reads]) {
      expect(checkToolAllowed(t, 'DEV')).toBeNull();
    }
  });

  it('QA tier blocks mutations', () => {
    for (const t of mutations) {
      expect(checkToolAllowed(t, 'QA')).toMatch(/mutates/);
    }
  });

  it('QA tier blocks runtime program/class execution', () => {
    for (const t of runtimeExec) {
      expect(checkToolAllowed(t, 'QA')).toMatch(/executes ABAP code/);
    }
  });

  it('QA tier allows RunUnitTest', () => {
    expect(checkToolAllowed('RunUnitTest', 'QA')).toBeNull();
  });

  it('QA tier allows a test variant, by its exact name; PRD does not', () => {
    expect(checkToolAllowed('CreateProgramVariant', 'QA')).toBeNull();
    expect(checkToolAllowed('CreateProgramVariants', 'QA')).toMatch(/mutates/);
    expect(checkToolAllowed('CreateProgramVariant', 'PRD')).toMatch(/mutates/);
  });

  it('QA tier allows reads and dump/profile analysis', () => {
    for (const t of reads) {
      expect(checkToolAllowed(t, 'QA')).toBeNull();
    }
  });

  it('PRD tier blocks mutations', () => {
    for (const t of mutations) {
      expect(checkToolAllowed(t, 'PRD')).toMatch(/mutates/);
    }
  });

  it('PRD tier blocks RunUnitTest (no QA allowlist applies)', () => {
    expect(checkToolAllowed('RunUnitTest', 'PRD')).toMatch(/executes ABAP/);
  });

  it('PRD tier blocks runtime execution tools', () => {
    for (const t of runtimeExec) {
      expect(checkToolAllowed(t, 'PRD')).toMatch(/executes ABAP code/);
    }
  });

  it('form renders run the form code: DEV only', () => {
    for (const t of ['RenderSmartForm', 'RenderAdobeForm']) {
      expect(checkToolAllowed(t, 'DEV')).toBeNull();
      expect(checkToolAllowed(t, 'QA')).toMatch(/executes ABAP code/);
      expect(checkToolAllowed(t, 'PRD')).toMatch(/executes ABAP code/);
    }
  });

  it('PRD tier allows reads', () => {
    for (const t of reads) {
      expect(checkToolAllowed(t, 'PRD')).toBeNull();
    }
  });

  // Documents a known, deliberate hole rather than asserting desired behaviour.
  // RuntimeCallDispatch invokes an arbitrary ZMCP_ADT_DISPATCH action; the
  // action name is a runtime argument, so this layer — which sees only the tool
  // name — cannot tell SSF_UPLOAD (write) from SSF_EXISTS (read). If it ever
  // does get blocked, this test should flip, not be deleted quietly.
  it('does NOT yet block RuntimeCallDispatch (known gap, tracked separately)', () => {
    expect(checkToolAllowed('RuntimeCallDispatch', 'PRD')).toBeNull();
  });
});

describe('readonlyGuard — guardTool (uses active profile state)', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('does not throw on DEV tier', () => {
    const { applyProfile, __resetProfileState } = require('../../lib/profile');
    __resetProfileState();
    applyProfile({
      alias: 'HK-DEV',
      sourcePath: '/dev/null',
      envVars: { SAP_TIER: 'DEV' },
      tier: 'DEV',
      readonly: false,
      legacy: false,
    });
    const { guardTool } = require('../../lib/readonlyGuard');
    expect(() => guardTool('UpdateClass')).not.toThrow();
    expect(() => guardTool('CreateTransport')).not.toThrow();
  });

  it('throws McpError on PRD mutation with tier-aware message', () => {
    const { applyProfile, __resetProfileState } = require('../../lib/profile');
    __resetProfileState();
    applyProfile({
      alias: 'HK-PRD',
      sourcePath: '/dev/null',
      envVars: { SAP_TIER: 'PRD' },
      tier: 'PRD',
      readonly: true,
      legacy: false,
    });
    const { guardTool } = require('../../lib/readonlyGuard');
    expect(() => guardTool('UpdateClass')).toThrow(
      /ERR_READONLY_TIER.*HK-PRD.*tier=PRD/s,
    );
  });

  it('throws on QA runtime execution but allows RunUnitTest', () => {
    const { applyProfile, __resetProfileState } = require('../../lib/profile');
    __resetProfileState();
    applyProfile({
      alias: 'HK-QA',
      sourcePath: '/dev/null',
      envVars: { SAP_TIER: 'QA' },
      tier: 'QA',
      readonly: true,
      legacy: false,
    });
    const { guardTool } = require('../../lib/readonlyGuard');
    expect(() => guardTool('RuntimeRunProgramWithProfiling')).toThrow(
      /ERR_READONLY_TIER/,
    );
    expect(() => guardTool('RunUnitTest')).not.toThrow();
  });

  it('always allows ReloadProfile regardless of tier', () => {
    const { applyProfile, __resetProfileState } = require('../../lib/profile');
    __resetProfileState();
    applyProfile({
      alias: 'HK-PRD',
      sourcePath: '/dev/null',
      envVars: { SAP_TIER: 'PRD' },
      tier: 'PRD',
      readonly: true,
      legacy: false,
    });
    const { guardTool } = require('../../lib/readonlyGuard');
    expect(() => guardTool('ReloadProfile')).not.toThrow();
  });

  it('emits legacy marker when no alias is set', () => {
    const { applyProfile, __resetProfileState } = require('../../lib/profile');
    __resetProfileState();
    applyProfile({
      alias: undefined,
      sourcePath: '/dev/null',
      envVars: { SAP_TIER: 'PRD' },
      tier: 'PRD',
      readonly: true,
      legacy: true,
    });
    const { guardTool } = require('../../lib/readonlyGuard');
    expect(() => guardTool('CreateClass')).toThrow(/\(legacy\)/);
  });
});

describe('readonlyGuard — business-action tools', () => {
  const { checkToolAllowed } = require('../../lib/readonlyGuard');
  it.each(['PreviewBusinessAction', 'ExecuteBusinessAction'])(
    '%s: allowed on DEV and QA, blocked on PRD',
    (tool) => {
      expect(checkToolAllowed(tool, 'DEV')).toBeNull();
      expect(checkToolAllowed(tool, 'QA')).toBeNull();
      expect(checkToolAllowed(tool, 'PRD')).toMatch(/blocked on PRD/);
    },
  );
  it.each(['ListBusinessActions', 'RunBusinessQuery'])(
    '%s: allowed on PRD',
    (tool) => {
      expect(checkToolAllowed(tool, 'PRD')).toBeNull();
    },
  );
});

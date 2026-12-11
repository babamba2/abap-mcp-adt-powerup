const dispatch = jest.fn();
jest.mock('../../lib/rfcBackend', () => ({
  callDispatch: (...a: unknown[]) => dispatch(...a),
}));

import { handleCreateBehaviorDefinition } from '../../handlers/behavior_definition/high/handleCreateBehaviorDefinition';
import { handleReadBehaviorDefinition } from '../../handlers/behavior_definition/readonly/handleReadBehaviorDefinition';
import { handleActivateObjects } from '../../handlers/common/high/handleActivateObjects';
import { handleCreateMetadataExtension } from '../../handlers/ddlx/high/handleCreateMetadataExtension';
import { handleCreateServiceBinding } from '../../handlers/service_binding/high/handleCreateServiceBinding';
import { handleGetServiceBinding } from '../../handlers/service_binding/high/handleGetServiceBinding';
import { handleUpdateServiceBinding } from '../../handlers/service_binding/high/handleUpdateServiceBinding';
import { handleUpdateView } from '../../handlers/view/high/handleUpdateView';

const context = { connection: {}, logger: undefined } as any;
const saved = process.env.SAP_SOURCE_BACKEND;
const ok = (result: Record<string, unknown> = {}) => ({
  result: { subrc: 0, message: '', result: JSON.stringify(result) },
});
const sent = () => dispatch.mock.calls.map((c) => c[2]);

beforeEach(() => {
  process.env.SAP_SOURCE_BACKEND = 'odata';
  dispatch.mockReset();
});
afterAll(() => {
  if (saved === undefined) delete process.env.SAP_SOURCE_BACKEND;
  else process.env.SAP_SOURCE_BACKEND = saved;
});

it('UpdateView reads the base hash and saves against it', async () => {
  dispatch
    .mockResolvedValueOnce(ok({ hash: 'H1', data: 'old' }))
    .mockResolvedValueOnce(ok({ saved: true, korrnum: 'K1' }))
    .mockResolvedValueOnce(ok({ activated: true }));
  const r: any = await handleUpdateView(context, {
    view_name: 'zi_a',
    ddl_source: 'a\r\nb',
    transport_request: 'K1',
  });
  await handleActivateObjects(context, {
    objects: [{ name: 'zi_a', type: 'DDLS' }],
    transport_request: 'K1',
  } as any);
  expect(dispatch.mock.calls.pop()?.[2]).toMatchObject({
    op: 'ACTIVATE',
    transport: 'K1',
  });
  expect(sent()).toMatchObject([
    { action: 'WRITE_CDS', op: 'READ', type: 'DDLS', name: 'ZI_A' },
    { action: 'WRITE_CDS', op: 'SAVE', base_hash: 'H1', source: 'a\nb' },
  ]);
  expect(JSON.parse(r.content[0].text)).toMatchObject({
    activated: false,
    transport_request: 'K1',
  });
});

it('a refused save is an error and nothing is activated', async () => {
  dispatch.mockResolvedValueOnce(ok({ hash: 'H1' })).mockResolvedValueOnce({
    result: { subrc: 8, message: 'changed since it was read', result: '{}' },
  });
  const r: any = await handleUpdateView(context, {
    view_name: 'zi_a',
    ddl_source: 'x',
    activate: true,
  });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toContain('changed since it was read');
  expect(dispatch).toHaveBeenCalledTimes(2);
});

it('CreateBehaviorDefinition creates, then reports a failed activation', async () => {
  dispatch.mockResolvedValueOnce(ok({ saved: true })).mockResolvedValueOnce({
    result: {
      subrc: 8,
      message: 'Activation of BDEF ZI_A failed',
      result: JSON.stringify({ errors: [{ type: 'E', text: 'ZI_A: bad' }] }),
    },
  });
  const r: any = await handleCreateBehaviorDefinition(context, {
    name: 'zi_a',
    package_name: '$TMP',
    root_entity: 'ZI_A',
    implementation_type: 'managed',
  });
  expect(sent()[0]).toMatchObject({
    op: 'CREATE',
    type: 'BDEF',
    package: '$TMP',
    implementation_type: 'managed',
  });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toContain('IS created');
  expect(r.content[0].text).toContain('ZI_A: bad');
});

it('ActivateObjects sends CDS types to WRITE_CDS and refuses a mix', async () => {
  dispatch.mockResolvedValue(ok({ activated: true }));
  await handleActivateObjects(context, {
    objects: [{ name: 'zi_a', type: 'DDLS/DF' }],
  });
  expect(sent()[0]).toMatchObject({
    action: 'WRITE_CDS',
    op: 'ACTIVATE',
    objects: [{ type: 'DDLS', name: 'ZI_A' }],
  });
  const r: any = await handleActivateObjects(context, {
    objects: [
      { name: 'zi_a', type: 'DDLS' },
      { name: 'zrep', type: 'PROG' },
    ],
  });
  expect(r.isError).toBe(true);
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it('CreateBehaviorDefinition refuses a foreign root_entity before any call', async () => {
  const r: any = await handleCreateBehaviorDefinition(context, {
    name: 'zi_a',
    package_name: '$TMP',
    root_entity: 'ZI_B',
    implementation_type: 'managed',
  });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toContain('root_entity ZI_B');
  expect(dispatch).not.toHaveBeenCalled();
});

it('CreateMetadataExtension activates by default', async () => {
  dispatch.mockResolvedValue(ok({ saved: true }));
  await handleCreateMetadataExtension(context, {
    name: 'zc_a',
    package_name: '$TMP',
  });
  expect(sent()).toMatchObject([{ op: 'CREATE' }, { op: 'ACTIVATE' }]);
});

it('ReadBehaviorDefinition reads through WRITE_CDS and reports the version', async () => {
  dispatch.mockResolvedValue(ok({ data: 'managed;\n', version: 'I' }));
  const r: any = await handleReadBehaviorDefinition(context, {
    behavior_definition_name: 'zi_a',
    version: 'inactive',
  });
  expect(sent()[0]).toMatchObject({ op: 'READ', type: 'BDEF', version: 'I' });
  expect(JSON.parse(r.content[0].text)).toMatchObject({
    version: 'inactive',
    source_code: 'managed;\r\n',
  });
});

it('CreateServiceBinding creates, activates and does not publish', async () => {
  dispatch.mockResolvedValue(ok({ saved: true }));
  const r: any = await handleCreateServiceBinding(context, {
    service_binding_name: 'zui_a',
    service_definition_name: 'zsd_a',
    package_name: '$TMP',
  });
  expect(sent()).toMatchObject([
    {
      op: 'CREATE',
      type: 'SRVB',
      service_definition: 'ZSD_A',
      binding_version: 'V4',
      category: '1',
    },
    { op: 'ACTIVATE', objects: [{ type: 'SRVB', name: 'ZUI_A' }] },
  ]);
  expect(JSON.parse(r.content[0].text).published).toBe(false);
});

it('GetServiceBinding returns the binding as an object', async () => {
  dispatch.mockResolvedValue(
    ok({ data: JSON.stringify({ content: { bind_type: 'ODATA' } }) }),
  );
  const r: any = await handleGetServiceBinding(context, {
    service_binding_name: 'zui_a',
  });
  expect(JSON.parse(r.content[0].text).payload).toEqual({
    content: { bind_type: 'ODATA' },
  });
});

it('CreateServiceBinding honors service_binding_version, refuses a conflict', async () => {
  const base = {
    service_binding_name: 'zui_a',
    service_definition_name: 'zsd_a',
    package_name: '$TMP',
    activate: false,
  };
  const bad: any = await handleCreateServiceBinding(context, {
    ...base,
    binding_type: 'ODataV4',
    service_binding_version: 'V2',
  });
  expect(bad.isError).toBe(true);
  expect(dispatch).not.toHaveBeenCalled();
  dispatch.mockResolvedValue(ok({ saved: true }));
  await handleCreateServiceBinding(context, {
    ...base,
    service_binding_version: 'V2',
  });
  expect(sent()[0]).toMatchObject({ binding_version: 'V2' });
});

const publishArgs = {
  service_binding_name: 'zui_a',
  desired_publication_state: 'published' as const,
  service_type: 'ODataV4' as const,
  service_name: 'zui_a',
};

it('UpdateServiceBinding publishes and reports the state read back', async () => {
  dispatch.mockResolvedValue(ok({ published: true, changed: true }));
  const r: any = await handleUpdateServiceBinding(context, publishArgs);
  expect(sent()[0]).toMatchObject({ op: 'PUBLISH', name: 'ZUI_A' });
  expect(JSON.parse(r.content[0].text)).toMatchObject({
    publication_state: 'published',
    changed: true,
  });
});

it('UpdateServiceBinding fails when the state is not confirmed, refuses V2', async () => {
  dispatch.mockResolvedValue(ok({}));
  const r: any = await handleUpdateServiceBinding(context, {
    ...publishArgs,
    desired_publication_state: 'unpublished',
  });
  expect(r.isError).toBe(true);
  dispatch.mockClear();
  const v2: any = await handleUpdateServiceBinding(context, {
    ...publishArgs,
    service_type: 'ODataV2',
  });
  expect(v2.isError).toBe(true);
  expect(dispatch).not.toHaveBeenCalled();
});

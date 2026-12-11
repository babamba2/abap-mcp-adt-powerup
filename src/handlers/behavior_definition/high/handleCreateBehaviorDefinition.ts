/**
 * CreateBehaviorDefinition Handler - ABAP Behavior Definition Creation via ADT API
 */

import type {
  BehaviorDefinitionImplementationType,
  IBehaviorDefinitionConfig,
} from '@babamba2/mcp-abap-adt-clients';
import { getSourceBackend } from '../../../lib/adtBlock';
import { createCdsViaOData } from '../../../lib/cdsWrite';
import { createAdtClient } from '../../../lib/clients';
import type { HandlerContext } from '../../../lib/handlers/interfaces';
import {
  assertNoCheckErrors,
  runSyntaxCheck,
} from '../../../lib/preCheckBeforeActivation';
import { return_error, return_response } from '../../../lib/utils';
import { validateTransportRequest } from '../../../utils/transportValidation.js';

export const TOOL_DEFINITION = {
  name: 'CreateBehaviorDefinition',
  available_in: ['onprem', 'cloud'] as const,
  description:
    'Create a new ABAP Behavior Definition (BDEF) in SAP system. Defines RAP business object behavior: CRUD operations, validations, determinations, actions, and draft handling.',
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description:
          'Behavior Definition name (usually same as Root Entity name)',
      },
      description: {
        type: 'string',
        description: 'Description',
      },
      package_name: {
        type: 'string',
        description: 'Package name',
      },
      transport_request: {
        type: 'string',
        description: 'Transport request number',
      },
      root_entity: {
        type: 'string',
        description: 'Root Entity name (CDS View name)',
      },
      implementation_type: {
        type: 'string',
        description:
          "Implementation type: 'Managed', 'Unmanaged', 'Abstract', 'Projection'",
        enum: ['Managed', 'Unmanaged', 'Abstract', 'Projection'],
      },
      activate: {
        type: 'boolean',
        description: 'Activate after creation. Default: true',
      },
    },
    required: ['name', 'package_name', 'root_entity', 'implementation_type'],
  },
} as const;

interface CreateBehaviorDefinitionArgs {
  name: string;
  description?: string;
  package_name: string;
  transport_request?: string;
  root_entity: string;
  implementation_type: BehaviorDefinitionImplementationType;
  activate?: boolean;
}

export async function handleCreateBehaviorDefinition(
  context: HandlerContext,
  params: any,
) {
  if (getSourceBackend() === 'odata') {
    // SAP names a behavior definition after its root entity
    const root = params?.root_entity?.toUpperCase();
    if (root && root !== params?.name?.toUpperCase()) {
      return return_error(
        new Error(
          `root_entity ${root} differs from name ${params?.name}: a behavior definition is named after its root entity. Nothing changed.`,
        ),
      );
    }
    return createCdsViaOData(context.connection, {
      type: 'BDEF',
      name: params?.name,
      packageName: params?.package_name,
      transport: params?.transport_request,
      description: params?.description,
      implementationType: params?.implementation_type,
      activate: params?.activate !== false,
    });
  }
  const { connection, logger } = context;
  const args: CreateBehaviorDefinitionArgs = params;

  if (
    !args.name ||
    !args.package_name ||
    !args.root_entity ||
    !args.implementation_type
  ) {
    return return_error(new Error('Missing required parameters'));
  }

  try {
    validateTransportRequest(args.package_name, args.transport_request);
  } catch (error) {
    return return_error(error as Error);
  }

  const name = args.name.toUpperCase();
  // Get connection from session context (set by ProtocolHandler)
  // Connection is managed and cached per session, with proper token refresh via AuthBroker
  logger?.info(`Starting BDEF creation: ${name}`);

  try {
    const client = createAdtClient(connection, logger);
    const shouldActivate = args.activate !== false;

    // Create - using types from adt-clients
    const createConfig: Pick<
      IBehaviorDefinitionConfig,
      | 'name'
      | 'description'
      | 'packageName'
      | 'transportRequest'
      | 'rootEntity'
      | 'implementationType'
    > = {
      name,
      description: args.description || name,
      packageName: args.package_name,
      transportRequest: args.transport_request || '',
      rootEntity: args.root_entity,
      implementationType: args.implementation_type,
    };
    await client.getBehaviorDefinition().create(createConfig);

    // Lock - using types from adt-clients
    const lockConfig: Pick<IBehaviorDefinitionConfig, 'name'> = { name };
    const lockHandle = await client.getBehaviorDefinition().lock(lockConfig);

    try {
      // Post-create syntax check on the staged inactive version.
      // Surfaces ALL compile errors with structured diagnostics.
      const checkResult = await runSyntaxCheck(
        { connection, logger },
        { kind: 'behaviorDefinition', name },
      );
      assertNoCheckErrors(checkResult, 'Behavior Definition', name);

      // Unlock - using types from adt-clients
      const unlockConfig: Pick<IBehaviorDefinitionConfig, 'name'> = {
        name,
      };
      await client.getBehaviorDefinition().unlock(unlockConfig, lockHandle);

      // Activate if requested - using types from adt-clients
      if (shouldActivate) {
        const activateConfig: Pick<IBehaviorDefinitionConfig, 'name'> = {
          name,
        };
        await client.getBehaviorDefinition().activate(activateConfig);
      }
    } catch (error) {
      // Unlock on error (principle 1: if lock was done, unlock is mandatory)
      try {
        const unlockConfig: Pick<IBehaviorDefinitionConfig, 'name'> = {
          name,
        };
        await client.getBehaviorDefinition().unlock(unlockConfig, lockHandle);
      } catch (unlockError) {
        logger?.error(
          `Failed to unlock behavior definition after error: ${unlockError instanceof Error ? unlockError.message : String(unlockError)}`,
        );
      }
      // Principle 2: first error and exit
      throw error;
    }

    const result = {
      success: true,
      name: name,
      package_name: args.package_name,
      type: 'BDEF',
      message: shouldActivate
        ? `Behavior Definition ${name} created and activated successfully`
        : `Behavior Definition ${name} created successfully`,
    };
    logger?.info(`✅ CreateBehaviorDefinition completed successfully: ${name}`);

    return return_response({
      data: JSON.stringify(result, null, 2),
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {} as any,
    });
  } catch (error: any) {
    // PreCheck syntax-check failures carry full structured diagnostics —
    // forward them as-is so the caller sees every error with line numbers.
    if (error?.isPreCheckFailure) {
      logger?.error(`Error creating BDEF ${name}: ${error.message}`);
      return return_error(error);
    }
    logger?.error(`Error creating BDEF ${name}: ${error?.message || error}`);
    return return_error(error);
  }
}

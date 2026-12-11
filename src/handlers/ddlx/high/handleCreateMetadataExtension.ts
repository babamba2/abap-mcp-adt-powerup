/**
 * CreateMetadataExtension Handler - ABAP Metadata Extension Creation via ADT API
 */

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
  name: 'CreateMetadataExtension',
  available_in: ['onprem', 'cloud'] as const,
  description:
    'Create a new ABAP Metadata Extension (DDLX) in SAP system. Defines Fiori UI annotations, field labels, search help, and list/object page layout for CDS views.',
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description: 'Metadata Extension name',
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
      activate: {
        type: 'boolean',
        description: 'Activate after creation. Default: true',
      },
    },
    required: ['name', 'package_name'],
  },
} as const;

interface CreateMetadataExtensionArgs {
  name: string;
  description?: string;
  package_name: string;
  transport_request?: string;
  activate?: boolean;
}

export async function handleCreateMetadataExtension(
  context: HandlerContext,
  params: any,
) {
  if (getSourceBackend() === 'odata') {
    return createCdsViaOData(context.connection, {
      type: 'DDLX',
      name: params?.name,
      packageName: params?.package_name,
      transport: params?.transport_request,
      description: params?.description,
      activate: params?.activate !== false,
    });
  }
  const { connection, logger } = context;
  const args: CreateMetadataExtensionArgs = params;
  if (!args.name || !args.package_name) {
    return return_error(new Error('Missing required parameters'));
  }

  try {
    validateTransportRequest(args.package_name, args.transport_request);
  } catch (error) {
    return return_error(error as Error);
  }

  const name = args.name.toUpperCase();

  logger?.info(`Starting DDLX creation: ${name}`);

  try {
    const client = createAdtClient(connection);
    const shouldActivate = args.activate !== false;

    // Create
    await client.getMetadataExtension().create({
      name,
      description: args.description || name,
      packageName: args.package_name,
      transportRequest: args.transport_request || '',
    });

    // Lock
    const lockHandle = await client.getMetadataExtension().lock({ name: name });

    try {
      // Post-create syntax check on the staged inactive version.
      // Surfaces ALL compile errors with structured diagnostics.
      // NOTE: SAP's /checkruns reporter is known to be weak for DDLX
      // — this may return empty for some error classes.
      const checkResult = await runSyntaxCheck(
        { connection, logger },
        { kind: 'metadataExtension', name },
      );
      assertNoCheckErrors(checkResult, 'Metadata Extension', name);

      // Unlock
      await client.getMetadataExtension().unlock({ name: name }, lockHandle);

      // Activate if requested
      if (shouldActivate) {
        await client.getMetadataExtension().activate({ name: name });
      }
    } catch (error) {
      // Unlock on error (principle 1: if lock was done, unlock is mandatory)
      try {
        await client.getMetadataExtension().unlock({ name: name }, lockHandle);
      } catch (unlockError) {
        logger?.error(
          `Failed to unlock metadata extension after error: ${unlockError instanceof Error ? unlockError.message : String(unlockError)}`,
        );
      }
      // Principle 2: first error and exit
      throw error;
    }

    const result = {
      success: true,
      name: name,
      package_name: args.package_name,
      type: 'DDLX',
      message: shouldActivate
        ? `Metadata Extension ${name} created and activated successfully`
        : `Metadata Extension ${name} created successfully`,
    };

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
      logger?.error(`Error creating DDLX ${name}: ${error.message}`);
      return return_error(error);
    }
    logger?.error(`Error creating DDLX ${name}: ${error?.message || error}`);
    return return_error(error);
  }
}

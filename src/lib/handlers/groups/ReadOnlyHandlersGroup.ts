import {
  handleReadBehaviorDefinition,
  TOOL_DEFINITION as ReadBehaviorDefinition_Tool,
} from '../../../handlers/behavior_definition/readonly/handleReadBehaviorDefinition';
import {
  handleReadBehaviorImplementation,
  TOOL_DEFINITION as ReadBehaviorImplementation_Tool,
} from '../../../handlers/behavior_implementation/readonly/handleReadBehaviorImplementation';
import {
  handleReadClass,
  TOOL_DEFINITION as ReadClass_Tool,
} from '../../../handlers/class/readonly/handleReadClass';
import {
  handleReadDataElement,
  TOOL_DEFINITION as ReadDataElement_Tool,
} from '../../../handlers/data_element/readonly/handleReadDataElement';
import {
  handleReadDomain,
  TOOL_DEFINITION as ReadDomain_Tool,
} from '../../../handlers/domain/readonly/handleReadDomain';
import {
  TOOL_DEFINITION as GetBadiImplementations_Tool,
  handleGetBadiImplementations,
} from '../../../handlers/enhancement/readonly/handleGetBadiImplementations';
import {
  TOOL_DEFINITION as GetEnhancementImpl_Tool,
  handleGetEnhancementImpl,
} from '../../../handlers/enhancement/readonly/handleGetEnhancementImpl';
import {
  TOOL_DEFINITION as GetEnhancementSpot_Tool,
  handleGetEnhancementSpot,
} from '../../../handlers/enhancement/readonly/handleGetEnhancementSpot';
import {
  TOOL_DEFINITION as GetEnhancements_Tool,
  handleGetEnhancements,
} from '../../../handlers/enhancement/readonly/handleGetEnhancements';
import {
  handleReadFunctionGroup,
  TOOL_DEFINITION as ReadFunctionGroup_Tool,
} from '../../../handlers/function_group/readonly/handleReadFunctionGroup';
import {
  handleReadFunctionModule,
  TOOL_DEFINITION as ReadFunctionModule_Tool,
} from '../../../handlers/function_module/readonly/handleReadFunctionModule';
// Import readonly handlers - GUI Status
import {
  TOOL_DEFINITION as GetGuiStatusList_Tool,
  handleGetGuiStatusList,
} from '../../../handlers/gui_status/readonly/handleGetGuiStatusList';
import {
  handleReadGuiStatus,
  TOOL_DEFINITION as ReadGuiStatus_Tool,
} from '../../../handlers/gui_status/readonly/handleReadGuiStatus';
import {
  TOOL_DEFINITION as GetInclude_Tool,
  handleGetInclude,
} from '../../../handlers/include/readonly/handleGetInclude';
import {
  TOOL_DEFINITION as GetIncludesList_Tool,
  handleGetIncludesList,
} from '../../../handlers/include/readonly/handleGetIncludesList';
import {
  handleReadInterface,
  TOOL_DEFINITION as ReadInterface_Tool,
} from '../../../handlers/interface/readonly/handleReadInterface';
// Import readonly handlers - Message class (SE91)
import {
  handleReadMessageClass,
  TOOL_DEFINITION as ReadMessageClass_Tool,
} from '../../../handlers/message_class/readonly/handleReadMessageClass';
import {
  handleReadMetadataExtension,
  TOOL_DEFINITION as ReadMetadataExtension_Tool,
} from '../../../handlers/metadata_extension/readonly/handleReadMetadataExtension';
import {
  TOOL_DEFINITION as GetPackageContents_Tool,
  handleGetPackageContents,
} from '../../../handlers/package/readonly/handleGetPackageContents';
import {
  handleReadPackage,
  TOOL_DEFINITION as ReadPackage_Tool,
} from '../../../handlers/package/readonly/handleReadPackage';
import {
  TOOL_DEFINITION as GetProgFullCode_Tool,
  handleGetProgFullCode,
} from '../../../handlers/program/readonly/handleGetProgFullCode';
import {
  handleReadProgram,
  TOOL_DEFINITION as ReadProgram_Tool,
} from '../../../handlers/program/readonly/handleReadProgram';
// Import readonly handlers - Screen (Dynpro)
import {
  TOOL_DEFINITION as GetScreensList_Tool,
  handleGetScreensList,
} from '../../../handlers/screen/readonly/handleGetScreensList';
import {
  handleReadScreen,
  TOOL_DEFINITION as ReadScreen_Tool,
} from '../../../handlers/screen/readonly/handleReadScreen';
import {
  handleReadServiceBinding,
  TOOL_DEFINITION as ReadServiceBinding_Tool,
} from '../../../handlers/service_binding/readonly/handleReadServiceBinding';
import {
  handleReadServiceDefinition,
  TOOL_DEFINITION as ReadServiceDefinition_Tool,
} from '../../../handlers/service_definition/readonly/handleReadServiceDefinition';
import {
  handleReadStructure,
  TOOL_DEFINITION as ReadStructure_Tool,
} from '../../../handlers/structure/readonly/handleReadStructure';
import {
  TOOL_DEFINITION as GetAdobeFormContent_Tool,
  handleGetAdobeFormContent,
} from '../../../handlers/system/readonly/handleGetAdobeFormContent';
import {
  TOOL_DEFINITION as GetAreaMenu_Tool,
  handleGetAreaMenu,
} from '../../../handlers/system/readonly/handleGetAreaMenu';
import {
  TOOL_DEFINITION as GetIconImages_Tool,
  handleGetIconImages,
} from '../../../handlers/system/readonly/handleGetIconImages';
import {
  TOOL_DEFINITION as GetJobUsage_Tool,
  handleGetJobUsage,
} from '../../../handlers/system/readonly/handleGetJobUsage';
import {
  TOOL_DEFINITION as GetObjectVersionSource_Tool,
  handleGetObjectVersionSource,
} from '../../../handlers/system/readonly/handleGetObjectVersionSource';
import {
  TOOL_DEFINITION as GetObjectVersions_Tool,
  handleGetObjectVersions,
} from '../../../handlers/system/readonly/handleGetObjectVersions';
import {
  TOOL_DEFINITION as GetRemoteJobLog_Tool,
  handleGetRemoteJobLog,
} from '../../../handlers/system/readonly/handleGetRemoteJobLog';
import {
  TOOL_DEFINITION as GetSmartFormContent_Tool,
  handleGetSmartFormContent,
} from '../../../handlers/system/readonly/handleGetSmartFormContent';
import {
  TOOL_DEFINITION as GetSmartFormLayout_Tool,
  handleGetSmartFormLayout,
} from '../../../handlers/system/readonly/handleGetSmartFormLayout';
import {
  TOOL_DEFINITION as GetStandardText_Tool,
  handleGetStandardText,
} from '../../../handlers/system/readonly/handleGetStandardText';
import {
  TOOL_DEFINITION as GetTcodeUsage_Tool,
  handleGetTcodeUsage,
} from '../../../handlers/system/readonly/handleGetTcodeUsage';
import {
  handleRenderAdobeForm,
  TOOL_DEFINITION as RenderAdobeForm_Tool,
} from '../../../handlers/system/readonly/handleRenderAdobeForm';
import {
  handleRenderAdobeXdp,
  TOOL_DEFINITION as RenderAdobeXdp_Tool,
} from '../../../handlers/system/readonly/handleRenderAdobeXdp';
import {
  handleRenderSmartForm,
  TOOL_DEFINITION as RenderSmartForm_Tool,
} from '../../../handlers/system/readonly/handleRenderSmartForm';
import {
  TOOL_DEFINITION as GetRemoteTableContents_Tool,
  handleGetRemoteTableContents,
} from '../../../handlers/table/readonly/handleGetRemoteTableContents';
import {
  TOOL_DEFINITION as GetTableContents_Tool,
  handleGetTableContents,
} from '../../../handlers/table/readonly/handleGetTableContents';
import {
  handleReadTable,
  TOOL_DEFINITION as ReadTable_Tool,
} from '../../../handlers/table/readonly/handleReadTable';
import {
  TOOL_DEFINITION as GetTransport_Tool,
  handleGetTransport,
} from '../../../handlers/transport/readonly/handleGetTransport';
import {
  handleListTransports,
  TOOL_DEFINITION as ListTransports_Tool,
} from '../../../handlers/transport/readonly/handleListTransports';
import {
  handleReadView,
  TOOL_DEFINITION as ReadView_Tool,
} from '../../../handlers/view/readonly/handleReadView';
import { BaseHandlerGroup } from '../base/BaseHandlerGroup.js';
import type { HandlerEntry } from '../interfaces.js';

/**
 * Handler group for all readonly (read-only) handlers.
 * Contains handlers that only read data without modifying the ABAP system.
 */
export class ReadOnlyHandlersGroup extends BaseHandlerGroup {
  protected groupName = 'ReadOnlyHandlers';

  /**
   * Gets all readonly handler entries
   */
  getHandlers(): HandlerEntry[] {
    return [
      // Existing readonly handlers
      {
        toolDefinition: GetTableContents_Tool,
        handler: (args: any) => handleGetTableContents(this.context, args),
      },
      {
        toolDefinition: GetRemoteTableContents_Tool,
        handler: (args: any) =>
          handleGetRemoteTableContents(this.context, args),
      },
      {
        toolDefinition: GetRemoteJobLog_Tool,
        handler: (args: any) => handleGetRemoteJobLog(this.context, args),
      },
      {
        toolDefinition: GetPackageContents_Tool,
        handler: (args: any) => handleGetPackageContents(this.context, args),
      },
      {
        toolDefinition: GetInclude_Tool,
        handler: (args: any) => handleGetInclude(this.context, args),
      },
      {
        toolDefinition: GetIncludesList_Tool,
        handler: (args: any) => handleGetIncludesList(this.context, args),
      },
      {
        toolDefinition: GetEnhancements_Tool,
        handler: (args: any) => handleGetEnhancements(this.context, args),
      },
      {
        toolDefinition: GetEnhancementSpot_Tool,
        handler: (args: any) => handleGetEnhancementSpot(this.context, args),
      },
      {
        toolDefinition: GetEnhancementImpl_Tool,
        handler: (args: any) => handleGetEnhancementImpl(this.context, args),
      },
      {
        toolDefinition: GetBadiImplementations_Tool,
        handler: (args: any) =>
          handleGetBadiImplementations(this.context, args),
      },
      {
        toolDefinition: GetTcodeUsage_Tool,
        handler: (args: any) => handleGetTcodeUsage(this.context, args),
      },
      {
        toolDefinition: GetObjectVersions_Tool,
        handler: (args: any) => handleGetObjectVersions(this.context, args),
      },
      {
        toolDefinition: GetObjectVersionSource_Tool,
        handler: (args: any) =>
          handleGetObjectVersionSource(this.context, args),
      },
      {
        toolDefinition: GetJobUsage_Tool,
        handler: (args: any) => handleGetJobUsage(this.context, args),
      },
      {
        toolDefinition: GetAreaMenu_Tool,
        handler: (args: any) => handleGetAreaMenu(this.context, args),
      },
      {
        toolDefinition: GetSmartFormLayout_Tool,
        handler: (args: any) => handleGetSmartFormLayout(this.context, args),
      },
      {
        toolDefinition: GetSmartFormContent_Tool,
        handler: (args: any) => handleGetSmartFormContent(this.context, args),
      },
      {
        toolDefinition: RenderSmartForm_Tool,
        handler: (args: any) => handleRenderSmartForm(this.context, args),
      },
      {
        toolDefinition: GetAdobeFormContent_Tool,
        handler: (args: any) => handleGetAdobeFormContent(this.context, args),
      },
      {
        toolDefinition: RenderAdobeForm_Tool,
        handler: (args: any) => handleRenderAdobeForm(this.context, args),
      },
      {
        toolDefinition: RenderAdobeXdp_Tool,
        handler: (args: any) => handleRenderAdobeXdp(this.context, args),
      },
      {
        toolDefinition: GetIconImages_Tool,
        handler: (args: any) => handleGetIconImages(this.context, args),
      },
      {
        toolDefinition: GetStandardText_Tool,
        handler: (args: any) => handleGetStandardText(this.context, args),
      },
      {
        toolDefinition: GetTransport_Tool,
        handler: (args: any) => handleGetTransport(this.context, args),
      },
      {
        toolDefinition: ListTransports_Tool,
        handler: (args: any) => handleListTransports(this.context, args),
      },
      {
        toolDefinition: GetProgFullCode_Tool,
        handler: (args: any) => handleGetProgFullCode(this.context, args),
      },
      // Read object source + metadata handlers
      {
        toolDefinition: ReadClass_Tool,
        handler: (args: any) => handleReadClass(this.context, args),
      },
      {
        toolDefinition: ReadInterface_Tool,
        handler: (args: any) => handleReadInterface(this.context, args),
      },
      {
        toolDefinition: ReadProgram_Tool,
        handler: (args: any) => handleReadProgram(this.context, args),
      },
      {
        toolDefinition: ReadMessageClass_Tool,
        handler: (args: any) => handleReadMessageClass(this.context, args),
      },
      {
        toolDefinition: ReadTable_Tool,
        handler: (args: any) => handleReadTable(this.context, args),
      },
      {
        toolDefinition: ReadStructure_Tool,
        handler: (args: any) => handleReadStructure(this.context, args),
      },
      {
        toolDefinition: ReadView_Tool,
        handler: (args: any) => handleReadView(this.context, args),
      },
      {
        toolDefinition: ReadDomain_Tool,
        handler: (args: any) => handleReadDomain(this.context, args),
      },
      {
        toolDefinition: ReadDataElement_Tool,
        handler: (args: any) => handleReadDataElement(this.context, args),
      },
      {
        toolDefinition: ReadFunctionModule_Tool,
        handler: (args: any) => handleReadFunctionModule(this.context, args),
      },
      {
        toolDefinition: ReadFunctionGroup_Tool,
        handler: (args: any) => handleReadFunctionGroup(this.context, args),
      },
      {
        toolDefinition: ReadPackage_Tool,
        handler: (args: any) => handleReadPackage(this.context, args),
      },
      {
        toolDefinition: ReadServiceDefinition_Tool,
        handler: (args: any) => handleReadServiceDefinition(this.context, args),
      },
      {
        toolDefinition: ReadMetadataExtension_Tool,
        handler: (args: any) => handleReadMetadataExtension(this.context, args),
      },
      {
        toolDefinition: ReadBehaviorDefinition_Tool,
        handler: (args: any) =>
          handleReadBehaviorDefinition(this.context, args),
      },
      {
        toolDefinition: ReadBehaviorImplementation_Tool,
        handler: (args: any) =>
          handleReadBehaviorImplementation(this.context, args),
      },
      {
        toolDefinition: ReadServiceBinding_Tool,
        handler: (args: any) => handleReadServiceBinding(this.context, args),
      },
      // Screen (Dynpro) readonly handlers
      {
        toolDefinition: ReadScreen_Tool,
        handler: (args: any) => handleReadScreen(this.context, args),
      },
      {
        toolDefinition: GetScreensList_Tool,
        handler: (args: any) => handleGetScreensList(this.context, args),
      },
      // GUI Status readonly handlers
      {
        toolDefinition: ReadGuiStatus_Tool,
        handler: (args: any) => handleReadGuiStatus(this.context, args),
      },
      {
        toolDefinition: GetGuiStatusList_Tool,
        handler: (args: any) => handleGetGuiStatusList(this.context, args),
      },
    ];
  }
}

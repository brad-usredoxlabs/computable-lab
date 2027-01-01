import {registerComponentCatalogueTool} from './componentCatalogueTool.js';
/**
 * Aggregator that registers all MCP tools on the server.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AppContext } from '../../server.js';
import type { ToolRegistry } from '../../ai/ToolRegistry.js';
import { registerRecordTools } from './recordTools.js';
import { registerOwnershipPolicyTools } from './ownershipPolicyTools.js';
import { registerSchemaTools } from './schemaTools.js';
import { registerValidationTools } from './validationTools.js';
import { registerTreeTools } from './treeTools.js';
import { registerLibraryTools } from './libraryTools.js';
import { registerOntologyTools } from './ontologyTools.js';
import { registerResolveTool } from './resolveTool.js';
import { registerGitTools } from './gitTools.js';
import { registerNcbiTools } from './ncbiTools.js';
import { registerUniprotTools } from './uniprotTools.js';
import { registerPdbTools } from './pdbTools.js';
import { registerReactomeTools } from './reactomeTools.js';
import { registerChemTools } from './chemTools.js';
import { registerEuropmcTools } from './europmcTools.js';
import { registerProtocolTools } from './protocolTools.js';
import { registerExecutionTools } from './executionTools.js';
import { registerComponentTools } from './componentTools.js';
import { registerAiPlanningTools } from './aiPlanningTools.js';
import { registerVendorDocumentTools } from './vendorDocumentTools.js';
import { registerVendorPdfTools } from './vendorPdfTools.js';
import { registerVendorProtocolCandidateTools } from './vendorProtocolCandidateTools.js';
import { registerVendorProtocolEventGraphDraftTools } from './vendorProtocolEventGraphDraftTools.js';
import { registerVendorProtocolEventGraphPromotionTools } from './vendorProtocolEventGraphPromotionTools.js';
import { registerLabwareSpecCandidateTools } from './labwareSpecCandidateTools.js';
import { registerLabwareSpecPromotionTools } from './labwareSpecPromotionTools.js';
import { registerOpentronsLabwareDefinitionTools } from './opentronsLabwareDefinitionTools.js';
import { registerExaTools } from './exaTools.js';
import { registerRunWorkspaceAiTools } from './runWorkspaceAiTools.js';
import { registerIngestionAiTools } from './ingestionAiTools.js';
import { registerMaterialsAiTools } from './materialsAiTools.js';
import { registerEvidencePipelineTools } from './evidencePipelineTools.js';
import {registerSourceTools} from './sourceTools.js';
import { registerGraphTools } from './graphTools.js';
import { registerWorkspaceActionTools } from './workspaceActionTools.js';

export function registerAllTools(server: McpServer, ctx: AppContext, registry?: ToolRegistry): void {
  registerComponentCatalogueTool(server, ctx, registry);
  registerRecordTools(server, ctx, registry);
  registerOwnershipPolicyTools(server, ctx, registry);
  registerSchemaTools(server, ctx, registry);
  registerValidationTools(server, ctx, registry);
  registerTreeTools(server, ctx, registry);
  registerLibraryTools(server, ctx, registry);
  registerOntologyTools(server, registry);
  registerResolveTool(server, ctx, registry);
  registerGitTools(server, ctx, registry);

  // External knowledge base tools
  registerNcbiTools(server, registry);
  registerUniprotTools(server, registry);
  registerPdbTools(server, registry);
  registerReactomeTools(server, registry);
  registerChemTools(server, registry);
  registerEuropmcTools(server, registry);

  // Protocol management & execution pipeline tools
  registerProtocolTools(server, ctx, registry);
  registerComponentTools(server, ctx, registry);
  registerExecutionTools(server, ctx, registry);
  registerAiPlanningTools(server, ctx, registry);
  registerVendorDocumentTools(server, ctx, registry);
  registerVendorPdfTools(server, ctx, registry);
  registerVendorProtocolCandidateTools(server, ctx, registry);
  registerVendorProtocolEventGraphDraftTools(server, ctx, registry);
  registerVendorProtocolEventGraphPromotionTools(server, ctx, registry);
  registerLabwareSpecCandidateTools(server, ctx, registry);
  registerLabwareSpecPromotionTools(server, ctx, registry);
  registerOpentronsLabwareDefinitionTools(server, ctx, registry);
  registerExaTools(server, ctx, registry);
  registerRunWorkspaceAiTools(server, ctx, registry);
  registerIngestionAiTools(server, ctx, registry);
  registerMaterialsAiTools(server, ctx, registry);
  registerEvidencePipelineTools(server, ctx, registry);
  registerGraphTools(server, ctx, registry);
  registerSourceTools(server, ctx, registry);
  registerWorkspaceActionTools(server, ctx, registry);
}

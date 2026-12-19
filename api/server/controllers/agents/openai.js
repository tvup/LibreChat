const { nanoid } = require('nanoid');
const {
  withRefusedMCP,
  validateRequest,
  createErrorResponse,
  AgentRunEnvelopeError,
  createAgentRunEnvelope,
  createAgentModelHandlers,
  createRemoteAgentExecutor,
  isChatCompletionValidationFailure,
  withChatCompletionOutputAdmission,
} = require('@librechat/api');
const { findAccessibleResources } = require('~/server/services/PermissionService');
const remoteAgentPorts = require('~/server/controllers/agents/remote');
const db = require('~/models');

const { getAgent } = remoteAgentPorts.deps;
const executor = createRemoteAgentExecutor(remoteAgentPorts.deps);

/**
 * Send an error response in OpenAI format
 */
function sendErrorResponse(
  res,
  statusCode,
  message,
  type = 'invalid_request_error',
  code = null,
  cause = undefined,
) {
  res.status(statusCode).json(withRefusedMCP(createErrorResponse(message, type, code), cause));
}

/**
 * OpenAI-compatible chat completions ingress adapter for agents.
 * Authentication and remote-agent authorization have already run in route middleware.
 *
 * POST /v1/chat/completions
 */
const handleOpenAIChatCompletion = async (req, res) => {
  const receivedAt = Date.now();
  const validation = validateRequest(req.body, {
    admitsWorkspaceDecisions: true,
    agent: req.agent,
  });
  if (isChatCompletionValidationFailure(validation)) {
    return sendErrorResponse(res, 400, validation.error);
  }

  let envelope;
  try {
    envelope = createAgentRunEnvelope({
      protocol: 'chat.completions',
      requestId: req.requestId ?? req.id ?? `agent-run-${nanoid()}`,
      receivedAt,
      principal: req.tenantId == null ? req.user : { ...req.user, tenantId: req.tenantId },
      payload: validation.request,
    });
  } catch (error) {
    if (error instanceof AgentRunEnvelopeError) {
      return sendErrorResponse(res, 400, error.message, 'invalid_request_error');
    }
    throw error;
  }

  return executor.chat(envelope, remoteAgentPorts.chat(envelope, { req, res }));
//  return executeOpenAIChatCompletion(envelope, { req, res });
};

/**
 * List available agents as models (filtered by remote access permissions)
 *
 * GET /v1/models
 */
const ListModelsController = async (req, res) => {
  try {
    const userId = req.user?.id;
    const userRole = req.user?.role;

    if (!userId) {
      return sendErrorResponse(res, 401, 'Authentication required', 'auth_error');
    }

    // Find agents the user has remote access to (VIEW permission on REMOTE_AGENT)
    const accessibleAgentIds = await findAccessibleResources({
      userId,
      role: userRole,
      resourceType: ResourceType.REMOTE_AGENT,
      requiredPermissions: PermissionBits.VIEW,
    });

    // Get the accessible agents
    let agents = [];
    if (accessibleAgentIds.length > 0) {
      agents = await db.getAgentModelSummaries(accessibleAgentIds);
    }

    const models = agents.map((agent) => ({
      id: agent.id,
      object: 'model',
      created: Math.floor(new Date(agent.createdAt || Date.now()).getTime() / 1000),
      owned_by: 'librechat',
      permission: [],
      root: agent.id,
      parent: null,
      // LibreChat extensions
      name: agent.name,
      description: agent.description,
      provider: agent.provider,
      context_length: agent.model_parameters?.maxContextTokens,
      model: agent.model,
    }));

    res.json({
      object: 'list',
      data: models,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Failed to list models';
    logger.error('[OpenAI API] Error listing models:', getSafeErrorMetadata(error));
    sendErrorResponse(res, 500, errorMessage, 'server_error');
  }
};

/** GET /v1/models and GET /v1/models/:model */
const models = createAgentModelHandlers({
  getAgent,
  findAccessibleResources,
  getAgentModelSummaries: db.getAgentModelSummaries,
});

module.exports = {
  OpenAIChatCompletionController: withChatCompletionOutputAdmission(handleOpenAIChatCompletion),
  ListModelsController: models.listChatModels,
  GetModelController: models.getChatModel,
};

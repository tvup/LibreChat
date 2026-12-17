const { EModelEndpoint } = require('librechat-data-provider');
const { getAvailableEndpointsConfig } = require('@librechat/api');
const { getModelsConfig } = require('~/server/controllers/ModelController');
const { getEndpointsConfig, loadConfigModels } = require('~/server/services/Config');

const ENDPOINTS_WITHOUT_OWN_MODELS = new Set([EModelEndpoint.agents]);

async function endpointController(req, res) {
  const [endpointsConfig, modelsConfig] = await Promise.all([
    getAvailableEndpointsConfig(req, { getEndpointsConfig, loadConfigModels }),
    getModelsConfig(req),
  ]);

  const filteredEndpoints = {};
  for (const [endpoint, config] of Object.entries(endpointsConfig ?? {})) {
    if (ENDPOINTS_WITHOUT_OWN_MODELS.has(endpoint)) {
      filteredEndpoints[endpoint] = config;
      continue;
    }
    const models = modelsConfig[endpoint];
    if (models && models.length > 0) {
      filteredEndpoints[endpoint] = config;
    }
  }

  res.send(JSON.stringify(filteredEndpoints));
}

module.exports = endpointController;

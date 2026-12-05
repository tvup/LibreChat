const { createModelsService, adminModelOverrideService } = require('@librechat/api');
const { getUserKey, getUserKeyValues } = require('~/models');
const {
  config,
  getAppConfig,
  loadDefaultModels,
  loadConfigModels,
  loadAsyncEndpoints,
} = require('~/server/services/Config');

module.exports = createModelsService({
  getAppConfig,
  loadDefaultModels,
  loadConfigModels,
  loadAsyncEndpoints,
  defaultEndpointsConfig: config,
  filterModels: adminModelOverrideService.filterModelsConfig,
  credentials: { getUserKey, getUserKeyValues },
});

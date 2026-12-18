const { getUserKey, getUserKeyValues } = require('~/models');
const { createModelsService } = require('@librechat/api');
const { adminModelOverrideService } = require('@librechat/api');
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
  /** The fork's admin model overrides: hides disabled models from every catalog. */
  ...adminModelOverrideService.withModelOverrides({ loadDefaultModels, loadConfigModels }),
  credentials: { getUserKey, getUserKeyValues },
});

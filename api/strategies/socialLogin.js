const { logger } = require('@librechat/data-schemas');
const { isEnabled, authenticateSocialUser, adminSocialMappingService } = require('@librechat/api');
const { createSocialUser, handleExistingUser } = require('./process');
const { getAppConfig } = require('~/server/services/Config');
const { findUser, updateUser } = require('~/models');

/** Fork: admin-configured provider email → account mappings (see admin/socialMappings). */
const findMappedUser = async (email, provider) => {
  try {
    const mapping = await adminSocialMappingService.findMappingByEmail(email, provider);
    return mapping ? await findUser({ _id: mapping.targetUserId }) : null;
  } catch (err) {
    logger.debug(`[${provider}Login] Social mapping check skipped: ${err.message}`);
    return null;
  }
};

const socialLogin =
  (provider, getProfileDetails, options = {}) =>
  async (accessToken, refreshToken, idToken, profile, cb) => {
    try {
      const user = await authenticateSocialUser(
        {
          findUser,
          updateUser,
          getAppConfig,
          createSocialUser,
          handleExistingUser,
          findMappedUser,
        },
        provider,
        getProfileDetails({ idToken, profile }),
        {
          existingUsersOnly: options.existingUsersOnly,
          allowRegistration: isEnabled(process.env.ALLOW_SOCIAL_REGISTRATION),
          linkVerifiedAccounts: true,
        },
      );
      if (!user) {
        return cb(null, false, { message: 'User does not exist' });
      }
      return refreshToken && provider === 'google'
        ? cb(null, user, { refreshToken })
        : cb(null, user);
    } catch (err) {
      logger.error(`[${provider}Login]`, err);
      return cb(err);
    }
  };

module.exports = socialLogin;

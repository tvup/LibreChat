import { Model } from 'mongoose';
import type { IDeviceAuthorization, IDeviceSession } from '~/types/deviceAuth';
import { applyTenantIsolation } from '~/models/plugins/tenantIsolation';
import deviceAuthorizationSchema from '~/schema/deviceAuthorization';
import deviceSessionSchema from '~/schema/deviceSession';

/** Not tenant-isolated: a device authorization starts before any user (and so any tenant) is known. */
export function createDeviceAuthorizationModel(
  mongoose: typeof import('mongoose'),
): Model<IDeviceAuthorization> {
  return (
    mongoose.models.DeviceAuthorization ||
    mongoose.model<IDeviceAuthorization>('DeviceAuthorization', deviceAuthorizationSchema)
  );
}

export function createDeviceSessionModel(
  mongoose: typeof import('mongoose'),
): Model<IDeviceSession> {
  applyTenantIsolation(deviceSessionSchema);
  return (
    mongoose.models.DeviceSession ||
    mongoose.model<IDeviceSession>('DeviceSession', deviceSessionSchema)
  );
}

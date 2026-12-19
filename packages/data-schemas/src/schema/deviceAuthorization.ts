import mongoose, { Schema } from 'mongoose';
import type { IDeviceAuthorization } from '~/types/deviceAuth';

const deviceAuthorizationSchema: Schema<IDeviceAuthorization> = new Schema(
  {
    deviceCodeHash: { type: String, required: true, unique: true },
    userCode: { type: String, required: true, unique: true },
    clientId: { type: String, required: true, maxlength: 128 },
    scope: { type: String, default: '', maxlength: 512 },
    status: {
      type: String,
      enum: ['pending', 'approved', 'denied'],
      default: 'pending',
      required: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    tenantId: { type: String },
    interval: { type: Number, required: true },
    lastPolledAt: { type: Date },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export default deviceAuthorizationSchema;

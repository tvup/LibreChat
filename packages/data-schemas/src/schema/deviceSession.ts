import mongoose, { Schema } from 'mongoose';
import type { IDeviceSession } from '~/types/deviceAuth';

const deviceSessionSchema: Schema<IDeviceSession> = new Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tenantId: { type: String, index: true },
    clientId: { type: String, required: true, maxlength: 128 },
    scope: { type: String, default: '', maxlength: 512 },
    accessTokenHash: { type: String, required: true, unique: true, select: false },
    accessExpiresAt: { type: Date, required: true },
    refreshTokenHash: { type: String, required: true, unique: true, select: false },
    refreshExpiresAt: { type: Date, required: true, expires: 0 },
    grantedAt: { type: Date, required: true },
    lastUsedAt: { type: Date },
  },
  { timestamps: true },
);

export default deviceSessionSchema;

import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

const aerofighterProfileSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    callsign: { type: String, trim: true, maxlength: 24, default: 'Pilot' },
    xp: { type: Number, default: 0, min: 0 },
    level: { type: Number, default: 1, min: 1 },
    kills: { type: Number, default: 0, min: 0 },
    deaths: { type: Number, default: 0, min: 0 },
    wins: { type: Number, default: 0, min: 0 },
    matches: { type: Number, default: 0, min: 0 },
    highScore: { type: Number, default: 0, min: 0 },
    medals: { type: [String], default: [] },
    unlockedPlanes: { type: [String], default: ['fighter'] },
    coins: { type: Number, default: 0, min: 0 },
    deviceName: { type: String, trim: true, maxlength: 80, default: '' },
    platform: { type: String, trim: true, maxlength: 20, default: '' },
    playTimeSeconds: { type: Number, default: 0, min: 0 },
    dailyPlayTime: { type: Map, of: Number, default: {} },
    lastPlayedAt: { type: Date },
  },
  { timestamps: true },
);

export type AeroFighterProfileDoc = InferSchemaType<typeof aerofighterProfileSchema> & { _id: Types.ObjectId };
export const AeroFighterProfile = model('AeroFighterProfile', aerofighterProfileSchema);

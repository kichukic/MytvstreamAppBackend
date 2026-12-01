import type { Request, Response } from 'express';
import { z } from 'zod';
import { AeroFighterProfile } from '../models/aerofighterProfile.model.js';
import { User, ownProfile } from '../models/user.model.js';
import { HttpError } from '../utils/httpError.js';
import { signToken } from '../utils/token.js';

const PLANE_UNLOCKS: Record<string, number> = {
  fighter: 1,
  interceptor: 2,
  bomber: 3,
  stealth: 5,
  gunship: 7,
};

function unlockedForLevel(level: number): string[] {
  return Object.keys(PLANE_UNLOCKS).filter((k) => PLANE_UNLOCKS[k] <= level);
}

function levelForXp(xp: number): number {
  return Math.floor(Math.max(0, xp) / 1000) + 1;
}

const authBody = z.object({
  phone: z.string().min(7).max(24),
  callsign: z.string().trim().min(1).max(24).optional(),
});

const progressBody = z.object({
  xpEarned: z.number().int().min(0).max(50000).default(0),
  kills: z.number().int().min(0).max(500).default(0),
  deaths: z.number().int().min(0).max(500).default(0),
  won: z.boolean().default(false),
  score: z.number().int().min(0).max(1000000).default(0),
  medals: z.array(z.string().trim().min(1).max(32)).max(20).default([]),
  callsign: z.string().trim().min(1).max(24).optional(),
});

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    throw new HttpError(400, 'Enter a valid mobile number (10–15 digits).');
  }
  return digits;
}

/** Sign in or create an AeroFighter pilot account using a mobile number. */
export async function phoneAuth(req: Request, res: Response) {
  const parsed = authBody.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Invalid mobile number or callsign.');

  const phone = normalizePhone(parsed.data.phone);
  const fallbackName = parsed.data.callsign || `Pilot-${phone.slice(-4)}`;

  let user = await User.findOne({ phone });
  if (!user) {
    user = await User.create({ phone, name: fallbackName });
  }

  let profile = await AeroFighterProfile.findOne({ userId: user._id });
  if (!profile) {
    profile = await AeroFighterProfile.create({
      userId: user._id,
      callsign: parsed.data.callsign || user.name || fallbackName,
    });
  } else if (parsed.data.callsign && profile.callsign !== parsed.data.callsign) {
    profile.callsign = parsed.data.callsign;
    await profile.save();
  }

  res.json({
    token: signToken(user._id.toString()),
    user: ownProfile(user),
    profile,
  });
}

export async function getProfile(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const user = await User.findById(userId);
  if (!user) throw new HttpError(404, 'Account not found.');

  let profile = await AeroFighterProfile.findOne({ userId: user._id });
  if (!profile) {
    profile = await AeroFighterProfile.create({
      userId: user._id,
      callsign: user.name || 'Pilot',
    });
  }

  res.json({ user: ownProfile(user), profile });
}

export async function recordProgress(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const parsed = progressBody.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Invalid progress payload.');

  const user = await User.findById(userId);
  if (!user) throw new HttpError(404, 'Account not found.');

  let profile = await AeroFighterProfile.findOne({ userId: user._id });
  if (!profile) {
    profile = await AeroFighterProfile.create({
      userId: user._id,
      callsign: parsed.data.callsign || user.name || 'Pilot',
    });
  }

  const d = parsed.data;
  if (d.callsign) profile.callsign = d.callsign;
  profile.xp += d.xpEarned;
  profile.level = levelForXp(profile.xp);
  profile.kills += d.kills;
  profile.deaths += d.deaths;
  profile.matches += 1;
  if (d.won) profile.wins += 1;
  if (d.score > profile.highScore) profile.highScore = d.score;

  for (const m of d.medals) {
    if (!profile.medals.includes(m)) profile.medals.push(m);
  }
  for (const plane of unlockedForLevel(profile.level)) {
    if (!profile.unlockedPlanes.includes(plane)) profile.unlockedPlanes.push(plane);
  }

  await profile.save();
  res.json({ profile });
}

export async function getLeaderboard(_req: Request, res: Response) {
  const top = await AeroFighterProfile.find({})
    .sort({ xp: -1, kills: -1 })
    .limit(20)
    .select('callsign level xp kills wins highScore medals unlockedPlanes')
    .lean();
  res.json({ pilots: top });
}

import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AeroFighterProfile } from '../models/aerofighterProfile.model.js';
import { Friendship, pairKey } from '../models/friendship.model.js';
import { User, ownProfile } from '../models/user.model.js';
import { HttpError } from '../utils/httpError.js';
import { signToken } from '../utils/token.js';

const PLANE_UNLOCKS: Record<string, number> = {
  fighter: 1,
  interceptor: 2,
  bomber: 3,
  stealth: 5,
  gunship: 7,
  striker: 9,
  phantom: 11,
  valkyrie: 14,
};

const PLANE_COIN_COSTS: Record<string, number> = {
  fighter: 0,
  interceptor: 200,
  bomber: 350,
  stealth: 600,
  gunship: 900,
  striker: 1250,
  phantom: 1750,
  valkyrie: 2500,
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
  coinsEarned: z.number().int().min(0).max(5000).default(0),
  kills: z.number().int().min(0).max(500).default(0),
  deaths: z.number().int().min(0).max(500).default(0),
  won: z.boolean().default(false),
  score: z.number().int().min(0).max(1000000).default(0),
  medals: z.array(z.string().trim().min(1).max(32)).max(20).default([]),
  callsign: z.string().trim().min(1).max(24).optional(),
  deviceName: z.string().trim().max(80).optional(),
  platform: z.string().trim().max(20).optional(),
});

const buyPlaneBody = z.object({
  plane: z.string().trim().min(1).max(32),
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
  if (d.deviceName) profile.deviceName = d.deviceName;
  if (d.platform) profile.platform = d.platform;
  profile.xp += d.xpEarned;
  profile.coins += d.coinsEarned;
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

export async function buyPlane(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const parsed = buyPlaneBody.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Invalid aircraft.');

  const plane = parsed.data.plane.toLowerCase();
  if (!(plane in PLANE_COIN_COSTS)) {
    throw new HttpError(400, 'Unknown aircraft.');
  }

  const user = await User.findById(userId);
  if (!user) throw new HttpError(404, 'Account not found.');

  let profile = await AeroFighterProfile.findOne({ userId: user._id });
  if (!profile) {
    profile = await AeroFighterProfile.create({
      userId: user._id,
      callsign: user.name || 'Pilot',
    });
  }

  // Sync any level-based unlocks first so the user isn't charged for an already-earned plane.
  for (const unlocked of unlockedForLevel(profile.level)) {
    if (!profile.unlockedPlanes.includes(unlocked)) profile.unlockedPlanes.push(unlocked);
  }

  if (profile.unlockedPlanes.includes(plane)) {
    await profile.save();
    res.json({ profile });
    return;
  }

  const cost = PLANE_COIN_COSTS[plane];
  if (profile.coins < cost) {
    throw new HttpError(400, `Need ${cost} coins to unlock ${plane.toUpperCase()}.`);
  }

  profile.coins -= cost;
  profile.unlockedPlanes.push(plane);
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

/**
 * Lists all signed-up pilots for the "Global Peoples" tab with friendship status.
 * Never selects or exposes phone numbers, emails, or credentials.
 */
export async function listGlobalPeoples(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const profiles = await AeroFighterProfile.find({ userId: { $ne: new Types.ObjectId(userId) } })
    .sort({ updatedAt: -1, xp: -1 })
    .limit(60)
    .select('userId callsign level xp kills wins medals')
    .lean();

  const rels = await Friendship.find({
    $or: [{ requester: userId }, { recipient: userId }],
  }).lean();

  const relByOther = new Map<string, { relation: 'friend' | 'pending_out' | 'pending_in'; requestId: string }>();
  for (const r of rels) {
    const reqId = r.requester.toString();
    const recId = r.recipient.toString();
    const otherId = reqId === userId ? recId : reqId;
    if (r.status === 'accepted') {
      relByOther.set(otherId, { relation: 'friend', requestId: r._id.toString() });
    } else if (reqId === userId) {
      relByOther.set(otherId, { relation: 'pending_out', requestId: r._id.toString() });
    } else {
      relByOther.set(otherId, { relation: 'pending_in', requestId: r._id.toString() });
    }
  }

  const peoples = profiles.map((p) => {
    const uid = p.userId.toString();
    const rel = relByOther.get(uid);
    return {
      userId: uid,
      callsign: p.callsign,
      level: p.level,
      xp: p.xp,
      kills: p.kills,
      wins: p.wins,
      medals: p.medals ?? [],
      relation: rel?.relation ?? 'none',
      requestId: rel?.requestId ?? null,
    };
  });

  res.json({ peoples });
}

const friendReqBody = z.object({
  targetUserId: z.string().min(12).max(64),
});

export async function addFriend(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const parsed = friendReqBody.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Invalid targetUserId.');
  const targetId = parsed.data.targetUserId;
  if (targetId === userId) throw new HttpError(400, 'Cannot add yourself.');

  const targetExists = await User.exists({ _id: targetId });
  if (!targetExists) throw new HttpError(404, 'Pilot not found.');

  const pair = pairKey(userId, targetId);
  const existing = await Friendship.findOne({ pair });
  if (existing) {
    if (existing.status === 'pending' && existing.recipient.toString() === userId) {
      existing.status = 'accepted';
      await existing.save();
      return res.json({ relation: 'friend', requestId: existing._id.toString() });
    }
    const relation = existing.status === 'accepted' ? 'friend' : existing.requester.toString() === userId ? 'pending_out' : 'pending_in';
    return res.json({ relation, requestId: existing._id.toString() });
  }

  const created = await Friendship.create({ pair, requester: userId, recipient: targetId, status: 'pending' });
  res.status(201).json({ relation: 'pending_out', requestId: created._id.toString() });
}

export async function acceptFriend(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const parsed = z.object({ requestId: z.string().min(12).max(64) }).safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Invalid requestId.');

  const doc = await Friendship.findById(parsed.data.requestId);
  if (!doc || doc.recipient.toString() !== userId) throw new HttpError(404, 'Friend request not found.');
  doc.status = 'accepted';
  await doc.save();
  res.json({ relation: 'friend', requestId: doc._id.toString() });
}

export async function removeFriend(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const targetId = String(req.params.targetUserId ?? '');
  if (!targetId) throw new HttpError(400, 'Missing targetUserId.');
  await Friendship.deleteOne({ pair: pairKey(userId, targetId) });
  res.json({ relation: 'none' });
}

const heartbeatBody = z.object({
  seconds: z.number().int().min(0).max(300).default(0),
  deviceName: z.string().trim().max(80).optional(),
  platform: z.string().trim().max(20).optional(),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** Records AeroFighter device name and incremental gameplay time (total + per-day). */
export async function recordPlaytimeHeartbeat(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const parsed = heartbeatBody.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Invalid analytics payload.');

  const { seconds, deviceName, platform, dateKey } = parsed.data;
  const day = dateKey || new Date().toISOString().slice(0, 10);

  const user = await User.findById(userId);
  if (!user) throw new HttpError(404, 'Account not found.');

  let profile = await AeroFighterProfile.findOne({ userId: user._id });
  if (!profile) {
    profile = await AeroFighterProfile.create({
      userId: user._id,
      callsign: user.name || 'Pilot',
    });
  }

  if (deviceName) profile.deviceName = deviceName;
  if (platform) profile.platform = platform;
  if (seconds > 0) {
    profile.playTimeSeconds = (profile.playTimeSeconds ?? 0) + seconds;
    const prevDay = profile.dailyPlayTime?.get(day) ?? 0;
    profile.dailyPlayTime.set(day, prevDay + seconds);
    await User.findByIdAndUpdate(userId, {
      $inc: { screenTimeSeconds: seconds },
      $set: { lastActiveAt: new Date() },
    });
  }
  profile.lastPlayedAt = new Date();
  await profile.save();

  res.json({
    ok: true,
    playTimeSeconds: profile.playTimeSeconds,
    todayPlayTimeSeconds: profile.dailyPlayTime?.get(day) ?? 0,
  });
}

/** Admin-only analytical report of all AeroFighter pilots, their devices, and total/per-day playtime. */
export async function getAeroAdminAnalytics(req: Request, res: Response) {
  const userId = (req as Request & { userId: string }).userId;
  const me = await User.findById(userId).lean();
  if (!me || (!me.isAdmin && !(me as { isadmin?: boolean; admin?: boolean }).isadmin && !(me as { admin?: boolean }).admin)) {
    throw new HttpError(403, 'Forbidden: Admin access required');
  }

  const today = new Date().toISOString().slice(0, 10);
  const profiles = await AeroFighterProfile.find({})
    .sort({ playTimeSeconds: -1, xp: -1 })
    .lean();

  const users = profiles.map((p) => {
    const dailyObj = (p.dailyPlayTime ?? {}) as Record<string, number>;
    const dailyBreakdown = Object.entries(dailyObj)
      .filter(([, secs]) => typeof secs === 'number' && secs > 0)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 14)
      .map(([date, seconds]) => ({ date, seconds }));
    const todayPlayTimeSeconds = typeof dailyObj[today] === 'number' ? dailyObj[today] : 0;

    return {
      userId: p.userId.toString(),
      callsign: p.callsign || 'Pilot',
      level: p.level ?? 1,
      xp: p.xp ?? 0,
      kills: p.kills ?? 0,
      wins: p.wins ?? 0,
      matches: p.matches ?? 0,
      coins: p.coins ?? 0,
      deviceName: p.deviceName || 'Unknown Device',
      platform: p.platform || 'unknown',
      totalPlayTimeSeconds: p.playTimeSeconds ?? 0,
      todayPlayTimeSeconds,
      dailyBreakdown,
      lastPlayedAt: p.lastPlayedAt ?? p.updatedAt ?? p.createdAt,
    };
  });

  const totalPlayTimeSeconds = users.reduce((s, u) => s + u.totalPlayTimeSeconds, 0);
  const todayPlayTimeSeconds = users.reduce((s, u) => s + u.todayPlayTimeSeconds, 0);
  const activeTodayCount = users.filter((u) => u.todayPlayTimeSeconds > 0).length;

  res.json({
    today,
    totalPilots: users.length,
    activeTodayCount,
    totalPlayTimeSeconds,
    todayPlayTimeSeconds,
    users,
  });
}

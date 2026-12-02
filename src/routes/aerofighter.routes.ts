import { Router } from 'express';
import * as aero from '../controllers/aerofighter.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { signInLimit } from '../middleware/rateLimit.middleware.js';

export const aerofighterRoutes = Router();

aerofighterRoutes.post('/aerofighter/auth', signInLimit, aero.phoneAuth);
aerofighterRoutes.get('/aerofighter/profile', requireAuth, aero.getProfile);
aerofighterRoutes.post('/aerofighter/progress', requireAuth, aero.recordProgress);
aerofighterRoutes.post('/aerofighter/planes/buy', requireAuth, aero.buyPlane);
aerofighterRoutes.get('/aerofighter/leaderboard', aero.getLeaderboard);
aerofighterRoutes.get('/aerofighter/peoples', requireAuth, aero.listGlobalPeoples);
aerofighterRoutes.post('/aerofighter/friends/add', requireAuth, aero.addFriend);
aerofighterRoutes.post('/aerofighter/friends/accept', requireAuth, aero.acceptFriend);
aerofighterRoutes.delete('/aerofighter/friends/:targetUserId', requireAuth, aero.removeFriend);
aerofighterRoutes.post('/aerofighter/analytics/heartbeat', requireAuth, aero.recordPlaytimeHeartbeat);
aerofighterRoutes.get('/aerofighter/admin/analytics', requireAuth, aero.getAeroAdminAnalytics);

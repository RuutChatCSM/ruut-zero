// Ruut Auth Middleware for Zero Mail
// Replaces Better Auth with Ruut's token-based authentication

import type { Request, Response, NextFunction } from 'express';
import axios from 'axios';
import { redis } from './services';
import { env } from '../env';

export interface RuutUser {
  account_id: string;
  email: string;
  name?: string;
  permissions?: string[];
}

// Extend Express Request to include user
declare global {
  namespace Express {
    interface Request {
      user?: RuutUser;
      accountId?: string;
      email?: string;
    }
  }
}

/**
 * Validates token against Ruut Profile API
 * Caches result in Redis for 1 hour
 */
export const validateRuutToken = async (token: string): Promise<RuutUser | null> => {
  try {
    const cacheKey = `ruut:user:${token}`;
    
    // Check cache first
    const cached = await redis().get(cacheKey);
    if (cached) {
      return JSON.parse(cached as string);
    }

    // Call Ruut Profile API
    const response = await axios.get(env.RUUT_PROFILE_API, {
      headers: {
        'Content-Type': 'application/json',
        'api_access_token': token,
      },
      timeout: 5000,
    });

    if (response.status !== 200 || !response.data) {
      return null;
    }

    const user: RuutUser = {
      account_id: response.data.account_id,
      email: response.data.email,
      name: response.data.name,
      permissions: response.data.permissions || [],
    };

    // Cache for 1 hour
    await redis().set(cacheKey, JSON.stringify(user), { ex: 3600 });

    return user;
  } catch (error) {
    console.error('Ruut auth validation error:', error);
    return null;
  }
};

/**
 * Express middleware to authenticate requests
 * Expects api_access_token in headers
 */
export const ruutAuthMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const token = req.headers['api_access_token'] as string;

    if (!token) {
      res.status(401).json({
        status: 'error',
        message: 'Missing API access token',
      });
      return;
    }

    const user = await validateRuutToken(token);

    if (!user) {
      res.status(401).json({
        status: 'error',
        message: 'Invalid or expired token',
      });
      return;
    }

    // Attach user to request
    req.user = user;
    req.accountId = user.account_id;
    req.email = user.email;

    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Authentication failed',
    });
  }
};

/**
 * Optional auth middleware - doesn't fail if no token
 * Useful for public endpoints that still want user context
 */
export const optionalRuutAuthMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const token = req.headers['api_access_token'] as string;

    if (token) {
      const user = await validateRuutToken(token);
      if (user) {
        req.user = user;
        req.accountId = user.account_id;
        req.email = user.email;
      }
    }

    next();
  } catch (error) {
    // Silently continue without auth
    next();
  }
};

/**
 * Admin check middleware
 * Must be used after ruutAuthMiddleware
 */
export const requireAdmin = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    res.status(401).json({
      status: 'error',
      message: 'Authentication required',
    });
    return;
  }

  const isAdmin = req.user.permissions?.some(
    (p) => p.toLowerCase() === 'administrator'
  );

  if (!isAdmin) {
    res.status(403).json({
      status: 'error',
      message: 'Admin access required',
    });
    return;
  }

  next();
};

export default ruutAuthMiddleware;

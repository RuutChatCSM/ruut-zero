import { Router, Request, Response } from 'express';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { db } from '../db';
import { env } from '../env';
import logger from '../lib/logger';

const router = Router();

// Validation schema for Ruut auth callback
const ruutAuthSchema = z.object({
  token: z.string(),
  ruut_token: z.string(),
});

/**
 * Ruut Auth Handler for Zero Mail
 * This endpoint handles authentication from Ruut Email dashboard
 * It validates the Ruut JWT and creates/updates the user session in Zero
 */

/**
 * @route GET /auth/ruut
 * @desc Handle Ruut authentication callback
 * @access Public
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const parseResult = ruutAuthSchema.safeParse(req.query);
    
    if (!parseResult.success) {
      logger.warn('Invalid Ruut auth request:', parseResult.error);
      return res.redirect('/login?error=invalid_request');
    }

    const { token, ruut_token } = parseResult.data;

    // Validate the launch token
    let launchData: { accountId: string; userId: string; exp: number };
    try {
      const decoded = JSON.parse(Buffer.from(token, 'base64').toString());
      if (decoded.exp < Date.now()) {
        throw new Error('Token expired');
      }
      launchData = decoded;
    } catch (error) {
      logger.warn('Invalid launch token:', error);
      return res.redirect('/login?error=invalid_token');
    }

    // Validate Ruut token by calling Ruut Profile API
    const ruutProfileUrl = env.RUUT_PROFILE_API || 'https://app.ruut.chat/api/v1/profile';
    
    let ruutUser: {
      id: string;
      email: string;
      name: string;
      account_id: string;
      permissions?: string[];
    };

    try {
      const profileResponse = await axios.get(ruutProfileUrl, {
        headers: {
          'api_access_token': ruut_token,
          'Content-Type': 'application/json',
        },
        timeout: 5000,
      });

      if (profileResponse.status !== 200) {
        throw new Error('Failed to validate Ruut token');
      }

      ruutUser = profileResponse.data;
      
      // Verify the account matches
      if (ruutUser.account_id !== launchData.accountId) {
        throw new Error('Account mismatch');
      }
    } catch (error) {
      logger.error('Failed to validate Ruut token:', error);
      return res.redirect('/login?error=auth_failed');
    }

    // Check if user exists in Zero database
    const existingUser = await db.query.user.findFirst({
      where: (users, { eq }) => eq(users.email, ruutUser.email),
    });

    let zeroUserId: string;

    if (existingUser) {
      // Update existing user
      await db.update(db.user)
        .set({
          name: ruutUser.name,
          updatedAt: new Date(),
        })
        .where(eq(db.user.id, existingUser.id));
      
      zeroUserId = existingUser.id;
      logger.info(`Updated existing Zero user: ${ruutUser.email}`);
    } else {
      // Create new user
      const newUser = await db.insert(db.user)
        .values({
          id: crypto.randomUUID(),
          email: ruutUser.email,
          name: ruutUser.name,
          emailVerified: true,
          image: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          defaultConnectionId: null,
          customPrompt: null,
        })
        .returning();
      
      zeroUserId = newUser[0].id;
      logger.info(`Created new Zero user: ${ruutUser.email}`);
    }

    // Create session
    const sessionToken = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    await db.insert(db.session)
      .values({
        id: crypto.randomUUID(),
        token: sessionToken,
        userId: zeroUserId,
        expiresAt,
        createdAt: new Date(),
        updatedAt: new Date(),
        ipAddress: req.ip || null,
        userAgent: req.headers['user-agent'] || null,
      });

    // Get user's IMAP connections from ruut_email
    // These would be synced separately via the /zero/connect endpoint
    const connections = await db.query.connection.findMany({
      where: (connections, { eq, and }) => and(
        eq(connections.userId, zeroUserId),
        eq(connections.providerId, 'imap')
      ),
    });

    // If no IMAP connections exist yet, redirect to connection setup
    if (connections.length === 0) {
      // Store auth info in cookie/temp storage
      res.cookie('zero_auth_pending', sessionToken, {
        httpOnly: true,
        secure: env.NODE_ENV === 'production',
        maxAge: 5 * 60 * 1000, // 5 minutes
      });
      
      return res.redirect('/setup/imap?token=' + encodeURIComponent(sessionToken));
    }

    // Set session cookie
    res.cookie('zero_session', sessionToken, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    // Redirect to app
    return res.redirect('/mail');

  } catch (error) {
    logger.error('Unexpected error in Ruut auth handler:', error);
    return res.redirect('/login?error=server_error');
  }
});

/**
 * @route POST /auth/ruut/token
 * @desc Exchange Ruut token for Zero session (API endpoint)
 * @access Public
 */
router.post('/token', async (req: Request, res: Response) => {
  try {
    const { ruut_token } = req.body;

    if (!ruut_token) {
      return res.status(400).json({
        error: 'Missing ruut_token',
      });
    }

    // Validate Ruut token
    const ruutProfileUrl = env.RUUT_PROFILE_API || 'https://app.ruut.chat/api/v1/profile';
    
    const profileResponse = await axios.get(ruutProfileUrl, {
      headers: {
        'api_access_token': ruut_token,
        'Content-Type': 'application/json',
      },
      timeout: 5000,
    });

    if (profileResponse.status !== 200) {
      return res.status(401).json({
        error: 'Invalid Ruut token',
      });
    }

    const ruutUser = profileResponse.data;

    // Get or create Zero user
    let zeroUser = await db.query.user.findFirst({
      where: (users, { eq }) => eq(users.email, ruutUser.email),
    });

    if (!zeroUser) {
      const newUser = await db.insert(db.user)
        .values({
          id: crypto.randomUUID(),
          email: ruutUser.email,
          name: ruutUser.name,
          emailVerified: true,
          image: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning();
      
      zeroUser = newUser[0];
    }

    // Create session
    const sessionToken = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await db.insert(db.session)
      .values({
        id: crypto.randomUUID(),
        token: sessionToken,
        userId: zeroUser.id,
        expiresAt,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

    return res.json({
      token: sessionToken,
      user: {
        id: zeroUser.id,
        email: zeroUser.email,
        name: zeroUser.name,
      },
      expiresAt,
    });

  } catch (error: any) {
    logger.error('Token exchange error:', error);
    return res.status(500).json({
      error: 'Authentication failed',
    });
  }
});

export default router;

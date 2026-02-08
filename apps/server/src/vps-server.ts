import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { trpcServer } from '@hono/trpc-server';
import { createDb } from './db';
import { createAuth } from './lib/auth';
import { appRouter } from './trpc';
import { env } from './env';
import { logger } from './lib/logger';
import type { HonoContext } from './ctx';

/**
 * Zero Mail - VPS Edition
 * This is a Hono-based server for running Zero on a traditional VPS
 * instead of Cloudflare Workers
 */

// Create Hono app
const app = new Hono<HonoContext>();

// Middleware
app.use('*', cors({
  origin: [
    'https://mail.ruut.chat',
    'https://app.ruut.chat',
    'http://localhost:3000',
    'http://localhost:5173',
  ],
  credentials: true,
}));

// Add context
app.use('*', async (c, next) => {
  c.env = {
    ...env,
    ...c.env,
  };
  await next();
});

// Health check
app.get('/health', (c) => {
  return c.json({ status: 'ok', environment: env.NODE_ENV });
});

// Ruut Auth Routes
app.route('/auth/ruut', ruutAuthRouter);

// IMAP Connection Routes
app.route('/api/connections/imap', imapConnectionRouter);

// Better Auth routes
const auth = createAuth();
app.on(['POST', 'GET'], '/api/auth/*', (c) => {
  return auth.handler(c.req.raw);
});

// tRPC routes
app.use('/trpc/*', trpcServer({
  router: appRouter,
  createContext: async (opts) => {
    // Get session from cookie
    const sessionCookie = opts.req.headers.get('cookie')?.match(/zero_session=([^;]+)/)?.[1];
    
    return {
      user: null, // Will be populated by auth middleware
      session: sessionCookie || null,
    };
  },
}));

// Start server
const port = parseInt(process.env.PORT || '8787');

logger.info(`Zero Mail VPS server starting on port ${port}`);

export default {
  port,
  fetch: app.fetch,
};

// Import routers
import { Hono as HonoRouter } from 'hono';
import { db } from './db';
import { eq, and, gt } from 'drizzle-orm';
import { user, session, connection } from './db/schema';
import axios from 'axios';

// Ruut Auth Router
const ruutAuthRouter = new HonoRouter();

ruutAuthRouter.get('/', async (c) => {
  try {
    const token = c.req.query('token');
    const ruutToken = c.req.query('ruut_token');

    if (!token || !ruutToken) {
      return c.redirect('/login?error=missing_token');
    }

    // Validate launch token
    let launchData: { accountId: string; userId: string; exp: number };
    try {
      const decoded = JSON.parse(Buffer.from(token, 'base64').toString());
      if (decoded.exp < Date.now()) {
        throw new Error('Token expired');
      }
      launchData = decoded;
    } catch (error) {
      return c.redirect('/login?error=invalid_token');
    }

    // Validate Ruut token
    const ruutProfileUrl = process.env.RUUT_PROFILE_API || 'https://app.ruut.chat/api/v1/profile';
    
    const profileResponse = await axios.get(ruutProfileUrl, {
      headers: {
        'api_access_token': ruutToken,
        'Content-Type': 'application/json',
      },
      timeout: 5000,
    });

    if (profileResponse.status !== 200) {
      return c.redirect('/login?error=auth_failed');
    }

    const ruutUser = profileResponse.data;

    // Find or create user
    let zeroUser = await db.query.user.findFirst({
      where: eq(user.email, ruutUser.email),
    });

    if (!zeroUser) {
      const newUserId = crypto.randomUUID();
      await db.insert(user).values({
        id: newUserId,
        email: ruutUser.email,
        name: ruutUser.name,
        emailVerified: true,
        image: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        defaultConnectionId: null,
        customPrompt: null,
      });
      
      zeroUser = await db.query.user.findFirst({
        where: eq(user.id, newUserId),
      });
    } else {
      // Update user info
      await db.update(user)
        .set({ name: ruutUser.name, updatedAt: new Date() })
        .where(eq(user.id, zeroUser.id));
    }

    if (!zeroUser) {
      return c.redirect('/login?error=user_creation_failed');
    }

    // Create session
    const sessionToken = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await db.insert(session).values({
      id: crypto.randomUUID(),
      token: sessionToken,
      userId: zeroUser.id,
      expiresAt,
      createdAt: new Date(),
      updatedAt: new Date(),
      ipAddress: c.req.header('x-forwarded-for') || null,
      userAgent: c.req.header('user-agent') || null,
    });

    // Set cookie and redirect
    c.header('Set-Cookie', `zero_session=${sessionToken}; HttpOnly; Path=/; Max-Age=${30 * 24 * 60 * 60}; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    
    return c.redirect('/mail');

  } catch (error) {
    logger.error('Ruut auth error:', error);
    return c.redirect('/login?error=server_error');
  }
});

// IMAP Connection Router
const imapConnectionRouter = new HonoRouter();

// Create IMAP connection
imapConnectionRouter.post('/', async (c) => {
  try {
    const body = await c.req.json();
    const { email, name, accessToken } = body;

    // Validate API key if present
    const apiKey = c.req.header('authorization')?.replace('Bearer ', '');
    const isApiRequest = apiKey === process.env.ZERO_API_KEY;

    let userId: string;

    if (isApiRequest) {
      // API request - find or create user by email
      let zeroUser = await db.query.user.findFirst({
        where: eq(user.email, email),
      });

      if (!zeroUser) {
        const newUserId = crypto.randomUUID();
        await db.insert(user).values({
          id: newUserId,
          email,
          name: name || email.split('@')[0],
          emailVerified: true,
          image: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        zeroUser = await db.query.user.findFirst({ where: eq(user.id, newUserId) });
      }

      if (!zeroUser) {
        return c.json({ error: 'Failed to create user' }, 500);
      }
      
      userId = zeroUser.id;
    } else {
      // Session request
      const sessionCookie = c.req.header('cookie')?.match(/zero_session=([^;]+)/)?.[1];
      
      if (!sessionCookie) {
        return c.json({ error: 'Unauthorized' }, 401);
      }

      const userSession = await db.query.session.findFirst({
        where: and(
          eq(session.token, sessionCookie),
          gt(session.expiresAt, new Date())
        ),
      });

      if (!userSession) {
        return c.json({ error: 'Session expired' }, 401);
      }

      userId = userSession.userId;
    }

    // Check for existing connection
    const existingConnection = await db.query.connection.findFirst({
      where: and(
        eq(connection.userId, userId),
        eq(connection.email, email),
        eq(connection.providerId, 'imap')
      ),
    });

    if (existingConnection) {
      // Update credentials
      await db.update(connection)
        .set({ accessToken, updatedAt: new Date() })
        .where(eq(connection.id, existingConnection.id));

      return c.json({ id: existingConnection.id, email, updated: true });
    }

    // Create new connection
    const connectionId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

    await db.insert(connection).values({
      id: connectionId,
      userId,
      email,
      name: name || email.split('@')[0],
      picture: null,
      accessToken,
      refreshToken: null,
      scope: 'imap',
      providerId: 'imap',
      expiresAt,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Set as default if first connection
    const userConnections = await db.query.connection.findMany({
      where: eq(connection.userId, userId),
    });

    if (userConnections.length === 1) {
      await db.update(user)
        .set({ defaultConnectionId: connectionId })
        .where(eq(user.id, userId));
    }

    return c.json({ id: connectionId, email, created: true }, 201);

  } catch (error) {
    logger.error('IMAP connection error:', error);
    return c.json({ error: 'Failed to create connection' }, 500);
  }
});

// Import logger
import { logger as zeroLogger } from './lib/logger';
const logger = zeroLogger;

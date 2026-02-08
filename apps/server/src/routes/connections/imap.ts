import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db';
import { env } from '../../env';
import logger from '../../lib/logger';

const router = Router();

// Schema for IMAP connection creation
const imapConnectionSchema = z.object({
  email: z.string().email(),
  name: z.string().optional(),
  password: z.string(),
  ruutUserId: z.string(),
  ruutAccountId: z.string(),
});

/**
 * @route POST /connections/imap
 * @desc Create a new IMAP connection for a user
 * @access Private - requires Zero API key or valid session
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    // Validate API key if coming from ruut_email
    const apiKey = req.headers.authorization?.replace('Bearer ', '');
    const isApiRequest = apiKey === env.ZERO_API_KEY;
    
    // Validate session if coming from browser
    let sessionUserId: string | null = null;
    
    if (!isApiRequest) {
      const sessionToken = req.cookies?.zero_session || req.headers['x-session-token'];
      if (sessionToken) {
        const session = await db.query.session.findFirst({
          where: (sessions, { eq, and, gt }) => and(
            eq(sessions.token, sessionToken),
            gt(sessions.expiresAt, new Date())
          ),
        });
        
        if (session) {
          sessionUserId = session.userId;
        }
      }
    }

    if (!isApiRequest && !sessionUserId) {
      return res.status(401).json({
        error: 'Unauthorized',
      });
    }

    const parseResult = imapConnectionSchema.safeParse(req.body);
    
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parseResult.error.errors,
      });
    }

    const { email, name, password, ruutUserId, ruutAccountId } = parseResult.data;

    // Determine the user ID to use
    let userId: string;
    
    if (isApiRequest) {
      // Find or create user based on ruut data
      let user = await db.query.user.findFirst({
        where: (users, { eq }) => eq(users.email, email),
      });

      if (!user) {
        const newUser = await db.insert(db.user)
          .values({
            id: crypto.randomUUID(),
            email,
            name: name || email.split('@')[0],
            emailVerified: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .returning();
        user = newUser[0];
      }
      
      userId = user.id;
    } else {
      userId = sessionUserId!;
    }

    // Check if connection already exists
    const existingConnection = await db.query.connection.findFirst({
      where: (connections, { eq, and }) => and(
        eq(connections.userId, userId),
        eq(connections.email, email),
        eq(connections.providerId, 'imap')
      ),
    });

    if (existingConnection) {
      // Update existing connection with new credentials
      await db.update(db.connection)
        .set({
          accessToken: Buffer.from(`${email}:${password}`).toString('base64'),
          updatedAt: new Date(),
        })
        .where(eq(db.connection.id, existingConnection.id));

      logger.info(`Updated IMAP connection for ${email}`);
      
      return res.json({
        id: existingConnection.id,
        email,
        message: 'Connection updated',
      });
    }

    // Create new connection
    const connectionId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000); // 1 year

    await db.insert(db.connection)
      .values({
        id: connectionId,
        userId,
        email,
        name: name || email.split('@')[0],
        picture: null,
        accessToken: Buffer.from(`${email}:${password}`).toString('base64'),
        refreshToken: null,
        scope: 'imap',
        providerId: 'imap',
        expiresAt,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

    // Set as default if first connection
    const userConnections = await db.query.connection.findMany({
      where: (connections, { eq }) => eq(connections.userId, userId),
    });

    if (userConnections.length === 1) {
      await db.update(db.user)
        .set({ defaultConnectionId: connectionId })
        .where(eq(db.user.id, userId));
    }

    logger.info(`Created IMAP connection for ${email}`, {
      connectionId,
      userId,
    });

    return res.status(201).json({
      id: connectionId,
      email,
      message: 'Connection created',
    });

  } catch (error: any) {
    logger.error('Error creating IMAP connection:', error);
    return res.status(500).json({
      error: 'Failed to create connection',
    });
  }
});

/**
 * @route GET /connections/imap/sync
 * @desc Sync IMAP connections from Ruut for current user
 * @access Private
 */
router.get('/sync', async (req: Request, res: Response) => {
  try {
    const sessionToken = req.cookies?.zero_session;
    
    if (!sessionToken) {
      return res.status(401).json({
        error: 'Not authenticated',
      });
    }

    const session = await db.query.session.findFirst({
      where: (sessions, { eq, and, gt }) => and(
        eq(sessions.token, sessionToken),
        gt(sessions.expiresAt, new Date())
      ),
      with: {
        user: true,
      },
    });

    if (!session) {
      return res.status(401).json({
        error: 'Session expired',
      });
    }

    // Call ruut_email API to get user's mailboxes
    const ruutApiUrl = env.RUUT_EMAIL_API_URL || 'https://api.ruut.chat';
    
    try {
      const mailboxesResponse = await fetch(
        `${ruutApiUrl}/api/v1/mailboxes`,
        {
          headers: {
            'Authorization': `Bearer ${sessionToken}`,
          },
        }
      );

      if (!mailboxesResponse.ok) {
        throw new Error('Failed to fetch mailboxes from Ruut');
      }

      const mailboxes = await mailboxesResponse.json();
      
      // For each mailbox, check if connection exists
      const results = [];
      
      for (const mailbox of mailboxes) {
        const existingConnection = await db.query.connection.findFirst({
          where: (connections, { eq, and }) => and(
            eq(connections.userId, session.userId),
            eq(connections.email, mailbox.email),
            eq(connections.providerId, 'imap')
          ),
        });

        results.push({
          email: mailbox.email,
          connected: !!existingConnection,
          connectionId: existingConnection?.id || null,
        });
      }

      return res.json({
        mailboxes: results,
      });

    } catch (error) {
      logger.error('Failed to sync mailboxes:', error);
      return res.status(500).json({
        error: 'Failed to sync mailboxes',
      });
    }

  } catch (error: any) {
    logger.error('Sync error:', error);
    return res.status(500).json({
      error: 'Sync failed',
    });
  }
});

export default router;

import {
  deleteActiveConnection,
  FatalErrors,
  fromBase64Url,
  sanitizeContext,
  StandardizedError,
} from './utils';
import type { IOutgoingMessage, Label, ParsedMessage } from '../../types';
import { parseAddressList, parseFrom, wasSentWithTLS } from '../email-utils';
import { sanitizeTipTapHtml } from '../sanitize-tip-tap-html';
import type { MailManager, ManagerConfig } from './types';
import type { CreateDraftData } from '../schemas';
import { ImapFlow, type FetchQueryObject } from 'imapflow';
import { createMimeMessage } from 'mimetext';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import * as he from 'he';

interface ImapCredentials {
  email: string;
  password: string;
}

interface ImapConfig {
  host: string;
  port: number;
  tls: boolean;
}

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
}

const DEFAULT_IMAP_CONFIG: ImapConfig = {
  host: 'mail.ruut.chat',
  port: 993,
  tls: true,
};

const DEFAULT_SMTP_CONFIG: SmtpConfig = {
  host: 'mail.ruut.chat',
  port: 587,
  secure: false,
  requireTls: true,
};

// Folder name mappings for different IMAP servers
const FOLDER_MAP: Record<string, string> = {
  inbox: 'INBOX',
  sent: 'Sent',
  drafts: 'Drafts',
  trash: 'Trash',
  bin: 'Trash',
  spam: 'Junk',
  junk: 'Junk',
  archive: 'Archive',
};

export class IMAPMailManager implements MailManager {
  private imapClient: ImapFlow | null = null;
  private smtpTransporter: Transporter | null = null;
  private folderCache: Map<string, string> = new Map();

  constructor(public config: ManagerConfig) {}

  private parseCredentials(): ImapCredentials {
    // The accessToken contains encrypted email:password
    // For now, we assume it's stored as base64 encoded email:password
    // In production, this should be properly decrypted
    const accessToken = this.config.auth.accessToken;
    if (!accessToken) {
      throw new Error('No access token provided for IMAP authentication');
    }

    try {
      const decoded = Buffer.from(accessToken, 'base64').toString('utf-8');
      const [email, password] = decoded.split(':');
      if (!email || !password) {
        throw new Error('Invalid credentials format');
      }
      return { email, password };
    } catch (error) {
      throw new Error('Failed to parse IMAP credentials: ' + (error as Error).message);
    }
  }

  private async getImapClient(): Promise<ImapFlow> {
    if (this.imapClient && this.imapClient.usable) {
      return this.imapClient;
    }

    const credentials = this.parseCredentials();
    
    this.imapClient = new ImapFlow({
      host: DEFAULT_IMAP_CONFIG.host,
      port: DEFAULT_IMAP_CONFIG.port,
      secure: DEFAULT_IMAP_CONFIG.tls,
      auth: {
        user: credentials.email,
        pass: credentials.password,
      },
      logger: false,
    });

    await this.imapClient.connect();
    return this.imapClient;
  }

  private async getSmtpTransporter(): Promise<Transporter> {
    if (this.smtpTransporter) {
      return this.smtpTransporter;
    }

    const credentials = this.parseCredentials();

    this.smtpTransporter = nodemailer.createTransporter({
      host: DEFAULT_SMTP_CONFIG.host,
      port: DEFAULT_SMTP_CONFIG.port,
      secure: DEFAULT_SMTP_CONFIG.secure,
      requireTls: DEFAULT_SMTP_CONFIG.requireTls,
      auth: {
        user: credentials.email,
        pass: credentials.password,
      },
    });

    return this.smtpTransporter;
  }

  private getFolderPath(folderName: string): string {
    const normalizedName = folderName.toLowerCase();
    return FOLDER_MAP[normalizedName] || folderName;
  }

  public getScope(): string {
    // IMAP doesn't use OAuth scopes
    return '';
  }

  public async listHistory<T>(historyId: string): Promise<{ history: T[]; historyId: string }> {
    // IMAP doesn't have a history API like Gmail
    return { history: [], historyId };
  }

  public async getAttachment(messageId: string, attachmentId: string): Promise<string | undefined> {
    return this.withErrorHandler(
      'getAttachment',
      async () => {
        const client = await this.getImapClient();
        const { email } = this.parseCredentials();

        // Search for the message by Message-ID
        const lock = await client.getMailboxLock('INBOX');
        try {
          const searchResults = await client.search({ header: { 'message-id': messageId } });
          if (searchResults.length === 0) {
            throw new Error('Message not found');
          }

          const messageSeq = searchResults[0];
          const fetchResult = await client.fetchOne(messageSeq, {
            bodyParts: [attachmentId],
          });

          if (!fetchResult || !fetchResult.bodyParts) {
            throw new Error('Attachment not found');
          }

          const part = fetchResult.bodyParts.get(attachmentId);
          if (!part) {
            throw new Error('Attachment part not found');
          }

          // Convert buffer to base64
          return part.toString('base64');
        } finally {
          lock.release();
        }
      },
      { messageId, attachmentId },
    );
  }

  public async getMessageAttachments(messageId: string): Promise<
    {
      filename: string;
      mimeType: string;
      size: number;
      attachmentId: string;
      headers: { name: string; value: string }[];
      body: string;
    }[]
  > {
    return this.withErrorHandler(
      'getMessageAttachments',
      async () => {
        const message = await this.get(messageId);
        return message.latest?.attachments || [];
      },
      { messageId },
    );
  }

  public async getEmailAliases(): Promise<{ email: string; name?: string; primary?: boolean }[]> {
    return this.withErrorHandler('getEmailAliases', async () => {
      const { email } = this.parseCredentials();
      return [{ email, primary: true }];
    });
  }

  public async markAsRead(messageIds: string[]): Promise<void> {
    return this.withErrorHandler(
      'markAsRead',
      async () => {
        const client = await this.getImapClient();
        const folderPath = this.getFolderPath('inbox');
        const lock = await client.getMailboxLock(folderPath);
        
        try {
          for (const messageId of messageIds) {
            // Search for message by Message-ID
            const searchResults = await client.search({ header: { 'message-id': messageId } });
            if (searchResults.length > 0) {
              await client.messageFlagsAdd(searchResults, ['\\Seen']);
            }
          }
        } finally {
          lock.release();
        }
      },
      { messageIds },
    );
  }

  public async markAsUnread(messageIds: string[]): Promise<void> {
    return this.withErrorHandler(
      'markAsUnread',
      async () => {
        const client = await this.getImapClient();
        const folderPath = this.getFolderPath('inbox');
        const lock = await client.getMailboxLock(folderPath);
        
        try {
          for (const messageId of messageIds) {
            const searchResults = await client.search({ header: { 'message-id': messageId } });
            if (searchResults.length > 0) {
              await client.messageFlagsRemove(searchResults, ['\\Seen']);
            }
          }
        } finally {
          lock.release();
        }
      },
      { messageIds },
    );
  }

  public async getUserInfo(): Promise<{ address: string; name: string; photo: string }> {
    return this.withErrorHandler(
      'getUserInfo',
      async () => {
        const { email } = this.parseCredentials();
        return {
          address: email,
          name: this.config.auth.email || email,
          photo: '',
        };
      },
      {},
    );
  }

  public async getTokens<T>(code: string): Promise<{ tokens: any }> {
    return this.withErrorHandler(
      'getTokens',
      async () => {
        // For IMAP, tokens are just the base64 encoded credentials
        return { tokens: { access_token: code } } as T;
      },
      { code },
    );
  }

  public async count(): Promise<{ count?: number; label?: string }[]> {
    return this.withErrorHandler(
      'count',
      async () => {
        const client = await this.getImapClient();
        const folders = ['INBOX', 'Sent', 'Drafts', 'Trash', 'Junk', 'Archive'];
        const results: { count?: number; label?: string }[] = [];

        for (const folderName of folders) {
          try {
            const mailbox = await client.mailboxOpen(folderName);
            const label = folderName.toLowerCase();
            results.push({
              label: label === 'inbox' ? 'inbox' : label,
              count: mailbox.exists,
            });
          } catch {
            // Folder might not exist, skip
          }
        }

        return results;
      },
      { email: this.config.auth?.email },
    );
  }

  public async list(params: {
    folder: string;
    query?: string;
    maxResults?: number;
    labelIds?: string[];
    pageToken?: string;
  }): Promise<{
    threads: { id: string; historyId: string | null; $raw?: unknown }[];
    nextPageToken: string | null;
  }> {
    const { folder, query, maxResults = 100, pageToken } = params;
    
    return this.withErrorHandler(
      'list',
      async () => {
        const client = await this.getImapClient();
        const folderPath = this.getFolderPath(folder);
        
        const lock = await client.getMailboxLock(folderPath);
        try {
          let searchCriteria: FetchQueryObject = {};
          
          if (query) {
            searchCriteria = { subject: query };
          }

          // Get message count for pagination
          const mailbox = client.mailbox;
          if (!mailbox) {
            throw new Error('Failed to open mailbox');
          }

          const totalMessages = mailbox.exists;
          const startSeq = pageToken ? parseInt(pageToken, 10) : Math.max(1, totalMessages - maxResults + 1);
          const endSeq = totalMessages;

          if (startSeq > endSeq) {
            return { threads: [], nextPageToken: null };
          }

          // Fetch messages in range
          const threads: { id: string; historyId: string | null; $raw?: unknown }[] = [];
          const seqSet = `${startSeq}:${endSeq}`;

          for await (const message of client.fetch(seqSet, {
            uid: true,
            flags: true,
            envelope: true,
            headers: ['message-id', 'subject', 'from', 'to', 'date'],
          })) {
            threads.push({
              id: message.uid.toString(),
              historyId: null,
              $raw: message,
            });
          }

          // Reverse to get newest first
          threads.reverse();

          const nextPageToken = startSeq > 1 ? Math.max(1, startSeq - maxResults).toString() : null;

          return {
            threads: threads.slice(0, maxResults),
            nextPageToken,
          };
        } finally {
          lock.release();
        }
      },
      { folder, query, maxResults, pageToken, email: this.config.auth?.email },
    );
  }

  public async get(id: string): Promise<{
    messages: ParsedMessage[];
    latest?: ParsedMessage;
    hasUnread: boolean;
    totalReplies: number;
    labels: { id: string; name: string }[];
  }> {
    return this.withErrorHandler(
      'get',
      async () => {
        const client = await this.getImapClient();
        const folderPath = this.getFolderPath('inbox');
        
        const lock = await client.getMailboxLock(folderPath);
        try {
          // Try to find by UID first, then by Message-ID
          let messageSeq: number | undefined;
          
          // Check if id is numeric (UID)
          if (/^\d+$/.test(id)) {
            const uid = parseInt(id, 10);
            const searchResults = await client.search({ uid });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          }
          
          // If not found, try as Message-ID
          if (!messageSeq) {
            const searchResults = await client.search({ header: { 'message-id': id } });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          }

          if (!messageSeq) {
            throw new Error('Message not found');
          }

          const message = await client.fetchOne(messageSeq, {
            source: true,
            flags: true,
            envelope: true,
          });

          if (!message) {
            throw new Error('Message not found');
          }

          const parsedMessage = await this.parseImapMessage(message, folderPath);
          const messages = [parsedMessage];

          return {
            messages,
            latest: parsedMessage,
            hasUnread: parsedMessage.unread,
            totalReplies: 1,
            labels: parsedMessage.tags?.map(tag => ({ id: tag.id, name: tag.name })) || [],
          };
        } finally {
          lock.release();
        }
      },
      { id, email: this.config.auth?.email },
    );
  }

  public async create(data: IOutgoingMessage): Promise<{ id?: string | null }> {
    return this.withErrorHandler(
      'create',
      async () => {
        const transporter = await this.getSmtpTransporter();
        const { email: fromEmail } = this.parseCredentials();

        const { html: processedMessage, inlineImages } = await sanitizeTipTapHtml(data.message);

        // Build attachments
        const attachments: nodemailer.Attachment[] = [];

        // Add inline images
        for (const image of inlineImages) {
          attachments.push({
            filename: image.cid,
            content: Buffer.from(image.data, 'base64'),
            contentType: image.mimeType,
            cid: image.cid,
            contentDisposition: 'inline',
          });
        }

        // Add regular attachments
        if (data.attachments?.length > 0) {
          for (const file of data.attachments) {
            attachments.push({
              filename: file.name,
              content: Buffer.from(file.base64, 'base64'),
              contentType: file.type,
            });
          }
        }

        const info = await transporter.sendMail({
          from: data.fromEmail || fromEmail,
          to: data.to.map(t => `${t.name ? `"${t.name}" ` : ''}${t.email}`).join(', '),
          cc: data.cc?.map(t => `${t.name ? `"${t.name}" ` : ''}${t.email}`).join(', '),
          bcc: data.bcc?.map(t => `${t.name ? `"${t.name}" ` : ''}${t.email}`).join(', '),
          subject: data.subject,
          html: processedMessage,
          attachments,
          headers: data.headers,
        });

        return { id: info.messageId };
      },
      { data, email: this.config.auth?.email },
    );
  }

  public async delete(id: string): Promise<void> {
    return this.withErrorHandler(
      'delete',
      async () => {
        const client = await this.getImapClient();
        const folderPath = this.getFolderPath('inbox');
        
        const lock = await client.getMailboxLock(folderPath);
        try {
          // Try to find by UID or Message-ID
          let messageSeq: number | undefined;
          
          if (/^\d+$/.test(id)) {
            const uid = parseInt(id, 10);
            const searchResults = await client.search({ uid });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          } else {
            const searchResults = await client.search({ header: { 'message-id': id } });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          }

          if (messageSeq) {
            // Move to trash
            await client.messageMove(messageSeq, this.getFolderPath('trash'));
          }
        } finally {
          lock.release();
        }
      },
      { id },
    );
  }

  public normalizeIds(ids: string[]): { threadIds: string[] } {
    return this.withSyncErrorHandler(
      'normalizeIds',
      () => {
        const threadIds: string[] = ids.map((id) =>
          id.startsWith('thread:') ? id.substring(7) : id,
        );
        return { threadIds };
      },
      { ids },
    );
  }

  public async modifyLabels(
    messageIds: string[],
    options: { addLabels: string[]; removeLabels: string[] },
  ): Promise<void> {
    return this.withErrorHandler(
      'modifyLabels',
      async () => {
        const client = await this.getImapClient();
        const folderPath = this.getFolderPath('inbox');
        
        const lock = await client.getMailboxLock(folderPath);
        try {
          for (const messageId of messageIds) {
            let messageSeq: number | undefined;
            
            if (/^\d+$/.test(messageId)) {
              const uid = parseInt(messageId, 10);
              const searchResults = await client.search({ uid });
              if (searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            } else {
              const searchResults = await client.search({ header: { 'message-id': messageId } });
              if (searchResults.length > 0) {
                messageSeq = searchResults[0];
              }
            }

            if (!messageSeq) continue;

            // Handle folder moves (labels that map to folders)
            for (const label of options.addLabels) {
              const folderName = this.getFolderPath(label.toLowerCase());
              if (folderName !== folderPath) {
                await client.messageMove(messageSeq, folderName);
              }
            }

            // Handle flags for standard labels
            if (options.addLabels.includes('seen') || options.addLabels.includes('read')) {
              await client.messageFlagsAdd([messageSeq], ['\\Seen']);
            }
            if (options.removeLabels.includes('seen') || options.removeLabels.includes('read')) {
              await client.messageFlagsRemove([messageSeq], ['\\Seen']);
            }
            if (options.addLabels.includes('flagged') || options.addLabels.includes('starred')) {
              await client.messageFlagsAdd([messageSeq], ['\\Flagged']);
            }
            if (options.removeLabels.includes('flagged') || options.removeLabels.includes('starred')) {
              await client.messageFlagsRemove([messageSeq], ['\\Flagged']);
            }
          }
        } finally {
          lock.release();
        }
      },
      { messageIds, options },
    );
  }

  public async sendDraft(draftId: string, data: IOutgoingMessage): Promise<void> {
    return this.withErrorHandler(
      'sendDraft',
      async () => {
        // Send the draft
        await this.create(data);
        // Delete the draft
        await this.deleteDraft(draftId);
      },
      { draftId, data },
    );
  }

  public async getDraft(draftId: string): Promise<{
    id: string;
    to?: string[];
    subject?: string;
    content?: string;
    rawMessage?: { internalDate?: string | null };
    cc?: string[];
    bcc?: string[];
  }> {
    return this.withErrorHandler(
      'getDraft',
      async () => {
        const client = await this.getImapClient();
        const draftsFolder = this.getFolderPath('drafts');
        
        const lock = await client.getMailboxLock(draftsFolder);
        try {
          let messageSeq: number | undefined;
          
          if (/^\d+$/.test(draftId)) {
            const uid = parseInt(draftId, 10);
            const searchResults = await client.search({ uid });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          } else {
            const searchResults = await client.search({ header: { 'message-id': draftId } });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          }

          if (!messageSeq) {
            throw new Error('Draft not found');
          }

          const message = await client.fetchOne(messageSeq, {
            source: true,
            envelope: true,
          });

          if (!message) {
            throw new Error('Draft not found');
          }

          const parsed = await this.parseImapMessage(message, draftsFolder);

          return {
            id: draftId,
            to: parsed.to.map(t => t.email),
            subject: parsed.subject,
            content: parsed.decodedBody,
            rawMessage: { internalDate: parsed.receivedOn },
            cc: parsed.cc?.map(t => t.email) || [],
            bcc: parsed.bcc?.map(t => t.email) || [],
          };
        } finally {
          lock.release();
        }
      },
      { draftId },
    );
  }

  public async deleteDraft(draftId: string): Promise<void> {
    return this.withErrorHandler(
      'deleteDraft',
      async () => {
        const client = await this.getImapClient();
        const draftsFolder = this.getFolderPath('drafts');
        
        const lock = await client.getMailboxLock(draftsFolder);
        try {
          let messageSeq: number | undefined;
          
          if (/^\d+$/.test(draftId)) {
            const uid = parseInt(draftId, 10);
            const searchResults = await client.search({ uid });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          } else {
            const searchResults = await client.search({ header: { 'message-id': draftId } });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          }

          if (messageSeq) {
            await client.messageDelete(messageSeq);
          }
        } finally {
          lock.release();
        }
      },
      { draftId },
    );
  }

  public async listDrafts(params: {
    q?: string;
    maxResults?: number;
    pageToken?: string;
  }): Promise<{
    threads: { id: string; historyId: string | null; $raw: unknown }[];
    nextPageToken: string | null;
  }> {
    const { q, maxResults = 20, pageToken } = params;
    
    return this.withErrorHandler(
      'listDrafts',
      async () => {
        const client = await this.getImapClient();
        const draftsFolder = this.getFolderPath('drafts');
        
        const lock = await client.getMailboxLock(draftsFolder);
        try {
          const mailbox = client.mailbox;
          if (!mailbox || mailbox.exists === 0) {
            return { threads: [], nextPageToken: null };
          }

          const totalMessages = mailbox.exists;
          const startSeq = pageToken ? parseInt(pageToken, 10) : Math.max(1, totalMessages - maxResults + 1);
          const endSeq = totalMessages;

          if (startSeq > endSeq) {
            return { threads: [], nextPageToken: null };
          }

          const threads: { id: string; historyId: string | null; $raw: unknown }[] = [];
          const seqSet = `${startSeq}:${endSeq}`;

          for await (const message of client.fetch(seqSet, {
            uid: true,
            flags: true,
            envelope: true,
            headers: ['message-id', 'subject', 'from', 'to', 'date'],
          })) {
            // Simple search filter
            if (q && message.envelope.subject && !message.envelope.subject.toLowerCase().includes(q.toLowerCase())) {
              continue;
            }

            threads.push({
              id: message.uid.toString(),
              historyId: null,
              $raw: message,
            });
          }

          threads.reverse();

          const nextPageToken = startSeq > 1 ? Math.max(1, startSeq - maxResults).toString() : null;

          return {
            threads: threads.slice(0, maxResults),
            nextPageToken,
          };
        } finally {
          lock.release();
        }
      },
      { q, maxResults, pageToken },
    );
  }

  public async createDraft(
    data: CreateDraftData,
  ): Promise<{ id?: string | null; success?: boolean; error?: string }> {
    return this.withErrorHandler(
      'createDraft',
      async () => {
        const client = await this.getImapClient();
        const { email: fromEmail } = this.parseCredentials();
        const draftsFolder = this.getFolderPath('drafts');

        const { html: message, inlineImages } = await sanitizeTipTapHtml(data.message);

        // Create MIME message
        const msg = createMimeMessage();
        msg.setSender(fromEmail);

        const toRecipients = data.to.split(', ').map((recipient) => {
          if (recipient.includes('<')) {
            const [name, email] = recipient.split('<');
            return { addr: email.replace('>', ''), name: name.replace('>', '') };
          }
          return { addr: recipient };
        });

        msg.setTo(toRecipients);

        if (data.cc) {
          msg.setCc(data.cc.split(', ').map((recipient) => ({ addr: recipient })));
        }
        if (data.bcc) {
          msg.setBcc(data.bcc.split(', ').map((recipient) => ({ addr: recipient })));
        }

        msg.setSubject(data.subject);
        msg.addMessage({
          contentType: 'text/html',
          data: message || '',
        });

        // Add inline images
        if (inlineImages.length > 0) {
          for (const image of inlineImages) {
            msg.addAttachment({
              inline: true,
              filename: image.cid,
              contentType: image.mimeType,
              data: image.data,
              headers: {
                'Content-ID': `<${image.cid}>`,
                'Content-Disposition': 'inline',
              },
            });
          }
        }

        // Add attachments
        if (data.attachments && data.attachments.length > 0) {
          for (const attachment of data.attachments) {
            msg.addAttachment({
              filename: attachment.name,
              contentType: attachment.type || 'application/octet-stream',
              data: attachment.base64,
            });
          }
        }

        const mimeMessage = msg.asRaw();

        // Append to drafts folder
        const lock = await client.getMailboxLock(draftsFolder);
        try {
          const result = await client.append(draftsFolder, Buffer.from(mimeMessage), ['\\Draft']);
          return { id: result.toString(), success: true };
        } finally {
          lock.release();
        }
      },
      { data },
    );
  }

  public async getUserLabels(): Promise<Label[]> {
    return this.withErrorHandler('getUserLabels', async () => {
      const client = await this.getImapClient();
      const folders = await client.list();

      return folders.map((folder) => ({
        id: folder.path,
        name: folder.name,
        type: folder.flags.includes('\\Noselect') ? 'system' : 'user',
        color: {
          backgroundColor: '',
          textColor: '',
        },
      }));
    });
  }

  public async getLabel(id: string): Promise<Label> {
    return this.withErrorHandler(
      'getLabel',
      async () => {
        const client = await this.getImapClient();
        const folders = await client.list();
        const folder = folders.find((f) => f.path === id);

        if (!folder) {
          throw new Error(`Folder ${id} not found`);
        }

        return {
          id: folder.path,
          name: folder.name,
          type: folder.flags.includes('\\Noselect') ? 'system' : 'user',
          color: {
            backgroundColor: '',
            textColor: '',
          },
        };
      },
      { id },
    );
  }

  public async createLabel(label: {
    name: string;
    color?: { backgroundColor: string; textColor: string };
  }): Promise<void> {
    return this.withErrorHandler(
      'createLabel',
      async () => {
        const client = await this.getImapClient();
        await client.mailboxCreate(label.name);
      },
      { label },
    );
  }

  public async updateLabel(
    id: string,
    label: { name: string; color?: { backgroundColor: string; textColor: string } },
  ): Promise<void> {
    return this.withErrorHandler(
      'updateLabel',
      async () => {
        const client = await this.getImapClient();
        await client.mailboxRename(id, label.name);
      },
      { id, label },
    );
  }

  public async deleteLabel(id: string): Promise<void> {
    return this.withErrorHandler(
      'deleteLabel',
      async () => {
        const client = await this.getImapClient();
        await client.mailboxDelete(id);
      },
      { id },
    );
  }

  public async revokeToken(token: string): Promise<boolean> {
    // IMAP doesn't have token revocation
    return true;
  }

  public async deleteAllSpam(): Promise<{
    success: boolean;
    message: string;
    count?: number;
  }> {
    return this.withErrorHandler(
      'deleteAllSpam',
      async () => {
        const client = await this.getImapClient();
        const spamFolder = this.getFolderPath('spam');
        
        const lock = await client.getMailboxLock(spamFolder);
        try {
          const mailbox = client.mailbox;
          if (!mailbox) {
            return { success: true, message: 'No spam folder found', count: 0 };
          }

          const count = mailbox.exists;
          if (count > 0) {
            await client.messageDelete('1:*');
          }

          return { success: true, message: `Deleted ${count} spam emails`, count };
        } finally {
          lock.release();
        }
      },
      { email: this.config.auth?.email },
    );
  }

  public async getRawEmail(id: string): Promise<string> {
    return this.withErrorHandler(
      'getRawEmail',
      async () => {
        const client = await this.getImapClient();
        const folderPath = this.getFolderPath('inbox');
        
        const lock = await client.getMailboxLock(folderPath);
        try {
          let messageSeq: number | undefined;
          
          if (/^\d+$/.test(id)) {
            const uid = parseInt(id, 10);
            const searchResults = await client.search({ uid });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          } else {
            const searchResults = await client.search({ header: { 'message-id': id } });
            if (searchResults.length > 0) {
              messageSeq = searchResults[0];
            }
          }

          if (!messageSeq) {
            throw new Error('Message not found');
          }

          const message = await client.fetchOne(messageSeq, { source: true });
          if (!message?.source) {
            throw new Error('Message source not found');
          }

          return message.source.toString();
        } finally {
          lock.release();
        }
      },
      { id, email: this.config.auth?.email },
    );
  }

  // Helper methods

  private async parseImapMessage(
    message: any,
    folderPath: string,
  ): Promise<ParsedMessage> {
    const envelope = message.envelope;
    const source = message.source;

    // Parse headers
    const headers: Record<string, string> = {};
    if (message.headers) {
      for (const [key, value] of Object.entries(message.headers)) {
        headers[key.toLowerCase()] = String(value);
      }
    }

    // Parse body content
    let body = '';
    let decodedBody = '';

    if (source) {
      const sourceStr = source.toString();
      const bodyMatch = sourceStr.match(/\r?\n\r?\n([\s\S]*)$/);
      if (bodyMatch) {
        body = bodyMatch[1];
        decodedBody = he.decode(body);
      }
    }

    // Parse sender
    const fromHeader = envelope.from?.[0];
    const sender = fromHeader
      ? {
          name: fromHeader.name || '',
          email: fromHeader.address || '',
        }
      : { name: '', email: '' };

    // Parse recipients
    const to =
      envelope.to?.map((rec: any) => ({
        name: rec.name || '',
        email: rec.address || '',
      })) || [];

    const cc =
      envelope.cc?.map((rec: any) => ({
        name: rec.name || '',
        email: rec.address || '',
      })) || null;

    const bcc =
      envelope.bcc?.map((rec: any) => ({
        name: rec.name || '',
        email: rec.address || '',
      })) || null;

    // Parse attachments
    const attachments: any[] = [];
    // Note: Full attachment parsing would require more complex MIME parsing
    // This is a simplified version

    return {
      id: message.uid?.toString() || '',
      connectionId: '',
      title: envelope.subject || '(no subject)',
      subject: envelope.subject || '(no subject)',
      tags: [
        {
          id: folderPath,
          name: folderPath,
          type: 'folder',
        },
      ],
      sender,
      to,
      cc,
      bcc,
      tls: false, // Would need to parse Received headers
      listUnsubscribe: headers['list-unsubscribe'],
      listUnsubscribePost: headers['list-unsubscribe-post'],
      receivedOn: envelope.date?.toISOString() || new Date().toISOString(),
      unread: !message.flags?.includes('\\Seen'),
      body,
      processedHtml: decodedBody,
      blobUrl: '',
      decodedBody,
      references: headers['references'],
      inReplyTo: headers['in-reply-to'],
      replyTo: headers['reply-to'],
      messageId: headers['message-id'] || message.uid?.toString() || '',
      threadId: message.threadId || message.uid?.toString() || '',
      attachments,
      isDraft: message.flags?.includes('\\Draft') || folderPath.toLowerCase().includes('draft'),
    };
  }

  private async withErrorHandler<T>(
    operation: string,
    fn: () => Promise<T> | T,
    context?: Record<string, unknown>,
  ): Promise<T> {
    try {
      return await Promise.resolve(fn());
    } catch (error: any) {
      const isFatal = FatalErrors.includes(error.message) || 
        error.message?.includes('authentication') || 
        error.message?.includes('credentials');
      
      console.error(
        `[${isFatal ? 'FATAL_ERROR' : 'ERROR'}] [IMAP Driver] Operation: ${operation}`,
        {
          error: error.message,
          code: error.code,
          context: sanitizeContext(context),
          stack: error.stack,
          isFatal,
        },
      );
      
      if (isFatal) await deleteActiveConnection();
      throw new StandardizedError(error, operation, context);
    }
  }

  private withSyncErrorHandler<T>(
    operation: string,
    fn: () => T,
    context?: Record<string, unknown>,
  ): T {
    try {
      return fn();
    } catch (error: any) {
      const isFatal = FatalErrors.includes(error.message);
      console.error(`[IMAP Driver Error] Operation: ${operation}`, {
        error: error.message,
        code: error.code,
        context: sanitizeContext(context),
        stack: error.stack,
        isFatal,
      });
      if (isFatal) void deleteActiveConnection();
      throw new StandardizedError(error, operation, context);
    }
  }
}

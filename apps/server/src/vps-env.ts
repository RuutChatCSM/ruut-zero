/**
 * VPS Environment Configuration for Zero Mail
 * Used when running on a traditional VPS instead of Cloudflare Workers
 */

import { ZeroEnv } from './env';

// VPS-specific environment variables
export interface VPSEnv extends Omit<ZeroEnv, 
  'ZERO_DRIVER' | 'SHARD_REGISTRY' | 'ZERO_DB' | 'ZERO_AGENT' | 
  'ZERO_MCP' | 'THINKING_MCP' | 'WORKFLOW_RUNNER' | 'THREAD_SYNC_WORKER' |
  'SYNC_THREADS_WORKFLOW' | 'SYNC_THREADS_COORDINATOR_WORKFLOW' | 'HYPERDRIVE' |
  'pending_emails_status' | 'pending_emails_payload' | 'scheduled_emails' |
  'send_email_queue' | 'snoozed_emails' | 'subscribe_queue' | 'AI' |
  'gmail_history_id' | 'gmail_processing_threads' | 'subscribed_accounts' |
  'connection_labels' | 'prompts_storage' | 'THREADS_BUCKET' | 'thread_queue' |
  'VECTORIZE' | 'VECTORIZE_MESSAGE'
> {
  // Ruut Integration
  RUUT_PROFILE_API: string;
  RUUT_EMAIL_API_URL: string;
  ZERO_API_KEY: string;
  
  // IMAP Configuration
  IMAP_HOST: string;
  IMAP_PORT: string;
  IMAP_SECURE: string;
  SMTP_HOST: string;
  SMTP_PORT: string;
  SMTP_SECURE: string;
  
  // Standard Node.js env
  PORT: string;
  NODE_ENV: 'local' | 'development' | 'production';
}

// Load VPS environment from process.env
export const vpsEnv: VPSEnv = {
  // Ruut Integration
  RUUT_PROFILE_API: process.env.RUUT_PROFILE_API || 'https://app.ruut.chat/api/v1/profile',
  RUUT_EMAIL_API_URL: process.env.RUUT_EMAIL_API_URL || 'https://api.ruut.chat',
  ZERO_API_KEY: process.env.ZERO_API_KEY || '',
  
  // IMAP Configuration
  IMAP_HOST: process.env.IMAP_HOST || 'mail.ruut.chat',
  IMAP_PORT: process.env.IMAP_PORT || '993',
  IMAP_SECURE: process.env.IMAP_SECURE || 'true',
  SMTP_HOST: process.env.SMTP_HOST || 'mail.ruut.chat',
  SMTP_PORT: process.env.SMTP_PORT || '587',
  SMTP_SECURE: process.env.SMTP_SECURE || 'false',
  
  // Server
  PORT: process.env.PORT || '8787',
  NODE_ENV: (process.env.NODE_ENV as any) || 'development',
  
  // Required Zero Env (mapped from process.env)
  BASE_URL: process.env.BASE_URL || 'http://localhost:8787',
  VITE_PUBLIC_APP_URL: process.env.VITE_PUBLIC_APP_URL || 'http://localhost:5173',
  DATABASE_URL: process.env.DATABASE_URL || '',
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || 'secret',
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL || 'http://localhost:8787',
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  VITE_PUBLIC_POSTHOG_KEY: process.env.VITE_PUBLIC_POSTHOG_KEY || '',
  VITE_PUBLIC_POSTHOG_HOST: process.env.VITE_PUBLIC_POSTHOG_HOST || '',
  COOKIE_DOMAIN: process.env.COOKIE_DOMAIN || '',
  BETTER_AUTH_TRUSTED_ORIGINS: process.env.BETTER_AUTH_TRUSTED_ORIGINS || '',
  GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID || '',
  GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET || '',
  GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI || '',
  GOOGLE_APPLICATION_CREDENTIALS: process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
  HISTORY_OFFSET: process.env.HISTORY_OFFSET || '',
  ZERO_CLIENT_ID: process.env.ZERO_CLIENT_ID || '',
  ZERO_CLIENT_SECRET: process.env.ZERO_CLIENT_SECRET || '',
  VITE_PUBLIC_BACKEND_URL: process.env.VITE_PUBLIC_BACKEND_URL || 'http://localhost:8787',
  REDIS_URL: process.env.REDIS_URL || '',
  REDIS_TOKEN: process.env.REDIS_TOKEN || '',
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
  BRAIN_URL: process.env.BRAIN_URL || '',
  COMPOSIO_API_KEY: process.env.COMPOSIO_API_KEY || '',
  GROQ_API_KEY: process.env.GROQ_API_KEY || '',
  EARLY_ACCESS_ENABLED: process.env.EARLY_ACCESS_ENABLED || '',
  GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY || '',
  AUTUMN_SECRET_KEY: process.env.AUTUMN_SECRET_KEY || '',
  AI_SYSTEM_PROMPT: process.env.AI_SYSTEM_PROMPT || '',
  PERPLEXITY_API_KEY: process.env.PERPLEXITY_API_KEY || '',
  TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID || '',
  TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN || '',
  TWILIO_PHONE_NUMBER: process.env.TWILIO_PHONE_NUMBER || '',
  VITE_PUBLIC_ELEVENLABS_AGENT_ID: process.env.VITE_PUBLIC_ELEVENLABS_AGENT_ID || '',
  REACT_SCAN: process.env.REACT_SCAN || '',
  MICROSOFT_CLIENT_ID: process.env.MICROSOFT_CLIENT_ID || '',
  MICROSOFT_CLIENT_SECRET: process.env.MICROSOFT_CLIENT_SECRET || '',
  VOICE_SECRET: process.env.VOICE_SECRET || '',
  ARCADE_API_KEY: process.env.ARCADE_API_KEY || '',
  OPENAI_MODEL: process.env.OPENAI_MODEL || 'gpt-4',
  OPENAI_MINI_MODEL: process.env.OPENAI_MINI_MODEL || 'gpt-4o-mini',
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
  GOOGLE_S_ACCOUNT: process.env.GOOGLE_S_ACCOUNT || '',
  AXIOM_API_TOKEN: process.env.AXIOM_API_TOKEN || '',
  AXIOM_DATASET: process.env.AXIOM_DATASET || '',
  DEV_PROXY: process.env.DEV_PROXY || '',
  MEET_AUTH_HEADER: process.env.MEET_AUTH_HEADER || '',
  MEET_API_URL: process.env.MEET_API_URL || '',
  ENABLE_MEET: process.env.ENABLE_MEET as 'true' | 'false' || 'false',
  JWT_SECRET: process.env.JWT_SECRET || 'secret',
  ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY || '',
  DISABLE_CALLS: process.env.DISABLE_CALLS as 'true' | '' || '',
  DROP_AGENT_TABLES: process.env.DROP_AGENT_TABLES as 'false' | '' || '',
  THREAD_SYNC_MAX_COUNT: process.env.THREAD_SYNC_MAX_COUNT as '5' | '20' | '10' || '5',
  THREAD_SYNC_LOOP: process.env.THREAD_SYNC_LOOP as 'false' | 'true' || 'false',
  DISABLE_WORKFLOWS: process.env.DISABLE_WORKFLOWS as 'true' | '' || '',
  AUTORAG_ID: process.env.AUTORAG_ID || '',
  USE_OPENAI: process.env.USE_OPENAI as 'true' | '' || '',
  CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID || '',
  CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN || '',
  OTEL_EXPORTER_OTLP_ENDPOINT: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || '',
  OTEL_EXPORTER_OTLP_HEADERS: process.env.OTEL_EXPORTER_OTLP_HEADERS || '',
  OTEL_SERVICE_NAME: process.env.OTEL_SERVICE_NAME || '',
  DD_API_KEY: process.env.DD_API_KEY || '',
  DD_APP_KEY: process.env.DD_APP_KEY || '',
  DD_SITE: process.env.DD_SITE || '',
};

export default vpsEnv;

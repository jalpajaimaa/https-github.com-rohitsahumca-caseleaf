import dotenv from 'dotenv';
import crypto from 'crypto';

dotenv.config();

const ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');

export function getRuntimeEnv() {
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supabasePublishableKey = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
  const supabaseSecretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();

  const missingVars: string[] = [];
  if (!supabaseUrl) missingVars.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!supabasePublishableKey) missingVars.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseSecretKey) missingVars.push('SUPABASE_SECRET_KEY');
  if (!geminiApiKey) missingVars.push('GEMINI_API_KEY');

  const supabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey && supabaseSecretKey);
  const geminiConfigured = Boolean(geminiApiKey);

  return {
    supabaseUrl,
    supabasePublishableKey,
    supabaseSecretKey,
    geminiApiKey,
    supabaseConfigured,
    geminiConfigured,
    mode: supabaseConfigured ? ('supabase' as const) : ('local_sandbox' as const),
    missingVars,
    sessionSecret: (process.env.SESSION_SECRET || '').trim() || ephemeralSessionSecret,
    port: Number(process.env.PORT || 3000),
    appUrl: (process.env.APP_URL || '').trim(),
  };
}

import { createClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://wxyfgfqaiqrfeofxemgu.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_nFlOHMTWhFzBLKTwdcAVsg_Qk_o3FND';
const DEFAULT_GOOGLE_OAUTH_CLIENT_ID =
  '418733254791-q64tdokd7vp4p99o2hfch9dh38gef34v.apps.googleusercontent.com';

const metaEnv = typeof import.meta !== 'undefined' && (import.meta as any).env ? (import.meta as any).env : {};

export const supabaseUrl: string =
  metaEnv.VITE_SUPABASE_URL ||
  DEFAULT_SUPABASE_URL;

export const supabaseKey: string =
  metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
  DEFAULT_SUPABASE_PUBLISHABLE_KEY;

export const googleOAuthClientId: string =
  metaEnv.VITE_GOOGLE_CLIENT_ID ||
  DEFAULT_GOOGLE_OAUTH_CLIENT_ID;

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
  },
});


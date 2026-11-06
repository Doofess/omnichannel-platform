export type DesktopConfig = {
  apiUrl: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
  pilotBranchId: string;
  branchWhatsAppUrl: string;
  appId: string;
};

// Landmark TLV branch click-to-chat link (docs/BRANCH_INFORMATION.md). Overridable at build time.
const DEFAULT_BRANCH_WHATSAPP_URL = 'https://wa.me/972547109495';

function required(name: string, value: string | undefined): string {
  if (value === undefined || value.trim() === '') {
    throw new Error(`Missing build-time setting ${name}. Copy apps/desktop/.env.example to .env.local and fill it in.`);
  }
  return value.trim();
}

/** Reads the MAIN_VITE_* values baked in at build time. These exist only in the main process bundle. */
export function loadConfig(): DesktopConfig {
  const env = import.meta.env;
  return {
    apiUrl: required('MAIN_VITE_API_URL', env.MAIN_VITE_API_URL),
    supabaseUrl: required('MAIN_VITE_SUPABASE_URL', env.MAIN_VITE_SUPABASE_URL),
    supabasePublishableKey: required('MAIN_VITE_SUPABASE_PUBLISHABLE_KEY', env.MAIN_VITE_SUPABASE_PUBLISHABLE_KEY),
    pilotBranchId: required('MAIN_VITE_PILOT_BRANCH_ID', env.MAIN_VITE_PILOT_BRANCH_ID),
    branchWhatsAppUrl: env.MAIN_VITE_BRANCH_WHATSAPP_URL?.trim() || DEFAULT_BRANCH_WHATSAPP_URL,
    appId: required('MAIN_VITE_APP_ID', env.MAIN_VITE_APP_ID),
  };
}

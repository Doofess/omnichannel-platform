/// <reference types="electron-vite/node" />

interface ImportMetaEnv {
  readonly MAIN_VITE_API_URL?: string;
  readonly MAIN_VITE_SUPABASE_URL?: string;
  readonly MAIN_VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly MAIN_VITE_PILOT_BRANCH_ID?: string;
  readonly MAIN_VITE_BRANCH_WHATSAPP_URL?: string;
  readonly MAIN_VITE_APP_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

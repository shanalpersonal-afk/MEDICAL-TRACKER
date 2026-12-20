import { createClient } from "@supabase/supabase-js";

// Remaining Supabase database integrations are independent of Google login.
// Initialize only when a data API actually uses the client.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
export const isSupabaseAdminConfigured = !!url && !!serviceKey;

function createConfiguredSupabaseClient() {
  if (!url || !serviceKey) {
    throw new Error("Supabase data access requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  }

  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

type SupabaseAdminClient = ReturnType<typeof createConfiguredSupabaseClient>;
let client: SupabaseAdminClient | undefined;

function getSupabaseAdminClient() {
  return client ??= createConfiguredSupabaseClient();
}

// Retain the existing client interface until the data migration.
export const supabaseAdmin = new Proxy({} as SupabaseAdminClient, {
  get(_target, property) {
    const current = getSupabaseAdminClient();
    const value = Reflect.get(current, property, current);
    return typeof value === "function" ? value.bind(current) : value;
  },
});

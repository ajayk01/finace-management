import { getAllRows } from '@/lib/catalyst';

const ACCOUNT_TABLE = 'AccountDetails';

interface AccountDetailsRow {
  ID: string | number;
  NAME: string;
}

interface AccountCacheState {
  /** Normalized account name → account ID. */
  ids: Map<string, string>;
  loading: Promise<void> | null;
}

// Kept on globalThis because Next.js bundles instrumentation and route handlers
// separately, so module-level state would not be shared between them.
const globalStore = globalThis as typeof globalThis & { __accountCache?: AccountCacheState };
const cache = (globalStore.__accountCache ??= { ids: new Map(), loading: null });

const normalize = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Replace the cache with the current contents of Catalyst's AccountDetails table.
 * Concurrent callers share one request; if it fails, the previous cache is kept.
 */
export function refreshAccountCache(): Promise<void> {
  cache.loading ??= (async () => {
    try {
      const rows = await getAllRows<AccountDetailsRow>(ACCOUNT_TABLE);
      cache.ids = new Map(
        rows.filter((row) => row.ID && row.NAME).map((row) => [normalize(row.NAME), String(row.ID)])
      );
      console.log(`✅ Account cache loaded from Catalyst (${cache.ids.size} accounts)`);
    } finally {
      cache.loading = null;
    }
  })();
  return cache.loading;
}

/** Look up an account ID by name, reloading the cache from Catalyst on a miss. */
export async function getAccountId(name: string): Promise<string | null> {
  const key = normalize(name);
  if (!cache.ids.has(key)) await refreshAccountCache();
  return cache.ids.get(key) ?? null;
}

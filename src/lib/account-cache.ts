import { getAllRows } from '@/lib/catalyst';

const ACCOUNT_TABLE = 'AccountDetails';

interface AccountDetailsRow {
  ID: string | number;
  NAME: string;
}

interface AccountCacheState {
  names: Map<string, string>;
  loading: Promise<void> | null;
}

// Kept on globalThis because Next.js bundles instrumentation and route handlers
// separately, so module-level state would not be shared between them.
const globalStore = globalThis as typeof globalThis & { __accountCache?: AccountCacheState };
const cache = (globalStore.__accountCache ??= { names: new Map(), loading: null });

/**
 * Replace the cache with the current contents of Catalyst's AccountDetails table.
 * Concurrent callers share one request; if it fails, the previous cache is kept.
 */
export function refreshAccountCache(): Promise<void> {
  cache.loading ??= (async () => {
    try {
      const rows = await getAllRows<AccountDetailsRow>(ACCOUNT_TABLE);
      cache.names = new Map(rows.map((row) => [String(row.ID), row.NAME]));
      console.log(`✅ Account cache loaded from Catalyst (${cache.names.size} accounts)`);
    } finally {
      cache.loading = null;
    }
  })();
  return cache.loading;
}

/** Look up an account name by ID, reloading the cache from Catalyst on a miss. */
export async function getAccountName(id: number): Promise<string | null> {
  const key = String(id);
  if (!cache.names.has(key)) await refreshAccountCache();
  return cache.names.get(key) ?? null;
}

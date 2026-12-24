/** Runs once when the Next.js server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { refreshAccountCache } = await import('@/lib/account-cache');
    const { fetchDevices } = await import('@/lib/device-store');

    // A Catalyst outage must never stop startup: both are read again when needed.
    const results = await Promise.allSettled([refreshAccountCache(), fetchDevices()]);
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error('Catalyst preload failed:', result.reason instanceof Error ? result.reason.message : result.reason);
      }
    }
  }
}

/**
 * Minimal Zoho Catalyst Data Store client (REST API).
 *
 * Required env: CATALYST_PROJECT_ID, CATALYST_CLIENT_ID, CATALYST_CLIENT_SECRET,
 *               CATALYST_REFRESH_TOKEN
 *               (scopes: ZohoCatalyst.tables.rows.READ, .CREATE and .DELETE)
 * Optional env: CATALYST_API_DOMAIN, CATALYST_ACCOUNTS_DOMAIN (default: India DC),
 *               CATALYST_REDIRECT_URI, CATALYST_ORG_ID,
 *               CATALYST_ENVIRONMENT ("Development" to target the development environment)
 */
const REQUEST_TIMEOUT_MS = 10_000;

/** fetch with a timeout, whose network errors say which call failed and why. */
async function catalystFetch(label: string, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    const { name, message, cause } = error as Error & { cause?: { code?: string } };
    const reason = name === 'TimeoutError' ? `no response in ${REQUEST_TIMEOUT_MS / 1000}s` : cause?.code || message;
    throw new Error(`${label} failed: ${reason} (${new URL(url).host})`);
  }
}

let cachedToken: { value: string; expiresAt: number } | null = null;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

let tokenRequest: Promise<string> | null = null;

/** Return a valid access token; concurrent callers share one refresh request. */
function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return Promise.resolve(cachedToken.value);
  tokenRequest ??= requestAccessToken().finally(() => {
    tokenRequest = null;
  });
  return tokenRequest;
}

async function requestAccessToken(): Promise<string> {
  const accountsDomain = process.env.CATALYST_ACCOUNTS_DOMAIN || 'https://accounts.zoho.in';
  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: requireEnv('CATALYST_REFRESH_TOKEN'),
    client_id: requireEnv('CATALYST_CLIENT_ID'),
    client_secret: requireEnv('CATALYST_CLIENT_SECRET'),
  });
  if (process.env.CATALYST_REDIRECT_URI) {
    params.set('redirect_uri', process.env.CATALYST_REDIRECT_URI);
  }

  const response = await catalystFetch('Catalyst token refresh', `${accountsDomain}/oauth/v2/token`, {
    method: 'POST',
    body: params,
  });
  const result = await response.json().catch(() => null);

  // Zoho can report OAuth failures with a 200 status and an `error` field.
  if (!response.ok || !result?.access_token) {
    throw new Error(`Catalyst token refresh failed (${response.status}): ${result?.error || 'no access token returned'}`);
  }

  // Renew a minute early so a token never expires mid-request.
  const lifetimeSeconds = Number(result.expires_in) || 3600;
  cachedToken = {
    value: result.access_token,
    expiresAt: Date.now() + (lifetimeSeconds - 60) * 1000,
  };
  return cachedToken.value;
}

/**
 * Call a Data Store row endpoint and return the parsed response.
 * `path` is appended to `/table/{tableName}/row`.
 */
async function rowRequest(tableName: string, path = '', init: { method?: string; body?: unknown } = {}): Promise<any> {
  const apiDomain = process.env.CATALYST_API_DOMAIN || 'https://api.catalyst.zoho.in';
  const projectId = requireEnv('CATALYST_PROJECT_ID');
  const method = init.method || 'GET';

  const headers: Record<string, string> = {
    Authorization: `Zoho-oauthtoken ${await getAccessToken()}`,
  };
  if (process.env.CATALYST_ORG_ID) headers['CATALYST-ORG'] = process.env.CATALYST_ORG_ID;
  if (process.env.CATALYST_ENVIRONMENT) headers.Environment = process.env.CATALYST_ENVIRONMENT;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await catalystFetch(
    `Catalyst ${method} on ${tableName}`,
    `${apiDomain}/baas/v1/project/${projectId}/table/${encodeURIComponent(tableName)}/row${path}`,
    {
      method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }
  );

  let result: any = null;
  try {
    // ROWIDs can exceed Number.MAX_SAFE_INTEGER, so keep them as strings.
    result = JSON.parse((await response.text()).replace(/"ROWID"\s*:\s*(\d+)/g, '"ROWID":"$1"'));
  } catch {
    // Non-JSON body (e.g. a gateway error page): reported below.
  }

  if (!response.ok || !result?.data) {
    if (response.status === 401) cachedToken = null;
    throw new Error(`Catalyst ${method} on ${tableName} failed (${response.status}): ${result?.data?.message || 'unexpected response'}`);
  }
  return result;
}

/** Fetch every row of a Data Store table, following pagination. */
export async function getAllRows<T>(tableName: string): Promise<T[]> {
  const rows: T[] = [];
  let nextToken: string | undefined;

  do {
    const result = await rowRequest(tableName, nextToken ? `?next_token=${encodeURIComponent(nextToken)}` : '');
    if (!Array.isArray(result.data)) throw new Error(`Catalyst read of ${tableName} returned an unexpected response`);
    rows.push(...result.data);
    nextToken = result.more_records ? result.next_token : undefined;
  } while (nextToken);

  return rows;
}

/** Insert one row and return it, including its generated ROWID. */
export async function insertRow<T>(tableName: string, row: Record<string, unknown>): Promise<T> {
  const { data } = await rowRequest(tableName, '', { method: 'POST', body: [row] });
  return Array.isArray(data) ? data[0] : data;
}

export async function deleteRow(tableName: string, rowId: string): Promise<void> {
  await rowRequest(tableName, `/${encodeURIComponent(rowId)}`, { method: 'DELETE' });
}

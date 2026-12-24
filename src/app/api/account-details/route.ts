import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { refreshAccountCache } from '@/lib/account-cache';
import { getAllRows, insertRow } from '@/lib/catalyst';

const ACCOUNT_TABLE = 'AccountDetails';

interface AccountDetailsRow {
  ROWID: string;
  ID: string | number;
  NAME: string;
}

const normalize = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

// POST — add an account (ID and NAME) to Catalyst's AccountDetails table.
// Listed in the middleware's public paths, so it needs no login (called by the mobile app).
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const id = Number(body?.id);
    const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';

    if (!Number.isSafeInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'id must be a positive whole number' }, { status: 400 });
    }
    if (!name) {
      return NextResponse.json({ error: 'name is required' }, { status: 400 });
    }

    // Bank alerts find the ID by NAME, so a repeated name would be ambiguous.
    const rows = await getAllRows<AccountDetailsRow>(ACCOUNT_TABLE);
    const sameId = rows.find((row) => String(row.ID) === String(id));
    if (sameId) {
      return NextResponse.json({ error: `Account ID ${id} already exists as "${sameId.NAME}"` }, { status: 409 });
    }
    const sameName = rows.find((row) => normalize(row.NAME || '') === normalize(name));
    if (sameName) {
      return NextResponse.json({ error: `"${sameName.NAME}" already exists with ID ${sameName.ID}` }, { status: 409 });
    }

    await insertRow<AccountDetailsRow>(ACCOUNT_TABLE, { ID: id, NAME: name });

    // The row is saved either way; lookups reload the cache on a miss.
    await refreshAccountCache().catch((error) => console.warn('Account cache refresh failed:', error));

    return NextResponse.json({ success: true, id, name }, { status: 201 });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : 'Failed to create account';
    console.error('Account details POST error:', errMsg);
    return NextResponse.json({ error: errMsg }, { status: 500 });
  }
}

import { deleteRow, getAllRows, insertRow } from '@/lib/catalyst';

const DEVICE_TABLE = 'DeviceDetails';

export interface Device {
  ROWID: string;
  /** FCM registration token of the device. */
  DEVICE_ID: string;
}

// On globalThis so instrumentation and route handlers share it (see account-cache.ts).
const globalStore = globalThis as typeof globalThis & { __lastKnownDevices?: Device[] };

/** Read all devices from Catalyst and remember them for when Catalyst is down. */
export async function fetchDevices(): Promise<Device[]> {
  const rows = await getAllRows<Device>(DEVICE_TABLE);
  globalStore.__lastKnownDevices = rows.filter((row) => row.DEVICE_ID);
  return globalStore.__lastKnownDevices;
}

/** Devices to notify: the live list, or the last known one if Catalyst is unreachable. */
export async function getDevices(): Promise<Device[]> {
  try {
    return await fetchDevices();
  } catch (error) {
    const lastKnown = globalStore.__lastKnownDevices;
    if (!lastKnown) throw error;
    console.warn('Catalyst device read failed, using last known devices:', error instanceof Error ? error.message : error);
    return lastKnown;
  }
}

/** Register a device token. Registering an existing token is a no-op. */
export async function registerDevice(token: string): Promise<{ id: string; created: boolean }> {
  const existing = (await fetchDevices()).find((device) => device.DEVICE_ID === token);
  if (existing) return { id: existing.ROWID, created: false };

  const row = await insertRow<Device>(DEVICE_TABLE, { DEVICE_ID: token });
  globalStore.__lastKnownDevices = [...(globalStore.__lastKnownDevices ?? []), { ROWID: row.ROWID, DEVICE_ID: token }];
  return { id: row.ROWID, created: true };
}

export async function removeDevice(rowId: string): Promise<void> {
  await deleteRow(DEVICE_TABLE, rowId);
  globalStore.__lastKnownDevices = globalStore.__lastKnownDevices?.filter((device) => device.ROWID !== rowId);
}

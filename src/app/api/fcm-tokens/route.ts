import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { fetchDevices, registerDevice, removeDevice } from '@/lib/device-store';



// GET — list all registered devices
export async function GET() {
  try {
    // DeviceDetails has no name column, and this route is public, so label each
    // device with the end of its token instead of exposing the token itself.
    const devices = (await fetchDevices()).map((device) => ({
      ID: device.ROWID,
      DEVICE_NAME: `Device …${device.DEVICE_ID.slice(-6)}`,
    }));
    return NextResponse.json({ devices });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : 'Failed to fetch devices';
    console.error('FCM tokens GET error:', errMsg);
    return NextResponse.json({ error: errMsg }, { status: 500 });
  }
}

// POST — register a device token
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { token } = body;

    if (!token) {
      return NextResponse.json({ error: 'token is required' }, { status: 400 });
    }

    const { id, created } = await registerDevice(token);
    return NextResponse.json({ success: true, message: created ? 'Device registered' : 'Device already registered', id });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : 'Failed to register device';
    console.error('FCM tokens POST error:', errMsg);
    return NextResponse.json({ error: errMsg }, { status: 500 });
  }
}

// DELETE — remove a device
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Device id is required' }, { status: 400 });
    }

    await removeDevice(id);
    return NextResponse.json({ success: true, message: 'Device removed' });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : 'Failed to delete device';
    console.error('FCM tokens DELETE error:', errMsg);
    return NextResponse.json({ error: errMsg }, { status: 500 });
  }
}

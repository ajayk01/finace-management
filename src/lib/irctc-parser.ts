/**
 * Parser for IRCTC "Booking Confirmation on IRCTC" emails.
 *
 * The email body is a set of HTML tables. Booking details are laid out as
 * label/value cell pairs ("PNR No. :" | "4448419532"), passengers as a table
 * with an 8-column header row, and fares as a 4-column header row followed by
 * a value row. We flatten every <td> into a list of plain-text cells and read
 * values by position relative to their labels.
 */

export interface IrctcPassenger {
  slNo: number;
  name: string;
  age: string;
  gender: string;
  catering: string;
  status: string;
  coach: string;
  berth: string;
}

export interface IrctcBooking {
  pnr: string;
  trainNumber: string;
  trainName: string;
  quota: string;
  transactionId: string;
  bookedAt: string;
  travelClass: string;
  from: string;
  to: string;
  boardingAt: string;
  journeyDate: string;
  boardingDate: string;
  departure: string;
  arrival: string;
  reservationUpTo: string;
  distance: string;
  adults: number;
  children: number;
  passengers: IrctcPassenger[];
  fare: {
    ticketFare: number | null;
    convenienceFee: number | null;
    insurancePremium: number | null;
    totalFare: number | null;
  };
}

export const IRCTC_SUBJECT = 'Booking Confirmation on IRCTC';

export function isIrctcBookingSubject(subject: string): boolean {
  return (subject || '').toLowerCase().includes(IRCTC_SUBJECT.toLowerCase());
}

function cellText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCells(html: string): string[] {
  const cells: string[] = [];
  const re = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) cells.push(cellText(m[1]));
  return cells;
}

/** Normalise a label for comparison: lowercase, drop ":" "*" and extra spaces. */
function normLabel(s: string): string {
  return s.toLowerCase().replace(/[:*]/g, '').replace(/\s+/g, ' ').trim();
}

function valueAfter(cells: string[], label: string): string {
  const target = normLabel(label);
  const i = cells.findIndex((c) => normLabel(c) === target);
  return i >= 0 && i + 1 < cells.length ? cells[i + 1] : '';
}

/** For cells like "Adult: 1" where label and value share a cell. */
function inlineValue(cells: string[], label: string): string {
  const re = new RegExp(`^${label}\\s*:\\s*(.*)$`, 'i');
  for (const c of cells) {
    const m = c.match(re);
    if (m) return m[1].trim();
  }
  return '';
}

function parseRupees(s: string): number | null {
  const m = (s || '').match(/([\d,]+(?:\.\d+)?)/);
  return m ? parseFloat(m[1].replace(/,/g, '')) : null;
}

function parsePassengers(cells: string[]): IrctcPassenger[] {
  const headerEnd = cells.findIndex((c) => normLabel(c).startsWith('seat / berth'));
  if (headerEnd < 0) return [];

  const passengers: IrctcPassenger[] = [];
  for (let i = headerEnd + 1; i + 7 < cells.length; i += 8) {
    const row = cells.slice(i, i + 8);
    if (!/^\d+$/.test(row[0])) break; // passenger rows start with the serial number
    passengers.push({
      slNo: Number(row[0]),
      name: row[1],
      age: row[2],
      gender: row[3],
      catering: row[4],
      status: row[5],
      coach: row[6],
      berth: row[7],
    });
  }
  return passengers;
}

function parseFare(cells: string[]): IrctcBooking['fare'] {
  const totalHeader = cells.findIndex((c) => normLabel(c) === 'total fare');
  // Header row: Ticket Fare | Convenience Fee | Travel Insurance Premium | Total Fare
  const values = totalHeader >= 0 ? cells.slice(totalHeader + 1, totalHeader + 5) : [];
  return {
    ticketFare: parseRupees(values[0]),
    convenienceFee: parseRupees(values[1]),
    insurancePremium: parseRupees(values[2]),
    totalFare: parseRupees(values[3]),
  };
}

export function parseIrctcBooking(html: string): IrctcBooking | null {
  const cells = extractCells(html || '');
  const pnr = valueAfter(cells, 'PNR No. :');
  if (!pnr) return null;

  const [trainNumber = '', trainName = ''] = valueAfter(cells, 'Train No. / Name :')
    .split('/')
    .map((s) => s.trim());

  return {
    pnr,
    trainNumber,
    trainName,
    quota: valueAfter(cells, 'Quota :'),
    transactionId: valueAfter(cells, 'Transaction ID :'),
    bookedAt: valueAfter(cells, 'Date & Time of Booking :').replace(/\s*HRS$/i, ''),
    travelClass: valueAfter(cells, 'Class :'),
    from: valueAfter(cells, 'From :'),
    to: valueAfter(cells, 'To :'),
    boardingAt: valueAfter(cells, 'Boarding At :'),
    journeyDate: valueAfter(cells, 'Date of Journey :'),
    boardingDate: valueAfter(cells, 'Date Of Boarding :'),
    departure: valueAfter(cells, 'Scheduled Departure* :'),
    arrival: valueAfter(cells, 'Scheduled Arrival :'),
    reservationUpTo: valueAfter(cells, 'Reservation Up to :').replace(/\(\s+/g, '('),
    distance: valueAfter(cells, 'Distance :'),
    adults: Number(inlineValue(cells, 'Adult')) || 0,
    children: Number(inlineValue(cells, 'Child')) || 0,
    passengers: parsePassengers(cells),
    fare: parseFare(cells),
  };
}

/** Pull the station code out of "MGR CHENNAI CTL (MAS)" → "MAS". */
export function stationCode(station: string): string {
  const m = station.match(/\(\s*([A-Z]+)\s*\)\s*$/);
  return m ? m[1] : station;
}

/** True if any passenger's name contains `name` as a whole word (case-insensitive). */
export function hasPassenger(booking: IrctcBooking, name: string): boolean {
  const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  return booking.passengers.some((p) => re.test(p.name));
}

/** Build the FCM title/body/data. FCM `data` values must all be strings. */
export function buildIrctcNotification(booking: IrctcBooking) {
  const from = stationCode(booking.from);
  const to = stationCode(booking.to);
  const seats = booking.passengers
    .map((p) => `${p.coach}/${p.berth} (${p.status})`)
    .join(', ');

  const title = `🚆 Ticket Booked: ${booking.trainNumber} ${booking.trainName}`;
  const body = `PNR ${booking.pnr} • ${from} → ${to} • ${booking.departure} • ${seats}`;

  // Note: FCM rejects reserved data keys such as "from", "notification",
  // "message_type" and anything prefixed "google" / "gcm".
  const data: Record<string, string> = {
    type: 'IRCTC_BOOKING',
    pnr: booking.pnr,
    trainNumber: booking.trainNumber,
    trainName: booking.trainName,
    quota: booking.quota,
    travelClass: booking.travelClass,
    fromStation: booking.from,
    fromCode: from,
    toStation: booking.to,
    toCode: to,
    boardingAt: booking.boardingAt,
    journeyDate: booking.journeyDate,
    departure: booking.departure,
    arrival: booking.arrival,
    distance: booking.distance,
    transactionId: booking.transactionId,
    bookedAt: booking.bookedAt,
    totalFare: booking.fare.totalFare != null ? String(booking.fare.totalFare) : '',
    passengers: JSON.stringify(
      booking.passengers.map(({ name, age, gender, status, coach, berth }) => ({
        name, age, gender, status, coach, berth,
      }))
    ),
  };

  return { title, body, data };
}

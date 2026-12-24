import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getAccountName } from '@/lib/account-cache';
import { sendToAllDevices } from '@/lib/fcm';
import {
  isIrctcBookingSubject,
  parseIrctcBooking,
  hasPassenger,
  buildIrctcNotification,
} from '@/lib/irctc-parser';

/** Only notify for IRCTC bookings that include this passenger (whole-word, case-insensitive). */
const IRCTC_NOTIFY_PASSENGER = process.env.IRCTC_NOTIFY_PASSENGER || 'Ajay';

interface ParsedTransaction 
{
  amount: number;
  accountLast4: string;
  description: string;
}

/**
 * Map account last 4 digits to account ID. Names come from Catalyst's AccountDetails table;
 * fallbackName is used only when Catalyst can't provide one.
 * A single fromAddress can have multiple accounts (e.g. multiple CCs from same bank).
 */
const ACCOUNT_MAP: Record<string, { id: number; fallbackName: string }> = 
{
  '9003': { id: 9, fallbackName: 'ICICI Coral CC' },
  '1004': { id: 7, fallbackName: 'Amazon Pay ICICI CC' },
  '8789': { id: 3, fallbackName: 'HDFC Bank' },
  '2138': { id: 20, fallbackName: 'HDFC Diners Black' },
  '9615': { id: 18, fallbackName: 'Airtel Axis CC' },
  '1238': { id: 22, fallbackName: 'SBI Pulse CC' },
  '4674': { id: 23, fallbackName: 'HDFC PhonePe Ultimo' },
  '6282': { id: 27, fallbackName: 'HSBC CC' },
  '9639': { id: 31, fallbackName: 'HDFC CC Regalia Gold' },
  '4518': { id: 4, fallbackName: 'Canara Bank' },
};

// ---------------------------------------------------------------------------
//  Per-sender parsers
//  Each parser takes the email text (summary or HTML) and returns a parsed
//  transaction or null. Multiple patterns per sender are supported because
//  a single fromAddress can send alerts for different cards / accounts.
// ---------------------------------------------------------------------------

type TransactionParser = (text: string) => ParsedTransaction | null;

function stripHtml(input: string): string {
  return (input || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDescription(input: string): string {
  return (input || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*(?:Date\s*:|UPI Transaction Reference Number\s*:|If not done by you|Warm Regards|Thanks and Regards).*$/i, '')
    .replace(/[|,;:\-\s]+$/g, '')
    .trim();
}

function parseTransactionFromSources(fromAddress: string, candidates: string[]): ParsedTransaction | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const parsed = parseTransaction(fromAddress, candidate);
    if (parsed) {
      return {
        ...parsed,
        description: cleanDescription(parsed.description),
      };
    }
  }
  return null;
}

/**
 * ICICI Bank — credit card transaction alerts.
 * Pattern: "Credit Card XX9003 has been used for a transaction of INR 30.00 on … Info: UPI-…"
 */
const parseICICI: TransactionParser = (text) => {
  const pattern = /Credit Card\s+XX(\d{4})\s+has been used for a transaction of\s+INR\s+([\d,]+(?:\.\d{2})?)\s+on\s+.+?(?:Info:\s*(.+?))?(?:\.|<br)/i;
  const m = text.match(pattern);
  if (!m) return null;
  return {
    accountLast4: m[1],
    amount: parseFloat(m[2].replace(/,/g, '')),
    description: m[3]?.trim() || '',
  };
};

/**
 * HDFC Bank — credit card alerts.
 * "Rs. 5999.00 has been debited from your HDFC Bank Credit Card ending 2138 towards PETER ENGLAND on 23 May, 2026"
 */
const parseHDFCCreditCard: TransactionParser = (text) => {
  const pattern = /Rs\.?\s*([\d,]+(?:\.\d{2})?)\s+has been debited from (?:your )?HDFC Bank Credit Card ending\s+(\d{4})\s+towards\s+(.+?)\s+on\s+/i;
  const m = text.match(pattern);
  if (!m) return null;
  return {
    amount: parseFloat(m[1].replace(/,/g, '')),
    accountLast4: m[2],
    description: m[3]?.trim() || '',
  };
};

/**
 * HDFC Bank - RuPay Credit Card UPI debit alerts.
 * "Rs.30.00 has been debited from your RuPay Credit Card (ending 4674) Paid to paytm... Date: 20-07-26 UPI Transaction Reference Number: 1266..."
 */
const parseHDFCRuPayUPI: TransactionParser = (text) => {
  const pattern = /Rs\.?\s*([\d,]+(?:\.\d{2})?)\s+has been debited from your RuPay Credit Card\s*\(ending\s*(\d{4})\)\s*Paid to\s+(.+?)\s+Date\s*:/i;
  const m = text.match(pattern);
  if (!m) return null;

  const upiRefMatch = text.match(/UPI Transaction Reference Number\s*:?\s*(\d{6,})/i);
  const merchant = m[3]?.trim() || '';
  const upiRef = upiRefMatch?.[1] || '';

  return {
    amount: parseFloat(m[1].replace(/,/g, '')),
    accountLast4: m[2],
    description: upiRef ? `${cleanDescription(merchant)} | UPI Ref: ${upiRef}` : cleanDescription(merchant),
  };
};

/**
 * HDFC Bank — bank account debit / UPI alerts.
 * Pattern 1: "Rs.1304.05 is debited from your account ending 8789 towards VPA paytm-… on 28-05-26"
 * Pattern 2: "Rs.9048.00 has been debited from account 8789 to VPA cred.club@axisb CRED Club on 02-02-26"
 */
const parseHDFCBank: TransactionParser = (text) => {
  const pattern = /Rs\.?\s*([\d,]+(?:\.\d{2})?)\s+(?:is|has been) debited from (?:your )?account(?: ending)?\s+(\d{4})\s+(?:towards|to)\s+(.+?)\s+on\s+/i;
  const m = text.match(pattern);
  if (!m) return null;
  return {
    amount: parseFloat(m[1].replace(/,/g, '')),
    accountLast4: m[2],
    description: m[3]?.trim() || '',
  };
};

/**
 * Axis Bank — credit card alerts (structured HTML format).
 * Extracts from subject pattern: "INR 6000 spent on credit card no. XX9615"
 * and HTML fields: "Transaction Amount:", "Merchant Name:", "Credit Card No."
 */
const parseAxisBank: TransactionParser = (text) => {
  // Try subject/summary pattern first: "INR 6000 spent on credit card no. XX9615"
  // Axis emails can include whole numbers, 1 decimal, or 2 decimals.
  const subjectPattern = /INR\s*([\d,]+(?:\.\d{1,2})?)\s+spent on credit card no\.\s*XX(\d{4})/i;
  const subjectMatch = text.match(subjectPattern);

  let amount: number | null = null;
  let accountLast4 = '';

  if (subjectMatch) {
    amount = parseFloat(subjectMatch[1].replace(/,/g, ''));
    accountLast4 = subjectMatch[2];
  } else {
    // Fallback for forwarded mails where subject may be absent in parsed text:
    // parse body labels like "Transaction Amount: INR 255.4" and "... No. XX9615".
    const amountMatch = text.match(/Transaction Amount:\s*(?:INR\s*)?([\d,]+(?:\.\d{1,2})?)/i);
    const cardMatch = text.match(/(?:Credit Card No\.?|Axis Bank Credit Card No\.?)\s*XX(\d{4})/i);

    if (!amountMatch || !cardMatch) return null;

    amount = parseFloat(amountMatch[1].replace(/,/g, ''));
    accountLast4 = cardMatch[1];
  }

  // Extract merchant from either stripped text or raw HTML snippets.
  const merchantPatterns = [
    /Merchant Name:\s*([A-Z0-9 .,&\-_/]{2,80}?)(?:\s+Axis Bank Credit Card No\.|\s+Date\s*&\s*Time:|\s+Available Limit\*?:|\s+Total Credit Limit\*?:|$)/i,
    /Merchant Name:\s*<\/div>\s*<div[^>]*>\s*(.+?)\s*(?:<br|<\/div)/i,
  ];

  let description = '';
  for (const pattern of merchantPatterns) {
    const merchantMatch = text.match(pattern);
    if (merchantMatch?.[1]) {
      description = merchantMatch[1].replace(/\s+/g, ' ').trim();
      break;
    }
  }

  return { amount, accountLast4, description };
};

/**
 * SBI Card — credit card transaction alerts.
 * "Rs.101.00 spent on your SBI Credit Card ending 1238 at IILIndianRailwaysUT on 22/04/26."
 */
const parseSBICard: TransactionParser = (text) => {
  const pattern = /Rs\.?\s*([\d,]+(?:\.\d{2})?)\s+spent on your SBI Credit Card ending\s+(\d{4})\s+at\s+(.+?)\s+on\s+/i;
  const m = text.match(pattern);
  if (!m) return null;
  return {
    amount: parseFloat(m[1].replace(/,/g, '')),
    accountLast4: m[2],
    description: m[3]?.trim() || '',
  };
};

/**
 * HSBC Bank - credit card transaction alerts.
 * "your HSBC Credit Card xx6282 was used for a transaction of INR 1044.00 at MAZIF T P on 15/09/26"
 */
const parseHSBCCard: TransactionParser = (text) => {
  const pattern = /HSBC Credit Card\s+xx(\d{4})\s+was used for a transaction of\s+INR\s+([\d,]+(?:\.\d{2})?)\s+at\s+(.+?)\s+on\s+\d{2}\/\d{2}\/\d{2}/i;
  const m = text.match(pattern);
  if (!m) return null;
  return {
    accountLast4: m[1],
    amount: parseFloat(m[2].replace(/,/g, '')),
    description: m[3]?.trim() || '',
  };
};

/**
 * Canara Bank - UPI/IMPS debit alerts.
 * "An amount of INR 100.00 has been DEBITED on 13/11/26 from your account XXXX4518 to K AJAY with UPI Ref No.:668362693445."
 */
const parseCanaraBank: TransactionParser = (text) => {
  const pattern = /An amount of\s+INR\s+([\d,]+(?:\.\d{1,2})?)\s+has been DEBITED on\s+\d{2}\/\d{2}\/\d{2}\s+from your account\s+X+(\d{4})\s+to\s+(.+?)\s+with UPI Ref No\.?\s*:?\s*(\d{6,})?/i;
  const m = text.match(pattern);
  if (!m) return null;
  const merchant = m[3]?.trim() || '';
  return {
    amount: parseFloat(m[1].replace(/,/g, '')),
    accountLast4: m[2],
    description: m[4] ? `${merchant} | UPI Ref: ${m[4]}` : merchant,
  };
};

/**
 * Registry: fromAddress substring → list of parsers to try (in order).
 * The first parser that returns a result wins.
 * Key is matched case-insensitively against the fromAddress.
 */
const SENDER_PARSERS: { match: string; parsers: TransactionParser[] }[] = [
  { match: 'icicibank', parsers: [parseICICI] },
  { match: 'hdfcbank',  parsers: [parseHDFCCreditCard, parseHDFCRuPayUPI, parseHDFCBank] },
  { match: 'axis',      parsers: [parseAxisBank] },
  { match: 'sbicard',   parsers: [parseSBICard] },
  { match: 'hsbc',      parsers: [parseHSBCCard] },
  { match: 'canarabank', parsers: [parseCanaraBank] },
];

/**
 * Parse transaction by looking up parsers for the given fromAddress.
 * Falls back to trying ALL parsers if fromAddress is unknown.
 */
function parseTransaction(fromAddress: string, text: string): ParsedTransaction | null {
  const from = (fromAddress || '').toLowerCase();

  // Find parsers matching this sender
  const matched = SENDER_PARSERS.filter((s) => from.includes(s.match));

  const parsersToTry = matched.length > 0
    ? matched.flatMap((s) => s.parsers)
    : SENDER_PARSERS.flatMap((s) => s.parsers); // fallback: try all

  for (const parser of parsersToTry) {
    const result = parser(text);
    if (result) return result;
  }
  return null;
}

/**
 * Resolve an account from its last 4 digits. If Catalyst is down or has no such ID,
 * the local fallback name is used and `fromCatalyst` is false.
 */
async function findAccount(last4: string): Promise<{ id: number; name: string; fromCatalyst: boolean } | null> {
  const account = ACCOUNT_MAP[last4];
  if (!account) return null;

  try {
    const name = await getAccountName(account.id);
    if (name) return { id: account.id, name, fromCatalyst: true };
    console.warn(`⚠️ Account ID ${account.id} not found in Catalyst AccountDetails`);
  } catch (e) {
    console.error('Catalyst account lookup failed:', e instanceof Error ? e.message : e);
  }
  return { id: account.id, name: account.fallbackName, fromCatalyst: false };
}

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get('content-type') || '';
    let payload: any;

    if (contentType.includes('application/json')) {
      payload = await request.json();
    } else if (contentType.includes('application/x-www-form-urlencoded')) {
      const formData = await request.formData();
      payload = Object.fromEntries(formData.entries());
    } else {
      payload = await request.text();
    }

    console.log('📧 Zoho Webhook received:', JSON.stringify(payload, null, 2));

    const fromAddress: string = payload?.fromAddress || payload?.from || '';
    const subjectText: string = stripHtml(String(payload?.subject || ''));
    const summaryText: string = stripHtml(String(payload?.summary || ''));
    const rawHtmlText: string = String(payload?.html || '');
    const htmlText: string = stripHtml(rawHtmlText);
    const text: string = subjectText || summaryText || htmlText;

    // IRCTC booking confirmations are handled separately from bank alerts.
    if (isIrctcBookingSubject(subjectText)) {
      const booking = parseIrctcBooking(rawHtmlText);
      if (!booking) {
        console.log('⚠️ IRCTC mail received but booking details could not be parsed');
        return NextResponse.json({ success: true, message: 'IRCTC mail received, could not parse booking' });
      }

      console.log('🚆 Parsed IRCTC booking:', booking);

      if (!hasPassenger(booking, IRCTC_NOTIFY_PASSENGER)) {
        return NextResponse.json({ success: true, message: 'IRCTC booking parsed, passenger not matched', booking });
      }

      const { title, body, data } = buildIrctcNotification(booking);
      try {
        await sendToAllDevices(title, body, data);
        console.log('📲 IRCTC push notification sent');
      } catch (e) {
        console.error('FCM notification error:', e);
      }

      return NextResponse.json({ success: true, message: 'IRCTC booking parsed and notification sent', booking });
    }

    if (!text) {
      return NextResponse.json({ success: true, message: 'Webhook received, no content to parse' });
    }

    // Prefer subject/summary first, then stripped HTML, then raw HTML fallback.
    const parsed = parseTransactionFromSources(fromAddress, [subjectText, summaryText, htmlText, rawHtmlText]);
    if (!parsed) {
      console.log('⚠️ Could not parse transaction from email');
      return NextResponse.json({ success: true, message: 'Webhook received, could not parse transaction' });
    }

    console.log('💳 Parsed transaction:', parsed);

    // Find account by last 4 digits
    const account = await findAccount(parsed.accountLast4);
    if (!account) {
      console.warn(`⚠️ No account found ending with ${parsed.accountLast4}`);
      // Still send notification even if account not found
      try {
        await sendToAllDevices(
          'Add Transaction',
          `Transaction Amount: ₹${parsed.amount}, Account: XX${parsed.accountLast4} (not mapped), Description: ${parsed.description || 'N/A'}`,
          { accountLast4: parsed.accountLast4, amount: String(parsed.amount), description: parsed.description }
        );
      } catch (e) { console.error('FCM error:', e); }

      return NextResponse.json({ success: true, message: 'Transaction parsed but account not found', parsed });
    }

    // Send push notification to all registered devices
    const notifMessage = `Transaction Amount: ₹${parsed.amount}, Account: ${account.name}${parsed.description ? `, Description: ${parsed.description}` : ''}`;
    try {
      await sendToAllDevices(
        'Add Transaction',
        notifMessage,
        {
          accountId: String(account.id),
          amount: String(parsed.amount),
          description: parsed.description,
          // Sent only when the name could not be read from Catalyst.
          ...(account.fromCatalyst ? {} : { accountName: account.name }),
        }
      );
      console.log('📲 Push notification sent');
    } catch (e) {
      console.error('FCM notification error:', e);
    }

    return NextResponse.json({
      success: true,
      message: 'Transaction parsed and notification sent',
      transaction: { amount: parsed.amount, account: account.name, description: parsed.description },
    });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : 'Webhook processing failed';
    console.error('Zoho webhook error:', errMsg);
    return NextResponse.json({ error: errMsg }, { status: 500 });
  }
}

export async function GET() 
{
  return NextResponse.json({ status: 'Zoho webhook is active' });
}

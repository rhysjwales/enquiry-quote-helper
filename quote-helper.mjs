#!/usr/bin/env node
// Enquiry-to-quote helper: turns a customer enquiry into a draft reply and a draft quote.
// Nothing is ever sent. The business owner reviews and edits every draft before replying.
//
// Usage:
//   node quote-helper.mjs [--enquiry sample-enquiry.json] [--prices price-list.csv]
//                         [--business business.json] [--prompt prompt-template.txt]
//                         [--out output] [--dry-run]

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

// ---------- Command line ----------

function parseArgs(argv) {
  const opts = {
    enquiry: join(HERE, 'sample-enquiry.json'),
    prices: join(HERE, 'price-list.csv'),
    business: join(HERE, 'business.json'),
    prompt: join(HERE, 'prompt-template.txt'),
    out: join(HERE, 'output'),
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (['--enquiry', '--prices', '--business', '--prompt', '--out'].includes(arg)) {
      const value = argv[++i];
      if (!value) fail(`Missing value for ${arg}`);
      opts[arg.slice(2)] = resolve(value);
    } else fail(`Unknown option: ${arg}`);
  }
  return opts;
}

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function usage() {
  console.log(`Enquiry-to-quote helper

Usage: node quote-helper.mjs [options]

  --enquiry <file>   Enquiry JSON (default: sample-enquiry.json)
  --prices <file>    Price list CSV (default: price-list.csv)
  --business <file>  Business details JSON (default: business.json)
  --prompt <file>    Prompt template (default: prompt-template.txt)
  --out <folder>     Output folder (default: output/)
  --dry-run          Force offline demo mode, even if an API key is set
  -h, --help         Show this help
`);
}

// ---------- Loading files ----------

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    fail(`Could not read ${path}: ${err.message}`);
  }
}

// Small CSV parser that handles quoted fields and commas inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows.filter(r => r.some(v => v.trim() !== ''));
  return body.map(r => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

function loadPriceList(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (err) { fail(`Could not read ${path}: ${err.message}`); }
  return parseCsv(text).map(r => ({
    code: r.code,
    description: r.description,
    unit: r.unit,
    unitPrice: Number(r.unit_price_gbp),
    keywords: r.keywords.split('|').map(k => k.trim().toLowerCase()).filter(Boolean),
  }));
}

// ---------- Matching the enquiry to the price list ----------

const NUMBER_WORDS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Finds a keyword in the text and returns the quantity mentioned just before it, if any.
function findKeyword(text, keyword) {
  const pattern = new RegExp(
    `(^|[^a-z0-9])(?:(\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\\s+(?:new\\s+|extra\\s+|more\\s+)?)?${escapeRegExp(keyword)}(?=$|[^a-z0-9]|s\\b)`,
    'i',
  );
  const match = pattern.exec(text);
  if (!match) return null;
  let quantity = 1;
  if (match[2]) {
    const q = match[2].toLowerCase();
    quantity = /^\d+$/.test(q) ? Number(q) : NUMBER_WORDS[q];
  }
  return { quantity };
}

function matchItems(message, priceList) {
  const text = message.toLowerCase();
  const matched = [];
  for (const item of priceList) {
    for (const keyword of item.keywords) {
      const hit = findKeyword(text, keyword);
      if (hit) {
        matched.push({ ...item, quantity: hit.quantity, matchedKeyword: keyword });
        break;
      }
    }
  }
  return matched;
}

// ---------- Building the quote ----------

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function buildQuote(items, business) {
  const lines = items.map(item => ({
    code: item.code,
    description: item.description,
    unit: item.unit,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: round2(item.quantity * item.unitPrice),
  }));
  const subtotal = round2(lines.reduce((sum, l) => sum + l.lineTotal, 0));
  const vatRate = business.vatRegistered ? business.vatRate : 0;
  const vat = round2(subtotal * vatRate);
  return { lines, subtotal, vatRate, vat, total: round2(subtotal + vat) };
}

function gbp(n) {
  return '£' + n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatQuoteText(quote, enquiry, business) {
  const out = [];
  out.push(`DRAFT QUOTE (for review, not sent)`);
  out.push(`${business.name}`);
  out.push(`Customer: ${enquiry.customer.name}`);
  if (enquiry.customer.location) out.push(`Location: ${enquiry.customer.location}`);
  out.push(`Reference: ${enquiry.id}`);
  out.push('');
  if (quote.lines.length === 0) {
    out.push('No items from the price list were recognised in this enquiry.');
    out.push('Please review the enquiry by hand and price it manually.');
    return out.join('\n') + '\n';
  }
  const widths = [6, 44, 5, 12, 12];
  const row = (cells) => cells.map((c, i) => i >= 2 ? String(c).padStart(widths[i]) : String(c).padEnd(widths[i])).join('  ');
  out.push(row(['Code', 'Description', 'Qty', 'Unit price', 'Line total']));
  out.push(row(widths.map(w => '-'.repeat(w))));
  for (const l of quote.lines) {
    out.push(row([l.code, l.description, l.quantity, gbp(l.unitPrice), gbp(l.lineTotal)]));
  }
  out.push('');
  out.push(row(['', '', '', 'Subtotal', gbp(quote.subtotal)]));
  if (quote.vatRate > 0) out.push(row(['', '', '', `VAT ${Math.round(quote.vatRate * 100)}%`, gbp(quote.vat)]));
  out.push(row(['', '', '', 'Total', gbp(quote.total)]));
  out.push('');
  out.push(`This quote is valid for ${business.quoteValidityDays} days.`);
  return out.join('\n') + '\n';
}

// ---------- Drafting the reply ----------

function firstName(fullName) {
  return (fullName || 'there').trim().split(/\s+/)[0];
}

function draftReplyOffline(enquiry, quote, business) {
  const lines = [];
  lines.push(`Subject: Your enquiry to ${business.name} (ref ${enquiry.id})`);
  lines.push('');
  lines.push(`Dear ${firstName(enquiry.customer.name)},`);
  lines.push('');
  lines.push(`Thank you for getting in touch with ${business.name}.`);
  lines.push('');
  if (quote.lines.length === 0) {
    lines.push('Thanks for the details. We could not match your request to our standard price list automatically, so one of the team will look at it personally and come back to you with a quote.');
  } else {
    lines.push('Based on what you described, here is an estimate:');
    lines.push('');
    for (const l of quote.lines) {
      const qty = l.quantity > 1 ? `${l.quantity} x ` : '';
      lines.push(`  - ${qty}${l.description}: ${gbp(l.lineTotal)}`);
    }
    lines.push('');
    if (quote.vatRate > 0) {
      lines.push(`Subtotal: ${gbp(quote.subtotal)}`);
      lines.push(`VAT at ${Math.round(quote.vatRate * 100)}%: ${gbp(quote.vat)}`);
    }
    lines.push(`Estimated total: ${gbp(quote.total)}`);
    lines.push('');
    lines.push(`This is an estimate based on your message. We would confirm the final price after a quick look at the job, and the quote would be valid for ${business.quoteValidityDays} days.`);
    lines.push('');
    lines.push('If you would like to go ahead or have any questions, just reply to this email or give us a call.');
  }
  lines.push('');
  lines.push('Kind regards,');
  lines.push(business.ownerName);
  lines.push(business.name);
  if (business.phone) lines.push(business.phone);
  return lines.join('\n') + '\n';
}

function fillPrompt(template, { enquiry, priceList, business }) {
  const prices = priceList
    .map(p => `${p.code} | ${p.description} | per ${p.unit} | ${gbp(p.unitPrice)}`)
    .join('\n');
  return template
    .replaceAll('{{business_name}}', business.name)
    .replaceAll('{{business_details}}', JSON.stringify(business, null, 2))
    .replaceAll('{{price_list}}', prices)
    .replaceAll('{{enquiry}}', JSON.stringify(enquiry, null, 2));
}

// Optional: ask an LLM to polish the reply. Prices always come from the price list,
// never from the model, so the quote figures stay under the owner's control.
async function polishReplyWithLlm(prompt, draftReply, apiKey) {
  const model = process.env.LLM_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: `${prompt}\n\nHere is a first draft produced by simple rules. Improve the wording only. Keep every price and figure exactly as it is.\n\n${draftReply}` }] }],
    }),
  });
  if (!response.ok) throw new Error(`LLM API returned HTTP ${response.status}`);
  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text).join('') ?? '';
  if (!text.trim()) throw new Error('LLM API returned an empty reply');
  return text.trim() + '\n';
}

// ---------- Main ----------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const enquiry = readJson(opts.enquiry);
  const business = readJson(opts.business);
  const priceList = loadPriceList(opts.prices);
  if (!enquiry.message) fail('The enquiry file needs a "message" field.');
  enquiry.id ||= 'ENQ-0000';
  enquiry.customer ||= { name: 'Customer' };

  const items = matchItems(enquiry.message, priceList);
  const quote = buildQuote(items, business);
  const offlineDraft = draftReplyOffline(enquiry, quote, business);

  const apiKey = process.env.GEMINI_API_KEY;
  let mode = 'offline demo (dry run)';
  let reply = offlineDraft;
  if (!opts.dryRun && apiKey) {
    const template = readFileSync(opts.prompt, 'utf8');
    const prompt = fillPrompt(template, { enquiry, priceList, business });
    try {
      reply = await polishReplyWithLlm(prompt, offlineDraft, apiKey);
      mode = `LLM-assisted (${process.env.LLM_MODEL || 'gemini-2.5-flash'})`;
    } catch (err) {
      console.error(`LLM call failed (${err.message}). Falling back to the offline draft.`);
    }
  }

  mkdirSync(opts.out, { recursive: true });
  const replyPath = join(opts.out, `${enquiry.id}-draft-reply.txt`);
  const quotePath = join(opts.out, `${enquiry.id}-draft-quote.txt`);
  const jsonPath = join(opts.out, `${enquiry.id}-draft-quote.json`);
  writeFileSync(replyPath, reply);
  writeFileSync(quotePath, formatQuoteText(quote, enquiry, business));
  writeFileSync(jsonPath, JSON.stringify({ enquiryId: enquiry.id, customer: enquiry.customer, mode, ...quote }, null, 2) + '\n');

  console.log(`Mode: ${mode}`);
  console.log(`Matched ${items.length} price list item(s).`);
  console.log('');
  console.log(reply);
  console.log(formatQuoteText(quote, enquiry, business));
  console.log('Drafts written for review:');
  for (const p of [replyPath, quotePath, jsonPath]) console.log(`  ${p}`);
  console.log('Nothing has been sent. The owner reviews, edits and sends the reply.');
}

main().catch(err => fail(err.message));

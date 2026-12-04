import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { calendarDate, demandRoute, inputText, parameter, refuse } from './demand-sources.mjs';

const signatureDomain = 'ReferenceForge operational record v1\n';
const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,31}$/;
const currencies = new Set(['USD', 'EUR', 'GBP', 'CAD', 'JPY', 'INR']);
const minute = 60, hour = 60 * minute, day = 24 * hour;

function invalid(detail) {
  refuse('INVALID_SIGNED_RECORD', detail);
}

function requireRecord(condition, label) {
  if (!condition) invalid(label);
}

function asDecimal(value, max) {
  requireRecord(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(value) && Number(value) <= max, 'Invalid signed numeric value.');
  return Number(value);
}

function asInteger(value, max, min = 0) {
  requireRecord(/^(?:0|[1-9]\d{0,9})$/.test(String(value)) && Number(value) >= min && Number(value) <= max, 'Invalid signed integer.');
  return Number(value);
}

function asAmount(value, currency) {
  requireRecord(currencies.has(currency) && /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value) &&
    (currency !== 'JPY' || !value.includes('.')), 'Invalid signed currency amount.');
  return Number(value);
}

function trustedIdentity(identity, label) {
  const [id, key, ...extra] = inputText(identity, label).split('~');
  requireRecord(extra.length === 0 && idPattern.test(id) && keyPattern.test(key ?? ''), `Supply ${label} as ID~TRUSTED_ED25519_KEY.`);
  return { id, key };
}

function iso(seconds) {
  return new Date(seconds * 1000).toISOString();
}

async function verifyRecord(encoded, kind, fieldCount, now, maxAge, expectedKey) {
  const [keyText, payload, signatureText, ...extra] = inputText(encoded, 'signed record').split('~');
  requireRecord(extra.length === 0 && keyPattern.test(keyText ?? '') && /^[A-Za-z0-9_-]{86}$/.test(signatureText ?? ''),
    'Use TRUSTED_ED25519_KEY~TYPE|FIELDS|ISSUED|EXPIRES~SIGNATURE.');
  if (expectedKey && keyText !== expectedKey) refuse('SIGNED_ISSUER_MISMATCH', 'The record differs from the chosen issuer key.');
  const [recordKind, ...parts] = (payload ?? '').split('|');
  requireRecord(recordKind === kind && parts.length === fieldCount + 2 && parts.every(part => /^[A-Za-z0-9_.:-]{1,32}$/.test(part)),
    'The signed record type, fields or encoding do not match this operation.');
  const expires = asInteger(parts.pop(), 4_000_000_000), issued = asInteger(parts.pop(), 4_000_000_000);
  const current = Math.floor(now() / 1000);
  requireRecord(issued <= current && expires > issued && expires - issued <= maxAge, 'The signed issue time or lifetime is invalid.');
  if (expires <= current) refuse('SIGNED_RECORD_EXPIRED', 'The issuer record has expired.');
  const keyBytes = Buffer.from(keyText, 'base64url'), signature = Buffer.from(signatureText, 'base64url');
  requireRecord(keyBytes.toString('base64url') === keyText && signature.toString('base64url') === signatureText, 'The key or signature encoding is invalid.');
  const message = new TextEncoder().encode(signatureDomain + payload);
  let verified = false;
  try {
    const key = await crypto.subtle.importKey('raw', keyBytes, 'Ed25519', false, ['verify']);
    verified = await crypto.subtle.verify('Ed25519', key, signature, message);
  } catch {
    refuse('INVALID_SIGNED_RECORD', 'The public key or signature could not be verified.');
  }
  if (!verified) refuse('SIGNED_RECORD_SIGNATURE_MISMATCH', 'The supplied record does not match the selected signing key.');
  return { fields: parts, issued, expires, evidence: {
    method: 'ed25519_record_signature', issuer_key_sha256: createHash('sha256').update(keyBytes).digest('hex'),
    record_sha256: createHash('sha256').update(message).digest('hex'), issued_at: iso(issued), expires_at: iso(expires)
  } };
}

function fromRecord(ctx, record, fields, scope, details = {}) {
  return ctx.answer(fields, { scope, trust: 'Authenticates the record against the caller-selected key. The caller establishes the issuer’s authority.' },
    [], { ...record.evidence, ...details });
}

async function purchase({ order_id, merchant }, ctx) {
  const issuer = trustedIdentity(merchant, 'merchant');
  const r = await verifyRecord(order_id, 'sale', 5, ctx.now, 7 * day, issuer.key);
  const [id, merchantId, status, currency, total] = r.fields;
  requireRecord(issuer.id === merchantId && idPattern.test(id) && ['paid', 'refunded', 'cancelled'].includes(status), 'Merchant identity or sale status differs.');
  return fromRecord(ctx, r, { order_id: id, verified: status === 'paid', status, amount: asAmount(total, currency), currency },
    'An exact merchant-signed order state and amount.');
}

async function purchaseOrder({ po_number, vendor }, ctx) {
  const issuer = trustedIdentity(vendor, 'vendor');
  const r = await verifyRecord(po_number, 'po', 5, ctx.now, 7 * day, issuer.key);
  const [id, vendorId, status, currency, total] = r.fields;
  requireRecord(issuer.id === vendorId && idPattern.test(id) && ['accepted', 'pending', 'rejected', 'cancelled'].includes(status),
    'Vendor identity or purchase-order state differs.');
  return fromRecord(ctx, r, { po_number: id, verified: status === 'accepted', vendor: vendorId, status,
    amount: asAmount(total, currency) }, 'An exact vendor-signed purchase order acceptance or refusal.', { currency });
}

async function inventory({ sku, warehouse }, ctx) {
  const product = trustedIdentity(sku, 'SKU');
  const r = await verifyRecord(warehouse, 'stock', 3, ctx.now, hour, product.key);
  const [facility, recordedSku, count] = r.fields;
  requireRecord(idPattern.test(facility) && recordedSku === product.id, 'The warehouse record belongs to a different SKU.');
  return fromRecord(ctx, r, { warehouse: facility, sku: recordedSku, quantity: asInteger(count, 100_000_000), as_of: iso(r.issued) },
    'Warehouse-signed available unit count for an exact SKU.');
}

async function telemetry({ facility }, ctx) {
  const r = await verifyRecord(facility, 'dc', 4, ctx.now, 15 * minute);
  const [id, watts, temp, pue] = r.fields;
  requireRecord(idPattern.test(id) && /^-?(?:0|[1-9]\d?)(?:\.\d{1,2})?$/.test(temp) && +temp >= -40 && +temp <= 75,
    'Invalid facility or temperature.');
  const power = asDecimal(watts, 1_000_000_000), efficiency = asDecimal(pue, 5);
  requireRecord(efficiency >= 1, 'PUE must be at least one.');
  return fromRecord(ctx, r, { facility: id, power_kw: power / 1000, temperature_c: +temp, pue: efficiency, observed_at: iso(r.issued) },
    'A facility-signed telemetry sample. Power is converted from watts to kilowatts.');
}

async function travelLock({ booking }, ctx) {
  const r = await verifyRecord(booking, 'hold', 5, ctx.now, day);
  const [from, to, status, currency, price] = r.fields;
  requireRecord(/^[A-Z]{3}$/.test(from) && /^[A-Z]{3}$/.test(to) && from !== to && ['held', 'released'].includes(status),
    'Invalid route or booking hold status.');
  return fromRecord(ctx, r, { route: `${from}-${to}`, locked: status === 'held', currency,
    price: asAmount(price, currency), expires_at: iso(r.expires) }, 'A supplier-signed hold and its expiry.');
}

async function hotelInventory({ hotel, check_in, nights }, ctx) {
  const r = await verifyRecord(hotel, 'room', 6, ctx.now, 15 * minute);
  const [name, date, length, flag, currency, price] = r.fields;
  const count = asInteger(nights, 30, 1);
  requireRecord(idPattern.test(name) && calendarDate(date) && date === check_in && Date.parse(date) >= Math.floor(ctx.now() / 86_400_000) * 86_400_000 &&
    count === asInteger(length, 30, 1) && ['available', 'soldout'].includes(flag), 'The record must cover the requested future date and complete stay.');
  const amount = asAmount(price, currency);
  requireRecord(flag === 'available' || amount === 0, 'A sold-out record must use zero for its unpublished price.');
  return fromRecord(ctx, r, { hotel: name, check_in: date, available: flag === 'available' },
    'A supplier-signed availability statement for this property, check-in date and stay length.',
    flag === 'available' ? { nights: count, price_per_night: amount, currency } : { nights: count });
}

async function flightInventory({ flight, date }, ctx) {
  const r = await verifyRecord(flight, 'seat', 5, ctx.now, 15 * minute);
  const [id, heldDate, flag, currency, price] = r.fields;
  requireRecord(/^[A-Z0-9]{2,3}\d{1,5}$/.test(id) && calendarDate(heldDate) && heldDate === date &&
    Date.parse(date) >= Math.floor(ctx.now() / 86_400_000) * 86_400_000 && ['available', 'soldout'].includes(flag),
    'The record must cover the requested flight and date.');
  const amount = asAmount(price, currency);
  requireRecord(flag === 'available' || amount === 0, 'A sold-out record must use zero for its unpublished price.');
  return fromRecord(ctx, r, { flight: id, date, available: flag === 'available' }, 'A supplier-signed seat availability statement for one flight and day.',
    flag === 'available' ? { price: amount, currency } : {});
}

const shipmentRisk = { departed: 'low', exception: 'high', missed: 'severe' };
async function shipment({ shipment }, ctx) {
  const r = await verifyRecord(shipment, 'ship', 3, ctx.now, 2 * hour);
  const [id, status, minutesLate] = r.fields;
  const delay = asInteger(minutesLate, 10080);
  requireRecord(idPattern.test(id) && Object.hasOwn(shipmentRisk, status) && (status !== 'departed' || delay === 0) &&
    (status !== 'missed' || delay > 0), 'Carrier milestone state and lateness disagree.');
  return fromRecord(ctx, r, { risk_level: shipmentRisk[status], factors: [`carrier milestone: ${status}`, `reported lateness: ${delay} minutes`],
    summary: `Carrier reports ${status} for shipment ${id}.` }, 'An explicit risk band derived from the signed carrier milestone.');
}

const authenticity = { genuine: 'Authentic', counterfeit: 'Counterfeit' };
async function product({ product }, ctx) {
  const r = await verifyRecord(product, 'goods', 3, ctx.now, 7 * day);
  const [item, serial, status] = r.fields;
  requireRecord(idPattern.test(item) && idPattern.test(serial) && Object.hasOwn(authenticity, status), 'Invalid product identifier, serial or status.');
  return fromRecord(ctx, r, { product: `${item}/${serial}`, verdict: authenticity[status], authentic: status === 'genuine',
    evidence: [`Issuer-signed status for serial ${serial}.`] }, 'A manufacturer-selected key attesting to an exact product and serial. Physical possession is outside the record.');
}

async function liveness({ session }, ctx) {
  const r = await verifyRecord(session, 'live', 5, ctx.now, 15 * minute);
  const [id, state, score, match, verdict] = r.fields;
  requireRecord(idPattern.test(id) && ['yes', 'no'].includes(state) && ['yes', 'no'].includes(match) &&
    ['pass', 'fail', 'review'].includes(verdict) && (verdict !== 'pass' || (state === 'yes' && match === 'yes')),
    'The attested session fields or verdict are inconsistent.');
  return fromRecord(ctx, r, { live: state === 'yes', liveness_score: asDecimal(score, 1), face_match: match === 'yes', verdict },
    'Read a signed liveness result for an opaque session identifier.', { session_id: id });
}

async function shelfPrice({ product, store }, ctx) {
  const identity = trustedIdentity(product, 'product');
  const r = await verifyRecord(store, 'shelf', 4, ctx.now, hour, identity.key);
  const [outlet, barcode, currency, value] = r.fields;
  const price = asAmount(value, currency);
  requireRecord(idPattern.test(outlet) && barcode === identity.id && price >= 0.01 && price <= 100000,
    'The snapshot must include the requested product and a valid shelf price.');
  return fromRecord(ctx, r, { store: outlet, product: barcode, currency, price, date: iso(r.issued).slice(0, 10) },
    'An exact retail shelf-tag price from a recent store-signed snapshot.');
}

const transactionStatus = new Set(['settled', 'reversed', 'pending']);
async function transactionRisk({ transaction }, ctx) {
  const r = await verifyRecord(transaction, 'payment', 5, ctx.now, day);
  const [id, currency, expectedText, settledText, status] = r.fields;
  const expected = asAmount(expectedText, currency), actual = asAmount(settledText, currency);
  requireRecord(idPattern.test(id) && expected > 0 && transactionStatus.has(status) && (status !== 'pending' || actual === 0),
    'Payment amounts and payment state must agree with the record schema.');
  const [risk_level, score] = status === 'reversed' ? ['CRITICAL', 1] : status === 'pending' ? ['MEDIUM', 0.5] :
    actual !== expected ? ['HIGH', 0.8] : ['LOW', 0];
  return fromRecord(ctx, r, { risk_level, risk_score: score, summary: `Settlement check for ${id} returned ${risk_level} operational risk.`,
    signals: [`settlement status: ${status}`, `settled amount equals expected: ${actual === expected}`] },
    'Operational reconciliation risk from an issuer-signed transaction record.');
}

async function venueTradeReview({ subject }, ctx) {
  const r = await verifyRecord(subject, 'trades', 4, ctx.now, day);
  const [market, volumeText, sameOwnerText, unknownOwnerText] = r.fields;
  const volume = asInteger(volumeText, 1e9, 1), confirmedSameOwner = asInteger(sameOwnerText, volume), unknown = asInteger(unknownOwnerText, volume);
  requireRecord(idPattern.test(market) && confirmedSameOwner + unknown <= volume, 'Owner classifications exceed signed total volume.');
  const fraction = confirmedSameOwner / volume;
  const verdict = confirmedSameOwner ? 'likely_wash_trading' : unknown ? 'inconclusive' : 'organic';
  return fromRecord(ctx, r, { subject: market, verdict, wash_volume_pct: Math.round(fraction * 100_000_000) / 1_000_000,
    signals: [`same-owner volume: ${confirmedSameOwner}`, `unknown-owner volume: ${unknown}`],
    summary: `${market}: measurement covers the venue’s signed observation window.` },
    'Direct self-matched volume from a venue-signed beneficial-owner report. The reported percentage is a lower bound when identities are unknown.',
    { total_volume_units: volume, direct_self_match_volume_units: confirmedSameOwner, unknown_owner_volume_units: unknown });
}

async function modelTextOrigin({ text }, ctx) {
  const separator = ' ;; ';
  const boundary = typeof text === 'string' ? text.lastIndexOf(separator) : -1;
  requireRecord(boundary > 0, 'Use TEXT ;; SIGNED_ORIGIN_RECORD.');
  const document = text.slice(0, boundary), encoded = text.slice(boundary + separator.length);
  const r = await verifyRecord(encoded, 'model', 2, ctx.now, 7 * day);
  const [digestHigh, digestLow] = r.fields;
  const actual = createHash('sha256').update(document, 'utf8').digest('hex');
  requireRecord(digestHigh + digestLow === actual, 'The text differs from the model publisher’s signed digest.');
  return fromRecord(ctx, r, { verdict: 'AI-generated', ai_likelihood: 1, cues: ['Exact text digest matches a signed model-output attestation.'] },
    'Verify a model publisher’s signed declaration about exact text bytes.');
}

const disputeResults = {
  confirmed: { verdict: 'FRAUD', score: 1, state: 'Issuer recorded a confirmed fraud determination.' },
  open: { verdict: 'SUSPICIOUS', score: 0.75, state: 'Issuer recorded a still-open fraud dispute.' },
  dismissed: { verdict: 'INCONCLUSIVE', score: 0, state: 'Issuer dismissed this dispute.' }
};

async function fraudDispute({ subject }, ctx) {
  const r = await verifyRecord(subject, 'dispute', 2, ctx.now, day);
  const [transaction, decision] = r.fields;
  requireRecord(idPattern.test(transaction) && Object.hasOwn(disputeResults, decision), 'Invalid issuer dispute state or reference.');
  const { verdict, score, state } = disputeResults[decision];
  return fromRecord(ctx, r, { subject: transaction, verdict, risk_score: score, signals: [state], summary: state },
    'Evidence of a payment issuer’s signed fraud dispute state, scoped to the recorded transaction and dispute.');
}

async function fraudControlRisk({ subject }, ctx) {
  const r = await verifyRecord(subject, 'controls', 4, ctx.now, hour);
  const [checkout, billing, cardCheck, velocity] = r.fields;
  requireRecord(idPattern.test(checkout) && [billing, cardCheck].every(result => ['match', 'mismatch'].includes(result)),
    'The control results must be explicit matches or mismatches.');
  const attempts = asInteger(velocity, 1000);
  const flags = [billing === 'mismatch' && 'Billing address check mismatch', cardCheck === 'mismatch' && 'Card security check mismatch',
    attempts >= 5 && 'At least five checkout attempts in ten minutes'].filter(Boolean);
  const levels = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
  const risk_level = levels[flags.length];
  return fromRecord(ctx, r, { risk_level, risk_score: Math.round(flags.length / (levels.length - 1) * 1e6) / 1e6, signals: flags,
    summary: `${flags.length} checkout risk signals for ${checkout}.` },
    'Fixed review rubric for three source-signed checkout controls. The score is a signal index.');
}

async function indicatorVerdict({ indicator }, ctx) {
  const r = await verifyRecord(indicator, 'ioc', 3, ctx.now, hour);
  const [kind, indicatorValue, status] = r.fields;
  const ipv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(indicatorValue) && indicatorValue.split('.').every(octet => String(Number(octet)) === octet && Number(octet) <= 255);
  const domain = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(indicatorValue) && /\.[a-z]{2,}$/i.test(indicatorValue);
  requireRecord(((kind === 'ipv4' && ipv4) || (kind === 'domain' && domain)) && ['malicious', 'clean'].includes(status),
    'The signed report must classify a supported IPv4 address or DNS name.');
  return fromRecord(ctx, r, { malicious: status === 'malicious' }, 'An explicit scanner-signed threat classification for an exact indicator.',
    { indicator: indicatorValue, indicator_type: kind });
}

async function binaryVerdict({ indicator }, ctx) {
  const r = await verifyRecord(indicator, 'file', 4, ctx.now, day);
  const [high, low, detected, scanned] = r.fields;
  requireRecord(/^[a-f0-9]{32}$/.test(high) && /^[a-f0-9]{32}$/.test(low), 'Provide the exact SHA-256 digest as two lowercase halves.');
  const engines = asInteger(scanned, 100, 1), hits = asInteger(detected, engines);
  if (hits === 1) refuse('MALWARE_RESULT_INCONCLUSIVE', 'A single detection requires analyst review before a binary classification.');
  return fromRecord(ctx, r, { malicious: hits >= 2 }, 'A scanner-signed verdict for an exact file hash. Zero detections are scoped to the tested engines.',
    { sha256: high + low, detections: hits, engines });
}

async function urlScan(value, ctx) {
  let parsed;
  try { parsed = new URL(inputText(value, 'URL with signed scan result')); }
  catch { invalid('Supply an HTTPS URL with a #rf=SIGNED_REPORT fragment.'); }
  requireRecord(parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.hash.startsWith('#rf='),
    'Supply an HTTPS URL with a #rf=SIGNED_REPORT fragment.');
  const receipt = parsed.hash.slice(4);
  parsed.hash = '';
  const target = parsed.href;
  const r = await verifyRecord(receipt, 'url', 4, ctx.now, hour);
  const [high, low, detected, scanned] = r.fields;
  const targetHash = createHash('sha256').update(target).digest('base64url');
  requireRecord(high + low === targetHash, 'The scanner’s signed result is for a different URL.');
  const engines = asInteger(scanned, 100), hits = asInteger(detected, engines);
  return { r, target, hits, engines };
}

async function urlSafety({ url }, ctx) {
  const { r, target, hits, engines } = await urlScan(url, ctx);
  const verdict = engines === 0 ? 'Unknown' : hits === 0 ? 'Safe' : hits === 1 ? 'Suspicious' : 'Malicious';
  return fromRecord(ctx, r, { url: target, verdict, detections: hits, summary: `${hits} detections across ${engines} reported scans.` },
    'URL risk classification from signed scanner counts. The risk decision covers the stated scans.', { engines });
}

async function urlGate({ url }, ctx) {
  const { r, hits, engines } = await urlScan(url, ctx);
  if (engines === 0 || hits === 1) refuse('URL_SCAN_INCONCLUSIVE', 'This scan does not provide a definitive allow or block decision.');
  return fromRecord(ctx, r, { safe: hits === 0 }, 'A binary decision requiring a definitive scanner-signed result.', { engines, detections: hits });
}

function signed(name, kind, fields) {
  return parameter(name, `Issuer record: TRUSTED_ED25519_KEY~${kind}|${fields}|ISSUED|EXPIRES~SIGNATURE.`);
}

const signedUrl = {
  ...parameter('url', 'HTTPS URL with #rf=SIGNED_RECORD. The payload is url|DIGEST_FIRST_22|DIGEST_LAST_21|DETECTIONS|ENGINES|ISSUED|EXPIRES with a SHA-256 base64url URL digest.'),
  maxLength: 2304
};

export const signedRecordEndpoints = [
  demandRoute('COMMERCE_PURCHASE_VERIFY_GENERAL', 'verify-signed-purchase', [4, 4], 'Verify a current merchant-signed purchase record.',
    [signed('order_id', 'sale', 'ORDER|MERCHANT|STATUS|CURRENCY|TOTAL'), parameter('merchant', 'MERCHANT~TRUSTED_ED25519_KEY.')],
    { order_id: null, verified: null, status: null, amount: 'currency units', currency: null }, purchase),
  demandRoute('PURCHASE_ORDER_VERIFY_GENERAL', 'verify-signed-purchase-order', [4, 4], 'Verify a vendor-signed purchase order acknowledgement.',
    [signed('po_number', 'po', 'PO|VENDOR|STATUS|CURRENCY|TOTAL'), parameter('vendor', 'VENDOR~TRUSTED_ED25519_KEY.')],
    { po_number: null, verified: null, status: null, amount: 'currency units', vendor: null }, purchaseOrder),
  demandRoute('WAREHOUSE_INVENTORY_GENERAL', 'verify-signed-inventory', [3, 3], 'Verify a recent warehouse stock count for an exact SKU.',
    [parameter('sku', 'SKU~TRUSTED_ED25519_KEY.'), signed('warehouse', 'stock', 'WAREHOUSE|SKU|UNITS')],
    { warehouse: null, sku: null, quantity: 'units', as_of: null }, inventory),
  demandRoute('DATACENTER_TELEMETRY_VERIFY_GENERAL', 'verify-signed-power-telemetry', [3, 3], 'Verify power, temperature and PUE from signed facility telemetry.',
    [signed('facility', 'dc', 'FACILITY|WATTS|CELSIUS|PUE')],
    { facility: null, power_kw: 'kW', temperature_c: 'degrees Celsius', pue: 'ratio', observed_at: null }, telemetry),
  demandRoute('TRAVEL_TRANSIT_LOCK_GENERAL', 'verify-signed-booking-hold', [4, 4], 'Verify a current supplier-signed booking hold.',
    [signed('booking', 'hold', 'FROM|TO|STATUS|CURRENCY|PRICE')],
    { route: null, locked: null, price: 'currency units', currency: null, expires_at: null }, travelLock),
  demandRoute('HOTEL_AVAILABILITY_GENERAL', 'verify-signed-room-availability', [4, 4], 'Verify a recent hotel-signed inventory quote for the complete stay.',
    [signed('hotel', 'room', 'PROPERTY|DATE|NIGHTS|STATUS|CURRENCY|PRICE'), parameter('check_in', 'Requested check-in date, YYYY-MM-DD.'),
      parameter('nights', 'Number of nights, from 1 to 30.', 'integer')],
    { hotel: null, check_in: null, available: null }, hotelInventory, ['price_per_night', 'currency']),
  demandRoute('FLIGHT_AVAILABILITY_GENERAL', 'verify-signed-seat-availability', [4, 4], 'Verify a recent airline-signed availability quote.',
    [signed('flight', 'seat', 'FLIGHT|DATE|STATUS|CURRENCY|PRICE'), parameter('date', 'Requested departure date, YYYY-MM-DD.')],
    { flight: null, date: null, available: null }, flightInventory, ['price', 'currency']),
  demandRoute('SHIPMENT_DELAY_RISK_GENERAL', 'verify-signed-shipment-milestone', [3, 3], 'Grade delay risk from a recent, signed carrier milestone.',
    [signed('shipment', 'ship', 'SHIPMENT|STATUS|MINUTES_LATE')],
    { risk_level: null, factors: null, summary: null }, shipment, ['delay_probability']),
  demandRoute('PRODUCT_AUTHENTICITY_GENERAL', 'verify-signed-product-serial', [4, 4], 'Verify a signed manufacturer status for an exact product and serial.',
    [signed('product', 'goods', 'PRODUCT|SERIAL|STATUS')],
    { product: null, verdict: null, authentic: null, evidence: null }, product),
  demandRoute('KYC_BIOMETRIC_LIVENESS_GENERAL', 'verify-signed-liveness-result', [5, 5], 'Read a recent signed liveness result for an opaque session ID.',
    [signed('session', 'live', 'SESSION|LIVE|SCORE|FACE_MATCH|VERDICT')],
    { live: null, liveness_score: 'fraction (0-1)', face_match: null, verdict: null }, liveness),
  demandRoute('LIVE_SHELF_PRICE_GENERAL', 'verify-signed-shelf-price', [3, 3], 'Read a recent store-signed shelf-tag price for the exact product.',
    [parameter('product', 'PRODUCT~TRUSTED_ED25519_KEY.'), signed('store', 'shelf', 'STORE|PRODUCT|CURRENCY|PRICE')],
    { store: null, product: null, currency: null, price: 'major currency units', date: null }, shelfPrice),
  demandRoute('TRANSACTION_RISK_GENERAL', 'assess-signed-settlement-risk', [3, 3], 'Assess reconciliation risk from a current signed settlement record.',
    [signed('transaction', 'payment', 'TX|CURRENCY|EXPECTED|ACTUAL|STATUS')],
    { risk_level: null, risk_score: 'fraction (0-1)', signals: null, summary: null }, transactionRisk),
  demandRoute('WASH_TRADING_DETECTION_GENERAL', 'verify-venue-self-trade-volume', [3, 3], 'Measure direct self-trade volume from a signed venue report.',
    [signed('subject', 'trades', 'MARKET|TOTAL_VOLUME|SELF_MATCH_VOLUME|UNKNOWN_OWNER_VOLUME')],
    { subject: null, verdict: null, wash_volume_pct: 'percent', signals: null, summary: null }, venueTradeReview),
  demandRoute('AI_TEXT_DETECTION_GENERAL', 'verify-model-output-origin', [3, 3], 'Verify exact text against a signed model output attestation.',
    [{ ...parameter('text', 'TEXT ;; TRUSTED_ED25519_KEY~model|SHA256_FIRST_32|SHA256_LAST_32|ISSUED|EXPIRES~SIGNATURE.'), maxLength: 2048 }],
    { verdict: null, ai_likelihood: 'fraction (0-1)', cues: null }, modelTextOrigin),
  demandRoute('FRAUD_DETECTION_GENERAL', 'verify-signed-fraud-dispute', [3, 3], 'Check a payment issuer’s current signed fraud dispute state.',
    [signed('subject', 'dispute', 'TRANSACTION|DECISION')],
    { subject: null, verdict: null, risk_score: 'fraction (0-1)', signals: null, summary: null }, fraudDispute),
  demandRoute('FRAUD_RISK_GENERAL', 'grade-signed-checkout-controls', [3, 3], 'Grade the signed risk signals from three checkout controls.',
    [signed('subject', 'controls', 'CHECKOUT|BILLING|CARD_CHECK|ATTEMPTS_IN_10_MIN')],
    { risk_level: null, risk_score: 'fraction (0-1)', signals: null, summary: null }, fraudControlRisk),
  demandRoute('THREAT_INTELLIGENCE_INDICATOR', 'verify-signed-indicator-classification', [3, 1], 'Verify a signed DNS name or IP reputation decision.',
    [signed('indicator', 'ioc', 'TYPE|INDICATOR|STATUS')], { malicious: null }, indicatorVerdict),
  demandRoute('MALWARE_DETECTION_HASH', 'verify-signed-file-hash-scan', [3, 1], 'Verify a signed multi-engine scan result for an exact file hash.',
    [signed('indicator', 'file', 'SHA256_FIRST_32|SHA256_LAST_32|DETECTIONS|ENGINES')], { malicious: null }, binaryVerdict),
  demandRoute('URL_SAFE_GENERAL', 'explain-signed-url-scan', [4, 4], 'Classify a URL from signed counts, including inconclusive results.',
    [signedUrl],
    { url: null, verdict: null, detections: 'detections', summary: null }, urlSafety),
  demandRoute('URL_SCAN_VERDICT', 'gate-on-definitive-signed-url-scan', [4, 1], 'Return a binary allow or block decision from definitive signed URL evidence.',
    [signedUrl],
    { safe: null }, urlGate)
];

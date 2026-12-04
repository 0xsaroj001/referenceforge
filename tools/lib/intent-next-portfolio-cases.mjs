import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';

const signingKeys = generateKeyPairSync('ed25519');
const publicKey = signingKeys.publicKey.export({ format: 'jwk' }).x;
const now = Math.floor(Date.now() / 1000);
// Only synthetic supplier records are signed with this disposable local key.
const auth = (kind, fields, issued = now - 60, expires = now + 840) => {
  const payload = [kind, ...fields, issued, expires].join('|');
  const signature = sign(null, Buffer.from('ReferenceForge operational record v1\n' + payload), signingKeys.privateKey).toString('base64url');
  return `${publicKey}~${payload}~${signature}`;
};
const tomorrow = new Date((now + 86_400) * 1000).toISOString().slice(0, 10);
const archive = 'https://commons.wikimedia.org/wiki/File:Example.png';
const ledgerSale = auth('sale', ['ORD-71', 'MERCHANT-4', 'paid', 'USD', '129.25']);
const taskText = 'Sample output.';
const textHash = createHash('sha256').update(taskText).digest('hex');
const url = 'https://example.com/';
const urlHash = createHash('sha256').update(url).digest('base64url');
const urlReceipt = (count, engines) => `${url}#rf=${auth('url', [urlHash.slice(0, 22), urlHash.slice(22), count, engines])}`;
const longText = 'The café confirmed the order. ;; The receipt follows.\r\n'.repeat(12).trim();
const longDigest = createHash('sha256').update(longText).digest('hex');
const signedText = `${longText} ;; ${auth('model', [longDigest.slice(0, 32), longDigest.slice(32)])}`;
const longUrl = `https://example.com/receipts/${'item-details/'.repeat(32)}summary`;
const longUrlHash = createHash('sha256').update(longUrl).digest('base64url');
const signedLongUrl = `${longUrl}#rf=${auth('url', [longUrlHash.slice(0, 22), longUrlHash.slice(22), 0, 12])}`;

export const nextPortfolioCases = [
  ['ecb-usd-sek-reference', { currency: 'SEK' }, 200, body => {
    const { sek_per_eur, usd_per_eur } = body.evidence;
    assert(Math.abs(body.rate - Number(sek_per_eur) / Number(usd_per_eur)) < 1e-8);
    assert.equal(body.evidence.sources[0].source_url, 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml');
  }],
  ['ecb-usd-sek-reference', { currency: 'EUR' }, 422, 'UNSUPPORTED_CURRENCY'],
  ['nws-storm-alert', { location: '38.8977,-77.0365' }, 200, body => {
    assert.equal(body.risk_score, Math.max(0, ...body.evidence.alerts.map(row => row.rank)) / 4);
    assert.equal(body.window, 'Next 24 hours');
  }],
  ['nws-storm-alert', { location: '38.8977,-77.0365', window_hours: 25 }, 422, 'UNSUPPORTED_ALERT_WINDOW'],
  ['sentinel-latest-scene', { location: '37.7749,-122.4194', question: 'Latest Sentinel-2 cloud cover' }, 200, body => {
    assert(body.evidence.scene_cloud_cover_pct >= 0 && body.evidence.scene_cloud_cover_pct <= 100);
    assert.equal(body.capture_date, body.evidence.captured_at.slice(0, 10));
    assert.match(body.evidence.scene_id, /^S2[A-C]_/);
  }],
  ['sentinel-latest-scene', { location: '37.7749,-122.4194', question: 'What businesses are visible?' }, 422, 'UNSUPPORTED_IMAGERY_QUESTION'],
  ['usps-priority-envelope-rate', { origin: 'NY (USPS Priority Mail Flat Rate Envelope)', destination: 'IL', weight_kg: 1 }, 200, body => {
    assert.equal(body.carrier, 'USPS Priority Mail Flat Rate Envelope');
    assert.equal(body.rate, 13.9);
    assert.equal(body.currency, 'USD');
  }],
  ['usps-priority-envelope-rate', { origin: 'NY (USPS Priority Mail Flat Rate Envelope)', destination: 'IL', weight_kg: 80 }, 422, 'UNSUPPORTED_POSTAL_WEIGHT'],
  ['verify-signed-purchase', { order_id: ledgerSale, merchant: `MERCHANT-4~${publicKey}` }, 200, body => {
    assert.deepEqual([body.order_id, body.verified, body.amount], ['ORD-71', true, 129.25]);
    assert.equal(body.evidence.method, 'ed25519_record_signature');
  }],
  ['verify-signed-purchase', { order_id: ledgerSale.replace('129.25', '129.26'), merchant: `MERCHANT-4~${publicKey}` }, 422, 'SIGNED_RECORD_SIGNATURE_MISMATCH'],
  ['verify-signed-purchase', { order_id: ledgerSale, merchant: `MERCHANT-5~${publicKey}` }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-signed-purchase-order', { po_number: auth('po', ['PO-311', 'V-12', 'accepted', 'INR', '14379.25']), vendor: `V-12~${publicKey}` },
    200, body => assert.deepEqual([body.verified, body.vendor, body.amount], [true, 'V-12', 14379.25])],
  ['verify-signed-purchase-order', { po_number: auth('po', ['PO-311', 'V-12', 'rejected', 'INR', '14379.25']), vendor: `V-12~${publicKey}` },
    200, body => assert.deepEqual([body.verified, body.status], [false, 'rejected'])],
  ['verify-signed-inventory', { sku: `SKU-53~${publicKey}`, warehouse: auth('stock', ['W-FAIR', 'SKU-53', '0']) },
    200, body => assert.deepEqual([body.sku, body.warehouse, body.quantity], ['SKU-53', 'W-FAIR', 0])],
  ['verify-signed-inventory', { sku: `SKU-53~${publicKey}`, warehouse: auth('stock', ['W-FAIR', 'SKU-52', '9']) }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-signed-power-telemetry', { facility: auth('dc', ['DC-MUM', '131524', '24.8', '1.24']) }, 200, body => {
    assert.deepEqual([body.facility, body.power_kw, body.temperature_c, body.pue], ['DC-MUM', 131.524, 24.8, 1.24]);
  }],
  ['verify-signed-power-telemetry', { facility: auth('dc', ['DC-MUM', '131524', '24.8', '1.24'], now - 600, now - 30) }, 422, 'SIGNED_RECORD_EXPIRED'],
  ['verify-signed-booking-hold', { booking: auth('hold', ['BOM', 'DEL', 'held', 'INR', '5512.00']) },
    200, body => assert.deepEqual([body.route, body.locked, body.currency, body.price], ['BOM-DEL', true, 'INR', 5512])],
  ['verify-signed-booking-hold', { booking: auth('hold', ['BOM', 'DEL', 'released', 'INR', '5512']) }, 200, body => assert.equal(body.locked, false)],
  ['verify-signed-room-availability', { hotel: auth('room', ['PROP-14', tomorrow, '2', 'available', 'USD', '120.00']), check_in: tomorrow, nights: 2 },
    200, body => assert.deepEqual([body.available, body.evidence.nights, body.evidence.price_per_night], [true, 2, 120])],
  ['verify-signed-room-availability', { hotel: auth('room', ['PROP-14', tomorrow, '2', 'available', 'USD', '120.00']), check_in: tomorrow, nights: 1 },
    422, 'INVALID_SIGNED_RECORD'],
  ['verify-signed-seat-availability', { flight: auth('seat', ['RF182', tomorrow, 'soldout', 'USD', '0']), date: tomorrow },
    200, body => assert.deepEqual([body.flight, body.date, body.available], ['RF182', tomorrow, false])],
  ['verify-signed-seat-availability', { flight: auth('seat', ['RF182', tomorrow, 'soldout', 'USD', '20']), date: tomorrow }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-signed-shipment-milestone', { shipment: auth('ship', ['CARGO-27', 'missed', '47']) },
    200, body => assert.deepEqual([body.risk_level, body.factors[1]], ['severe', 'reported lateness: 47 minutes'])],
  ['verify-signed-shipment-milestone', { shipment: auth('ship', ['CARGO-27', 'missed', '0']) }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-signed-product-serial', { product: auth('goods', ['MODEL-1', 'SER-9', 'genuine']) },
    200, body => assert.deepEqual([body.verdict, body.authentic, body.product], ['Authentic', true, 'MODEL-1/SER-9'])],
  ['verify-signed-product-serial', { product: auth('goods', ['MODEL-1', 'SER-9', 'counterfeit']) },
    200, body => assert.deepEqual([body.verdict, body.authentic], ['Counterfeit', false])],
  ['verify-signed-liveness-result', { session: auth('live', ['SYNTH-A1', 'yes', '0.982', 'yes', 'pass']) },
    200, body => assert.deepEqual([body.live, body.face_match, body.liveness_score, body.verdict], [true, true, .982, 'pass'])],
  ['verify-signed-liveness-result', { session: auth('live', ['SYNTH-B1', 'yes', '0.982', 'no', 'pass']) }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-signed-shelf-price', { product: `SKU-6~${publicKey}`, store: auth('shelf', ['STORE-X', 'SKU-6', 'EUR', '249.50']) },
    200, body => assert.deepEqual([body.price, body.currency, body.store], [249.5, 'EUR', 'STORE-X'])],
  ['verify-signed-shelf-price', { product: `SKU-6~${publicKey}`, store: auth('shelf', ['STORE-X', 'SKU-7', 'EUR', '249.50']) }, 422, 'INVALID_SIGNED_RECORD'],
  ['assess-signed-settlement-risk', { transaction: auth('payment', ['TX-421', 'USD', '500.00', '450.00', 'settled']) },
    200, body => assert.deepEqual([body.risk_level, body.risk_score], ['HIGH', 0.8])],
  ['assess-signed-settlement-risk', { transaction: auth('payment', ['TX-421', 'USD', '500.00', '500.00', 'settled']) },
    200, body => assert.equal(body.risk_level, 'LOW')],
  ['verify-venue-self-trade-volume', { subject: auth('trades', ['ETH-USDC', '250000', '10500', '25000']) },
    200, body => assert.deepEqual([body.verdict, body.wash_volume_pct], ['likely_wash_trading', 4.2])],
  ['verify-venue-self-trade-volume', { subject: auth('trades', ['ETH-USDC', '250000', '0', '25000']) },
    200, body => assert.equal(body.verdict, 'inconclusive')],
  ['verify-model-output-origin', { text: `${taskText} ;; ${auth('model', [textHash.slice(0, 32), textHash.slice(32)])}` },
    200, body => assert.equal(body.verdict, 'AI-generated')],
  ['verify-model-output-origin', { text: `Edited. ;; ${auth('model', [textHash.slice(0, 32), textHash.slice(32)])}` }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-model-output-origin', { text: ` ${taskText} ;; ${auth('model', [textHash.slice(0, 32), textHash.slice(32)])}` }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-model-output-origin', { text: signedText }, 200, body => assert.equal(body.verdict, 'AI-generated')],
  ['verify-model-output-origin', { text: signedText.replace('café', 'cafe') }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-model-output-origin', { text: signedText + ' '.repeat(2048) }, 422, 'INVALID_PARAMETER'],
  ['verify-signed-fraud-dispute', { subject: auth('dispute', ['TX-349', 'open']) },
    200, body => assert.deepEqual([body.verdict, body.risk_score], ['SUSPICIOUS', 0.75])],
  ['verify-signed-fraud-dispute', { subject: auth('dispute', ['TX-349', 'confirmed']) },
    200, body => assert.deepEqual([body.verdict, body.risk_score], ['FRAUD', 1])],
  ['grade-signed-checkout-controls', { subject: auth('controls', ['PX-411', 'mismatch', 'match', '8']) },
    200, body => assert.deepEqual([body.risk_level, body.signals.length], ['HIGH', 2])],
  ['grade-signed-checkout-controls', { subject: auth('controls', ['PX-411', 'unknown', 'match', '8']) }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-signed-indicator-classification', { indicator: auth('ioc', ['ipv4', '192.0.2.3', 'malicious']) },
    200, body => assert.equal(body.malicious, true)],
  ['verify-signed-indicator-classification', { indicator: auth('ioc', ['ipv4', '192.000.2.3', 'malicious']) }, 422, 'INVALID_SIGNED_RECORD'],
  ['verify-signed-file-hash-scan', { indicator: auth('file', [textHash.slice(0, 32), textHash.slice(32), '0', '17']) },
    200, body => assert.equal(body.malicious, false)],
  ['verify-signed-file-hash-scan', { indicator: auth('file', [textHash.slice(0, 32), textHash.slice(32), '1', '17']) }, 422, 'MALWARE_RESULT_INCONCLUSIVE'],
  ['explain-signed-url-scan', { url: urlReceipt(1, 12) }, 200, body => {
    assert.deepEqual([body.url, body.detections, body.verdict], [url, 1, 'Suspicious']);
  }],
  ['explain-signed-url-scan', { url: urlReceipt(1, 12).replace('example.com', 'example.org') }, 422, 'INVALID_SIGNED_RECORD'],
  ['gate-on-definitive-signed-url-scan', { url: urlReceipt(2, 12) }, 200, body => assert.equal(body.safe, false)],
  ['gate-on-definitive-signed-url-scan', { url: urlReceipt(1, 12) }, 422, 'URL_SCAN_INCONCLUSIVE'],
  ['explain-signed-url-scan', { url: signedLongUrl }, 200, body => assert.deepEqual([body.url, body.verdict], [longUrl, 'Safe'])],
  ['gate-on-definitive-signed-url-scan', { url: signedLongUrl }, 200, body => assert.equal(body.safe, true)],
  ['draft-invoice-message', { prompt: 'Write a payment reminder for invoice INV-42 due on 2027-01-15.' }, 200, body => {
    assert.equal(body.brief, 'Please pay invoice INV-42 by 2027-01-15.');
    assert(body.text.includes('payment reference'));
  }],
  ['draft-invoice-message', { prompt: 'Write a payment reminder for invoice INV-42 due on 2027-02-30.' }, 422, 'UNSUPPORTED_DRAFT_REQUEST'],
  ['support-feedback-sentiment', { text: 'I am very happy with delivery, but I feel frustrated about support.' },
    200, body => assert.deepEqual([body.sentiment, body.score], ['Mixed', 0])],
  ['support-feedback-sentiment', { text: 'I am not happy with delivery.' }, 200, body => assert.equal(body.sentiment, 'Negative')],
  ['screen-support-message', { text: 'Public support message: Card number 4242 4242 4242 4242.' }, 200, body => {
    assert.deepEqual([body.verdict, body.flagged, body.categories], ['Flagged', true, ['payment_card_like_value']]);
    assert(!JSON.stringify(body).includes('4242'));
  }],
  ['screen-support-message', { text: 'Public support message: My order reference is REQ-55.' }, 200, body => assert.equal(body.flagged, false)],
  ['typescript-config-review', { code: '{"compilerOptions":{"strict":true,"strictNullChecks":false}}' },
    200, body => assert.equal(body.verdict, 'Request changes')],
  ['typescript-config-review', { code: '{"extends":"base"}' }, 422, 'UNSUPPORTED_CODE_REVIEW'],
  ['verify-publication-title', { text: 'DOI 10.1038/171737a0 | Molecular Structure of Nucleic Acids: A Structure for Deoxyribose Nucleic Acid' },
    200, body => assert.equal(body.verdict, 'Authentic')],
  ['verify-publication-title', { text: 'DOI 10.1038/171737a0 | Inaccurate example title' }, 200, body => assert.equal(body.verdict, 'Unverifiable')],
  ['wbtc-finalized-chainlink-reserve', { asset: 'WBTC' }, 200, body => {
    assert.equal(body.attested_reserve, Number((BigInt(body.evidence.attested_satoshis) + 50n) / 100n));
    assert.equal(body.block, body.evidence.block.height);
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ['wbtc-finalized-chainlink-reserve', { asset: 'ETH' }, 422, 'UNSUPPORTED_RESERVE_ASSET'],
  ['published-us-equity-quote', { ticker: 'AAPL' }, 200, body => {
    assert.equal(body.evidence.ticker, 'AAPL');
    assert(body.price_usd > 0);
  }],
  ['published-us-equity-quote', { ticker: 'BTC-USD' }, 422, 'UNSUPPORTED_EQUITY'],
  ['bluesky-bot-disclosure', { account: 'redistrict.xpost.bot' }, 200, body => assert.equal(body.verdict, 'bot')],
  ['bluesky-bot-disclosure', { account: 'https://example.com' }, 422, 'UNSUPPORTED_BOT_ACCOUNT'],
  ['npm-version-advisory-review', { target: 'npm:lodash@4.17.20' }, 200, body => {
    assert.equal(body.verdict, 'Needs changes');
    assert(body.issues.some(issue => issue.includes('CVE-2021-23337')));
  }],
  ['npm-version-advisory-review', { target: 'npm:lodash@latest' }, 422, 'UNSUPPORTED_SECURITY_SCOPE'],
  ['verify-commons-image', { image_url: archive }, 200, body => {
    assert.equal(body.source_evidence.catalog_sha1, 'b8ae6d873f85cd833853f82dbaa47bac6fc0bbad');
    assert.equal(body.verdict, 'Authentic');
  }],
  ['verify-commons-image', { image_url: 'https://example.org/sample.png' }, 422, 'UNSUPPORTED_ARCHIVE_URL'],
  ['verify-commons-image', { image_url: 'https://commons.wikimedia.org/wiki/Special:FilePath/Example.png' }, 200, body => {
    assert.equal(body.source_evidence.catalog_sha1, 'b8ae6d873f85cd833853f82dbaa47bac6fc0bbad');
  }],
  ['verify-commons-image', { image_url: 'https://upload.wikimedia.org/wikipedia/commons/0/00/Example.png' },
    422, 'ARCHIVE_REVISION_NOT_FOUND'],
  ['verify-commons-video', { video_url: 'https://commons.wikimedia.org/wiki/File:CarAnimation1.webm' }, 200, body => {
    assert.equal(body.source_evidence.byte_length, 272027);
    assert.equal(body.verdict, 'Authentic');
  }],
  ['verify-commons-video', { video_url: archive }, 422, 'UNSUPPORTED_ARCHIVE_MEDIA'],
  ['verify-commons-video', { video_url: 'https://upload.wikimedia.org/wikipedia/commons/c/c8/CarAnimation1.webm' }, 200, body => {
    assert.equal(body.source_evidence.catalog_sha1, 'a5b22cd32c4476590f5f656768e8c60148f023b3');
  }],
  ['verify-historical-commons-media', { media_url: `${archive}#revision=2011-11-30T17:14:24Z` }, 200, body => {
    assert.deepEqual([body.verdict, body.source_evidence.archive_timestamp, body.source_evidence.byte_length],
      ['Authentic', '2011-11-30T17:14:24Z', 118422]);
  }],
  ['verify-historical-commons-media', { media_url: archive }, 422, 'UNSUPPORTED_ARCHIVE_URL'],
  ['verify-historical-commons-media', {
    media_url: 'https://upload.wikimedia.org/wikipedia/commons/archive/7/70/20120323050936%21Example.png'
  }, 200, body => {
    assert.deepEqual([body.source_evidence.archive_timestamp, body.source_evidence.catalog_sha1],
      ['2011-11-30T17:14:24Z', '523e5e8eee157a4d626213463460c7809f253e26']);
  }],
  ['verify-commons-png-structure', { media_url: archive }, 200, body => {
    assert(body.findings.includes('Image dimensions: 172 x 178.'));
    assert.equal(body.verdict, 'Authentic');
  }],
  ['verify-commons-png-structure', { media_url: 'http://commons.wikimedia.org/wiki/File:Example.png' }, 422, 'UNSUPPORTED_ARCHIVE_URL'],
  ['verify-commons-png-structure', {
    media_url: 'https://upload.wikimedia.org/wikipedia/commons/7/70/Example.png?utm_source=commons.wikimedia.org'
  }, 200, body => {
    assert(body.findings.includes('Image dimensions: 172 x 178.'));
  }],
  ['verify-commons-png-structure', {
    media_url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/70/Example.png/100px-Example.png'
  }, 422, 'UNSUPPORTED_ARCHIVE_URL'],
  ['verify-approved-service-certificate', { host: 'www.ecb.europa.eu' }, 200, body => assert.equal(body.certificate_valid, true)],
  ['verify-approved-service-certificate', { host: 'expired.badssl.com' }, 422, 'UNSUPPORTED_TLS_HOST'],
  ['verify-approved-service-certificate', { host: 'example.net' }, 422, 'UNSUPPORTED_TLS_HOST']
];

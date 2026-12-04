import { ecbUsdQuote } from './ecb-usd-quote.mjs';
import { demandRoute, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';

const day = 86_400_000;

const usdToSek = ecbUsdQuote('SEK');

function coordinates(location, label = 'location') {
  const cleaned = inputText(location, label);
  const values = /^(-?\d{1,3}(?:\.\d{1,4})?),\s*(-?\d{1,3}(?:\.\d{1,4})?)$/.exec(cleaned);
  if (!values) refuse('UNSUPPORTED_COORDINATES', 'Supply latitude, longitude to at most four decimal places.');
  const lat = Number(values[1]), lon = Number(values[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) refuse('UNSUPPORTED_COORDINATES', 'Coordinates are out of range.');
  return { lat, lon, point: `${lat},${lon}` };
}

const alertRanks = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };
const alertGrades = ['LOW', 'LOW', 'MODERATE', 'HIGH', 'SEVERE'];
const disruptionEvents = /\b(?:tornado|snow|blizzard|ice storm|winter (?:storm|weather)|thunderstorm|flood|hurricane|typhoon|tropical storm|storm surge|high wind|dust storm)\b/i;

async function localStorm({ location, window_hours = 24 }, { read, now, answer, locationResolver }) {
  const input = inputText(location, 'location');
  let resolvedPlace;
  if (locationResolver && /\p{L}/u.test(input)) {
    try { resolvedPlace = locationResolver(input); }
    catch (error) {
      refuse(error.code ?? 'UNSUPPORTED_COORDINATES', 'Supply coordinates or an exact supported U.S. place. Include the state for an ambiguous name.');
    }
  }
  const { lat, lon, point } = coordinates(resolvedPlace?.coordinates ?? input);
  if (lat < 24 || lat > 50 || lon < -125 || lon > -66) refuse('UNSUPPORTED_ALERT_REGION', 'Use coordinates in the contiguous United States.');
  const window = String(window_hours);
  if (!/^\d{1,2}$/.test(window) || +window < 1 || +window > 24) refuse('UNSUPPORTED_ALERT_WINDOW', 'Use a window from 1 to 24 hours.');
  const timestamp = now(), end = timestamp + Number(window) * 3_600_000;
  const url = queryUrl('https://api.weather.gov/alerts/active', { point });
  const { data, source } = await read(url, { limit: 524_288, headers: { accept: 'application/geo+json' } });
  sourceCheck(data?.type === 'FeatureCollection' && Array.isArray(data.features) && data.features.length <= 80 &&
    typeof data.title === 'string' && data.title.includes(`${Math.abs(lat)}`) && data.title.includes(`${Math.abs(lon)}`) && !data.pagination?.next);
  const updated = Date.parse(data.updated);
  if (!Number.isFinite(updated) || timestamp - updated > 30 * 60_000 || updated > timestamp + 60_000) {
    refuse('STALE_WEATHER_ALERTS', 'The weather alert collection did not supply a recent update.', 503);
  }
  const relevant = [];
  for (const feature of data.features) {
    const row = feature.properties;
    sourceCheck(typeof row?.event === 'string' && typeof row.status === 'string');
    if (row.status !== 'Actual' || !disruptionEvents.test(row.event)) continue;
    const expires = Date.parse(row.ends ?? row.expires), starts = Date.parse(row.onset ?? row.effective);
    sourceCheck(Number.isFinite(expires) && Number.isFinite(starts) && expires >= starts && Object.hasOwn(alertRanks, row.severity));
    if (expires <= timestamp || starts > end) continue;
    relevant.push({ event: row.event, severity: row.severity, expires: new Date(expires).toISOString(), rank: alertRanks[row.severity] });
  }
  const rank = Math.max(0, ...relevant.map(item => item.rank));
  return answer({ location: point, risk_score: rank / 4, risk_level: alertGrades[rank], window: `Next ${Number(window)} hours` },
    { scope: 'Severity index derived from current official NWS notices intersecting the point and requested interval. It measures published alert severity.' },
    [source], { updated_at: data.updated, alert_count: relevant.length, alerts: relevant,
      ...(resolvedPlace ? { location_resolution: resolvedPlace } : {}) });
}

const earthSearch = 'https://earth-search.aws.element84.com/v1/search';

async function satelliteScene({ location, question }, { read, now, answer }) {
  const { lat, lon, point } = coordinates(location);
  if (!/^(?:what is the )?(?:latest|most recent) sentinel-2 (?:cloud cover|scene cloud cover|capture)(?:\?|\.)?$/i.test(inputText(question, 'imagery question'))) {
    refuse('UNSUPPORTED_IMAGERY_QUESTION', 'Ask for the latest Sentinel-2 cloud cover or capture at the given coordinates.');
  }
  if (Math.abs(lat) > 84) refuse('UNSUPPORTED_IMAGERY_LOCATION', 'Use a location within Sentinel-2 coverage.');
  const cutoff = now() - 45 * day;
  const url = queryUrl(earthSearch, { collections: 'sentinel-2-l2a',
    intersects: JSON.stringify({ type: 'Point', coordinates: [lon, lat] }),
    datetime: `${new Date(cutoff).toISOString()}/${new Date(now()).toISOString()}`, sortby: '-properties.datetime', limit: 5 });
  const { data, source } = await read(url, { limit: 384_000, headers: { accept: 'application/geo+json' } });
  sourceCheck(data?.type === 'FeatureCollection' && Array.isArray(data.features) && data.features.length <= 5);
  let previous = Infinity;
  for (const feature of data.features) {
    const dto = feature.properties, captured = Date.parse(dto?.datetime), box = feature.bbox;
    sourceCheck(feature.collection === 'sentinel-2-l2a' && /^S2[A-C]_\d{2}[A-Z]{3}_\d{8}_\d+_L2A$/i.test(feature.id) &&
      Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) &&
      lat >= box[1] && lat <= box[3] && lon >= box[0] && lon <= box[2] &&
      Number.isFinite(captured) && captured >= cutoff && captured <= now() && captured <= previous);
    previous = captured;
  }
  const scene = data.features[0];
  if (!scene) refuse('NO_RECENT_OPTICAL_SCENE', 'No Sentinel-2 scene intersects the point in the last 45 days.');
  const cloud = scene.properties['eo:cloud_cover'];
  sourceCheck(Number.isFinite(cloud) && cloud >= 0 && cloud <= 100);
  const date = scene.properties.datetime.slice(0, 10);
  const summary = `Sentinel-2 scene ${scene.id} was captured on ${date}. The scene metadata reports ${cloud}% cloud cover.`;
  return answer({ location: point, capture_date: date, findings: [`Scene cloud cover: ${cloud}%`], summary,
    brief: `The ${date} Sentinel-2 scene reports ${cloud}% cloud cover.` },
  { scope: 'Latest intersecting Sentinel-2 L2A scene and its published scene-wide cloud estimate. Local pixels are not classified.' },
  [source], { scene_id: scene.id, captured_at: scene.properties.datetime, scene_cloud_cover_pct: cloud });
}

const postalPrices = 'https://pe.usps.com/text/dmm300/Notice123.htm';
const state = '(?:AL|AZ|AR|CA|CO|CT|DE|DC|FL|GA|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)';
const originState = new RegExp(`^${state} \\(USPS Priority Mail Flat Rate Envelope\\)$`, 'i');
const postalState = new RegExp(`^${state}$`, 'i');

async function postalFlatRate({ origin, destination, weight_kg }, { read, answer }) {
  if (!originState.test(inputText(origin, 'origin and service')) || !postalState.test(inputText(destination, 'destination'))) {
    refuse('UNSUPPORTED_POSTAL_SERVICE', 'Use origin NY (USPS Priority Mail Flat Rate Envelope) and a contiguous US destination state abbreviation.');
  }
  if (!/^\d{1,2}(?:\.\d{1,3})?$/.test(String(weight_kg)) || +weight_kg <= 0 || +weight_kg > 31.751) {
    refuse('UNSUPPORTED_POSTAL_WEIGHT', 'Supply a positive package weight up to 31.751 kg.');
  }
  const { data, source } = await read(postalPrices, { format: 'html', limit: 2_100_000 });
  const visible = data.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ');
  const rate = /Priority Mail\s+(?:\^ Top\s+)?Retail[—– -]+Letters, Large Envelopes &amp; Parcels\s+Flat Rate Envelopes\s*\([^)]{1,85}\):\s*\$(\d{1,3}\.\d{2})\s+Legal Flat Rate Envelope/i.exec(visible);
  sourceCheck(rate && Number(rate[1]) > 0);
  return answer({ carrier: 'USPS Priority Mail Flat Rate Envelope', rate: Number(rate[1]), currency: 'USD' },
    { scope: 'USPS domestic retail flat rate for an eligible standard Flat Rate Envelope. The caller must use the designated packaging.' }, [source]);
}

export const otherPublicEndpoints = [
  demandRoute('FX_NOW_SEK', 'ecb-usd-sek-reference', [3, 1], 'Latest published ECB reference cross-rate in SEK per USD.',
    [parameter('currency', 'Use SEK.')], { rate: '{key} per USD' }, usdToSek),
  demandRoute('STORM_ALERT_GENERAL', 'nws-storm-alert', [5, 5], 'Read current NWS storm and weather notices for a contiguous US point.',
    [parameter('location', 'Coordinates, for example 38.8977,-77.0365.'),
      { ...parameter('window_hours', 'Window of 1 to 24 hours, defaults to 24.', 'integer'), optional: true }],
    { location: null, risk_score: 'fraction (0-1)', risk_level: null, window: null }, localStorm, ['peak_gust_kmh', 'precipitation_mm']),
  demandRoute('SATELLITE_IMAGERY_ANALYSIS_GENERAL', 'sentinel-latest-scene', [3, 3], 'Find an intersecting Sentinel-2 scene and its published scene cloud cover.',
    [parameter('location', 'Latitude and longitude.'), parameter('question', 'Latest Sentinel-2 cloud cover or Latest Sentinel-2 capture.')],
    { location: null, findings: null, capture_date: null, summary: null, brief: null }, satelliteScene),
  demandRoute('SHIP_RATE_ETA_GENERAL', 'usps-priority-envelope-rate', [3, 3], 'Quote the USPS domestic retail standard Flat Rate Envelope price.',
    [parameter('origin', 'NY (USPS Priority Mail Flat Rate Envelope), or a different contiguous US state.'),
      parameter('destination', 'A contiguous US state abbreviation.'), parameter('weight_kg', 'Shipment weight in kilograms.', 'number')],
    { carrier: null, rate: 'currency units', currency: null }, postalFlatRate, ['transit_days', 'eta'])
];

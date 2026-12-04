import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { demandRoute, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';

const commonsApi = 'https://commons.wikimedia.org/w/api.php';
const commonsSite = 'https://commons.wikimedia.org';
const uploadSite = 'https://upload.wikimedia.org';
const trackingKeys = new Set(['utm_source', 'utm_campaign', 'utm_content']);
const imageLimit = 2 * 1024 * 1024, videoLimit = 8 * 1024 * 1024;
const images = new Map([['image/png', '89504e470d0a1a0a'], ['image/jpeg', 'ffd8ff'], ['image/gif', '47494638']]);
const videos = new Map([['application/ogg', ['4f676753', 0]], ['video/ogg', ['4f676753', 0]],
  ['video/webm', ['1a45dfa3', 0]], ['video/mp4', ['66747970', 4]]]);

function uploadPath(url) {
  if (url.origin !== uploadSite || url.username || url.password) return null;
  const path = decodeURIComponent(url.pathname);
  return /^\/wikipedia\/commons\/(?:archive\/)?[a-f0-9]\/[a-f0-9]{2}\/[^/]+$/.test(path) ? path : null;
}

function validTimestamp(stamp) {
  return Number.isFinite(Date.parse(stamp)) && new Date(stamp).toISOString() === stamp.replace('Z', '.000Z');
}

function assetIdentity(value, historical) {
  const invalid = () => refuse('UNSUPPORTED_ARCHIVE_URL', historical
    ? 'Use a Commons file page with an exact revision timestamp or an original archived file link.'
    : 'Use a Commons File page, Special:FilePath, or original download URL.');
  let url, path, direct;
  try {
    url = new URL(inputText(value, 'Wikimedia Commons file URL'));
    path = decodeURIComponent(url.pathname);
    direct = uploadPath(url);
  } catch { invalid(); }
  const stamp = /^#revision=(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/.exec(url.hash)?.[1];
  let name, archiveBefore;
  if (direct) {
    if (url.hash || [...url.searchParams.keys()].some(key => !trackingKeys.has(key))) invalid();
    name = direct.split('/').at(-1);
    if (direct.startsWith('/wikipedia/commons/archive/')) {
      const archived = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)!(.+)$/.exec(name);
      if (!historical || !archived) invalid();
      archiveBefore = archived[1] + '-' + archived[2] + '-' + archived[3] + 'T' +
        archived[4] + ':' + archived[5] + ':' + archived[6] + 'Z';
      if (!validTimestamp(archiveBefore)) invalid();
      name = archived[7];
    } else if (historical) invalid();
  } else {
    if (url.origin !== commonsSite || url.username || url.password || url.search ||
        (historical ? !stamp || !validTimestamp(stamp) : url.hash)) invalid();
    name = /^\/wiki\/(?:File:|Special:FilePath\/|Special:Redirect\/file\/)([^/]+)$/.exec(path)?.[1];
  }
  const title = name && 'File:' + name.replaceAll('_', ' ');
  if (!/^File:[\p{L}\p{N} .,'()+!_-]{2,130}\.[A-Za-z\d]{2,5}$/u.test(title ?? '')) invalid();
  return { title, stamp, direct, archiveBefore };
}

async function verifyAsset(value, kind, ctx, historical = false) {
  const { title, stamp, direct, archiveBefore } = assetIdentity(value, historical);
  // A Commons archive filename records when the old file was replaced. Use that
  // time to locate candidates and select the actual revision by its full URL.
  const start = stamp ?? archiveBefore;
  const infoLimit = archiveBefore ? 2 : 1;
  const metadata = await ctx.read(queryUrl(commonsApi, { action: 'query', format: 'json', formatversion: 2, prop: 'imageinfo',
    titles: title, iiprop: 'url|sha1|size|mime|mediatype|timestamp', iilimit: infoLimit, ...(start ? { iistart: start } : {}) }), { limit: 24_576 });
  const rows = metadata.data?.query?.pages;
  sourceCheck(Array.isArray(rows) && rows.length === 1);
  const page = rows[0];
  const files = page.imageinfo ?? [];
  sourceCheck(Array.isArray(files) && files.length <= infoLimit);
  const file = direct ? files.find(candidate => {
    try { return uploadPath(new URL(candidate.url)) === direct; } catch { return false; }
  }) : files[0];
  if (page.missing || !file || (stamp && file.timestamp !== stamp)) refuse('ARCHIVE_REVISION_NOT_FOUND', 'The file or exact timestamp is absent from the Commons archive.');
  sourceCheck(page.title === title && page.ns === 6 && /^[a-f0-9]{40}$/.test(file.sha1) &&
    Number.isSafeInteger(file.size) && file.size > 0 && Number.isFinite(Date.parse(file.timestamp)));
  const isImage = images.has(file.mime), isVideo = videos.has(file.mime) && file.mediatype === 'VIDEO';
  const limit = isImage ? imageLimit : videoLimit;
  if ((!isImage && !isVideo) || (kind === 'image' && !isImage) || (kind === 'video' && !isVideo) ||
      (kind === 'png' && file.mime !== 'image/png') || file.size > limit) {
    refuse('UNSUPPORTED_ARCHIVE_MEDIA', 'The file does not match the supported media type or bounded byte size.');
  }
  const fileUrl = new URL(file.url);
  sourceCheck(uploadPath(fileUrl) && !fileUrl.hash);
  fileUrl.search = '';
  const payload = await ctx.read(fileUrl.href, { format: 'bytes', limit, timeoutMs: 12_000, headers: { accept: file.mime } });
  const bytes = Buffer.from(payload.data.buffer, payload.data.byteOffset, payload.data.byteLength);
  const [magic, offset] = isImage ? [images.get(file.mime), 0] : videos.get(file.mime);
  sourceCheck(bytes.length === file.size && bytes.subarray(offset, offset + magic.length / 2).toString('hex') === magic &&
    createHash('sha1').update(bytes).digest('hex') === file.sha1);
  return { bytes, file, sources: [metadata.source, payload.source], evidence: { archive_title: title,
    archive_timestamp: file.timestamp, catalog_sha1: file.sha1, asset_sha256: payload.source.payload_sha256, byte_length: bytes.length } };
}

function reportArchive(ctx, asset, category, points, field = 'evidence') {
  return ctx.answer({ verdict: 'Authentic', confidence: 1, [field]: points,
    summary: `${category} bytes match the published Wikimedia Commons revision.` },
  { scope: 'The verdict establishes byte identity with the cataloged archive version.' }, asset.sources, asset.evidence);
}

async function imageAudit({ image_url }, ctx) {
  const asset = await verifyAsset(image_url, 'image', ctx);
  return reportArchive(ctx, asset, 'Image', [`${asset.file.mime} signature and byte length match.`, 'Full-file digest matches Commons imageinfo.']);
}

async function videoAudit({ video_url }, ctx) {
  const asset = await verifyAsset(video_url, 'video', ctx);
  return reportArchive(ctx, asset, 'Video', ['Archive declares a video with a supported container signature.', 'Full-file digest matches Commons imageinfo.']);
}

async function historicalAudit({ media_url }, ctx) {
  const asset = await verifyAsset(media_url, 'either', ctx, true);
  return reportArchive(ctx, asset, 'Historical media', [`Archived revision ${asset.file.timestamp}.`, 'Downloaded revision digest matches the archive index.']);
}

function inspectPng(bytes) {
  let offset = 8, count = 0, width = 0, height = 0, imageData = false, ended = false;
  const text = new Set();
  while (offset + 12 <= bytes.length && count < 2048 && !ended) {
    const length = bytes.readUInt32BE(offset), end = offset + 8 + length;
    sourceCheck(end + 4 <= bytes.length);
    const name = bytes.toString('ascii', offset + 4, offset + 8);
    sourceCheck(/^[A-Za-z]{4}$/.test(name) && crc32(bytes.subarray(offset + 4, end)) === bytes.readUInt32BE(end));
    if (name === 'IHDR') {
      sourceCheck(count === 0 && length === 13);
      width = bytes.readUInt32BE(offset + 8);
      height = bytes.readUInt32BE(offset + 12);
      sourceCheck(width > 0 && height > 0 && width <= 20_000 && height <= 20_000);
    }
    if (name === 'IDAT') imageData ||= length > 0;
    if (name === 'IEND') {
      sourceCheck(length === 0);
      ended = true;
    }
    if (['tEXt', 'zTXt', 'iTXt', 'eXIf', 'iCCP'].includes(name)) text.add(name);
    count++;
    offset = end + 4;
  }
  sourceCheck(ended && imageData && width > 0 && offset === bytes.length);
  return { count, width, height, metadata_chunks: [...text] };
}

async function forensicAudit({ media_url }, ctx) {
  const asset = await verifyAsset(media_url, 'png', ctx);
  const detail = inspectPng(asset.bytes);
  return reportArchive(ctx, asset, 'PNG', [
    `Verified ${detail.count} chunk checksums and the terminal chunk.`,
    `Image dimensions: ${detail.width} x ${detail.height}.`,
    `Metadata chunk types: ${detail.metadata_chunks.join(', ') || 'none'}.`
  ], 'findings');
}

export const mediaEvidenceEndpoints = [
  demandRoute('IMAGE_VERIFICATION_GENERAL', 'verify-commons-image', [3, 3], 'Verify an exact bounded Commons PNG, JPEG or GIF archive file.',
    [parameter('image_url', 'Wikimedia Commons File page URL.')],
    { verdict: null, confidence: 'fraction (0-1)', evidence: null, summary: null }, imageAudit),
  demandRoute('VIDEO_VERIFICATION_GENERAL', 'verify-commons-video', [3, 3], 'Verify a bounded Commons MP4, WebM or Ogg video archive file.',
    [parameter('video_url', 'Wikimedia Commons File page URL for a video up to 8 MiB.')],
    { verdict: null, confidence: 'fraction (0-1)', evidence: null, summary: null }, videoAudit),
  demandRoute('MEDIA_AUTHENTICITY_CHECK_GENERAL', 'verify-historical-commons-media', [3, 3], 'Verify the exact bytes of a dated Wikimedia Commons archive revision.',
    [parameter('media_url', 'Commons File page URL with #revision=YYYY-MM-DDTHH:MM:SSZ.')],
    { verdict: null, confidence: 'fraction (0-1)', evidence: null, summary: null }, historicalAudit),
  demandRoute('MEDIA_FORENSIC_VERIFY_GENERAL', 'verify-commons-png-structure', [3, 3], 'Inspect a Commons PNG’s checksums, dimensions and metadata chunks.',
    [parameter('media_url', 'Wikimedia Commons File page URL for a PNG.')],
    { verdict: null, confidence: 'fraction (0-1)', findings: null, summary: null }, forensicAudit)
];

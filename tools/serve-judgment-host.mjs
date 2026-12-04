import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {keccak256} from 'ethers';
import {readJudgmentHeader} from './verify-judgment-host.mjs';

const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024;
const HOST = '127.0.0.1';

function reply(res, status, error, headers = {}) {
  res.writeHead(status, {'Content-Type': 'application/json', ...headers});
  res.end(JSON.stringify({error}));
}

async function readBounded(stream, limit) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseRequest(body, identity) {
  let data;
  try { data = JSON.parse(body); } catch { return null; }
  if (!Array.isArray(data?.batch) || data.batch.length < 1 || data.batch.length > 100) return null;
  if (!data.batch.every(question => Array.isArray(question?.tokens) &&
    question.tokens.length >= 1 && question.tokens.length <= 512 &&
    question.tokens.every(token => Number.isInteger(token) && token >= 0 && token < 50368))) return null;
  if (!Object.keys(identity).every(key => data[key] === identity[key])) return null;
  if (data.input_root !== undefined && !/^[0-9a-f]{64}$/.test(data.input_root)) return null;
  return data;
}

export function createJudgmentHost(bytes, executorPort, fetchExecutor = fetch) {
  const {header} = readJudgmentHeader(bytes);
  const identity = {
    foundation_hash: header.foundation_hash, tokenizer_hash: header.tokenizer_hash,
    adapter_hash: keccak256(bytes).slice(2),
  };
  const release = `/${header.intent}/${identity.adapter_hash}`;
  const packagePath = `${release}/adapter.safetensors`;
  const runnablePath = `${release}/runnable`;
  let busy = false;
  const server = createServer({requestTimeout: 20_000, headersTimeout: 10_000}, async (req, res) => {
    if (req.url === packagePath) {
      if (!['GET', 'HEAD'].includes(req.method)) return reply(res, 405, 'Use GET or HEAD', {Allow: 'GET, HEAD'});
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length,
        'Content-Disposition': `attachment; filename="${header.intent}.safetensors"`,
        'Cache-Control': 'public, max-age=86400, immutable, no-transform', 'X-Content-Type-Options': 'nosniff',
      });
      return res.end(req.method === 'HEAD' ? undefined : bytes);
    }
    if (req.url !== runnablePath) return reply(res, 404, 'Unknown path');
    if (req.method !== 'POST') return reply(res, 405, 'Use POST', {Allow: 'POST'});
    if (busy) return reply(res, 429, 'Executor is busy', {'Retry-After': '60'});
    if (Number(req.headers['content-length']) > MAX_REQUEST_BYTES) return reply(res, 413, 'Batch body too large');
    const disconnected = new AbortController();
    const onClose = () => disconnected.abort();
    res.once('close', onClose);
    busy = true;
    try {
      const body = await readBounded(req.iterator({destroyOnReturn: false}), MAX_REQUEST_BYTES);
      if (!body) {
        req.resume();
        return reply(res, 413, 'Batch body too large', {Connection: 'close'});
      }
      const data = parseRequest(body, identity);
      if (!data) return reply(res, 400, 'Invalid batch or score identity');
      const upstream = await fetchExecutor(`http://${HOST}:${executorPort}/`, {
        method: 'POST', redirect: 'error', headers: {'Content-Type': 'application/json'},
        body, signal: AbortSignal.any([disconnected.signal, AbortSignal.timeout(720_000)]),
      });
      if (upstream.status !== 200) {
        await upstream.body?.cancel();
        return reply(res, 502, 'Reference executor failed');
      }
      const result = await readBounded(upstream.body, MAX_RESPONSE_BYTES);
      if (!result) return reply(res, 502, 'Reference executor response too large');
      res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
      res.end(result);
    } catch {
      if (!res.destroyed) reply(res, 502, 'Reference executor unavailable');
    } finally {
      res.off('close', onClose);
      busy = false;
    }
  });
  return {server, packagePath, runnablePath};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [path, executorPort = '8080', publicPort = '8788'] = process.argv.slice(2);
  assert(path, 'Usage: node tools/serve-judgment-host.mjs PACKAGE [EXECUTOR_PORT] [PROXY_PORT]');
  for (const port of [executorPort, publicPort]) assert(/^[0-9]+$/.test(port) && Number(port) > 0 && Number(port) <= 65535);
  assert.notEqual(Number(executorPort), Number(publicPort));
  const {server, packagePath, runnablePath} = createJudgmentHost(await readFile(path), Number(executorPort));
  server.listen(Number(publicPort), HOST, () => console.log(JSON.stringify({
    origin: `http://${HOST}:${publicPort}`, package_path: packagePath, runnable_path: runnablePath,
  })));
}

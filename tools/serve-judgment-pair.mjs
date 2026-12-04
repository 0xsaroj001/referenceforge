import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createJudgmentHost} from './serve-judgment-host.mjs';

const [executor, foundation, ...packages] = process.argv.slice(2);
assert(executor && foundation && packages.length >= 2,
  'Usage: node tools/serve-judgment-pair.mjs ADAPTEREXEC FOUNDATION_DIR PACKAGE_A PACKAGE_B [PACKAGE ...]');
const nativePort = Number(process.env.REFERENCEFORGE_JUDGMENT_EXECUTOR_PORT ?? '18787');
const proxyPort = Number(process.env.REFERENCEFORGE_JUDGMENT_PROXY_PORT ?? '8788');
for (const port of [nativePort, proxyPort]) {
  assert(Number.isInteger(port) && port > 0 && port <= 65535, 'Expected valid loopback ports');
}
assert.notEqual(nativePort, proxyPort, 'The proxy and executor require separate loopback ports');
const native = `http://127.0.0.1:${nativePort}/`;
let worker;
let activePackage;

async function stopWorker() {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    const stopped = once(worker, 'exit');
    worker.kill();
    await stopped;
  }
  worker = undefined;
  activePackage = undefined;
}

async function ensureWorker(packagePath) {
  if (packagePath === activePackage && worker?.exitCode === null && worker.signalCode === null) return;
  await stopWorker();
  worker = spawn(resolve(executor), ['--package', packagePath, '--listen', `127.0.0.1:${nativePort}`], {
    stdio: 'ignore', windowsHide: true,
    env: {...process.env,
      FOUNDATION_MODEL_PATH: resolve(join(foundation, 'foundation_lora_fp32.onnx')),
      FOUNDATION_MODEL_HASH: '0a49b325304bb4cf292e683929689d0457966be264f60bfc94d0072b614bf8e6',
      FOUNDATION_ENGINE_WASM_PATH: resolve(join(foundation, 'foundation_engine.wasm')),
      FOUNDATION_ENGINE_WASM_HASH: '77643d6e1176ab8744801cef93ccb844d0136ed32b8daa865d541f37d13292de',
    },
  });
  await once(worker, 'spawn');
  const deadline = Date.now() + 60_000;
  try {
    while (Date.now() < deadline && worker.exitCode === null) {
      const ready = await fetch(native, {signal: AbortSignal.timeout(1000)}).catch(() => null);
      if (ready) {
        await ready.body?.cancel();
        if (ready.status === 405 && worker.exitCode === null) {
          activePackage = packagePath;
          return;
        }
      }
      await delay(250);
    }
    throw Error('Official executor did not bind the local port');
  } catch (error) {
    await stopWorker();
    throw error;
  }
}

const routes = new Map();
const published = [];
for (const file of packages.map(value => resolve(value))) {
  const {server, packagePath, runnablePath} = createJudgmentHost(await readFile(file), nativePort,
    async (url, init) => {
      await ensureWorker(file);
      return fetch(url, init);
    });
  assert(!routes.has(packagePath), 'Expected distinct model packages');
  for (const path of [packagePath, runnablePath]) routes.set(path, server.listeners('request')[0]);
  published.push({package_path: packagePath, runnable_path: runnablePath});
}

let busy = false;
const server = createServer({requestTimeout: 20_000, headersTimeout: 10_000}, async (req, res) => {
  const handler = routes.get(req.url);
  if (!handler) {
    res.writeHead(404).end();
    return;
  }
  if (req.method !== 'POST' || !req.url.endsWith('/runnable')) return handler(req, res);
  if (busy) {
    res.writeHead(429, {'Retry-After': '60'}).end();
    return;
  }
  busy = true;
  try { await handler(req, res); } finally { busy = false; }
});

const portCheck = createServer();
portCheck.listen(nativePort, '127.0.0.1');
await once(portCheck, 'listening');
await new Promise(resolveClose => portCheck.close(resolveClose));
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, async () => {
    await stopWorker();
    server.closeAllConnections();
    server.close();
  });
}
server.listen(proxyPort, '127.0.0.1', () => console.log(JSON.stringify({published})));

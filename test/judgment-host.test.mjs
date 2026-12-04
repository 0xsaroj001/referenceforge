import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rmdir, unlink, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {keccak256} from 'ethers';
import {createJudgmentHost} from '../tools/serve-judgment-host.mjs';
import {verifyJudgmentHost} from '../tools/verify-judgment-host.mjs';

const metadata = {
  abi: 'lora-v1', format_version: '1', intent: 'SENTIMENT_ANALYSIS', class: 'judgment',
  foundation_hash: '1'.repeat(64), tokenizer_hash: '2'.repeat(64), max_tokens: '112',
};
const header = Buffer.from(JSON.stringify({__metadata__: metadata}));
const size = Buffer.alloc(8);
size.writeBigUInt64LE(BigInt(header.length));
const bytes = Buffer.concat([size, header, Buffer.alloc(4)]);
const publicOrigin = 'https://fixture.example';
const localExecutor = 'http://127.0.0.1:8080/';

function fakeExecutor(scoreOffset) {
  return async (_url, {body}) => {
    const {batch, ...identity} = JSON.parse(body);
    assert.equal(batch.length, 30);
    assert.equal(Math.max(...batch.map(item => item.tokens.length)), 112);
    return Response.json({
      ...identity,
      results: batch.map((_, index) => ({score: 0x3F800000 + index + scoreOffset})),
    });
  };
}

test('the scoped host serves the exact model and reproduces a 30-item batch', async () => {
  const {server, packagePath, runnablePath} = createJudgmentHost(bytes, 8080, fakeExecutor(0));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const loopback = 'http://127.0.0.1:' + server.address().port;
    const response = await verifyJudgmentHost(
      bytes, publicOrigin + packagePath, publicOrigin + runnablePath, localExecutor,
      (url, init) => url.protocol === 'https:' ? fetch(loopback + url.pathname, init) : fakeExecutor(0)(url, init),
    );
    assert.equal(response.batch_items, 30);
    const head = await fetch(loopback + packagePath, {method: 'HEAD'});
    assert.equal(head.headers.get('content-length'), String(bytes.length));
    assert.equal((await fetch(loopback + '/holdout.jsonl')).status, 404);
    assert.equal((await fetch(loopback + runnablePath)).status, 405);
    const invalid = await fetch(loopback + runnablePath, {method: 'POST', body: '{"request":{},"candidate":"{}"}'});
    assert.equal(invalid.status, 400);
  } finally {
    server.close();
  }
});

test('the release gate rejects a demo JSON download and mismatched public scores', async () => {
  const packageUrl = publicOrigin + '/adapter.safetensors';
  const runnableUrl = publicOrigin + '/runnable';
  await assert.rejects(verifyJudgmentHost(bytes, packageUrl, runnableUrl, localExecutor,
    () => Response.json({request: {}, candidate: '{}', evidence: {}})), /Public package bytes differ/);

  await assert.rejects(verifyJudgmentHost(bytes, packageUrl, runnableUrl, localExecutor,
    (url, init) => url.href === packageUrl ? new Response(bytes) :
      fakeExecutor(Number(url.href === runnableUrl))(url, init)), /Public score bits differ/);
});

test('a staging listener keeps both published paths when adding a new package', {timeout: 20_000}, async () => {
  const sockets = [createServer(), createServer()];
  await Promise.all(sockets.map(socket => new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))));
  const [proxyPort, nativePort] = sockets.map(socket => socket.address().port);
  await Promise.all(sockets.map(socket => new Promise(resolve => socket.close(resolve))));

  const directory = await mkdtemp(join(tmpdir(), 'referenceforge-judgment-'));
  const path = index => join(directory, `${index}.safetensors`);
  const firstQa = { ...metadata, intent: 'QUESTION_ANSWERING' };
  function fixture(annotations, marker) {
    const header = Buffer.from(JSON.stringify({__metadata__: annotations}));
    const prefix = Buffer.alloc(8);
    prefix.writeBigUInt64LE(BigInt(header.length));
    return Buffer.concat([prefix, header, Buffer.from([marker])]);
  }
  const packages = [fixture(firstQa, 1), bytes, fixture(firstQa, 2)];
  let child;
  try {
    await Promise.all(packages.map((value, index) => writeFile(path(index), value)));
    const launcher = fileURLToPath(new URL('../tools/serve-judgment-pair.mjs', import.meta.url));
    child = spawn(process.execPath, [launcher, process.execPath, directory, ...packages.map((_, index) => path(index))], {
      env: {...process.env, REFERENCEFORGE_JUDGMENT_PROXY_PORT: String(proxyPort),
        REFERENCEFORGE_JUDGMENT_EXECUTOR_PORT: String(nativePort)},
      stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
    });
    const output = createInterface({input: child.stdout});
    const [line] = await once(output, 'line', {signal: AbortSignal.timeout(10_000)});
    const {published} = JSON.parse(line);
    assert.equal(published.length, 3);
    const endpoint = 'http://127.0.0.1:' + proxyPort;
    for (const [index, {package_path, runnable_path}] of published.entries()) {
      const intent = index === 1 ? metadata.intent : firstQa.intent;
      const digest = keccak256(packages[index]).slice(2);
      assert.equal(package_path, `/${intent}/${digest}/adapter.safetensors`);
      assert.equal(runnable_path, `/${intent}/${digest}/runnable`);
      const response = await fetch(endpoint + package_path, {signal: AbortSignal.timeout(2_000)});
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), packages[index]);
    }
  } finally {
    if (child?.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    await Promise.all(packages.map((_, index) => unlink(path(index))));
    await rmdir(directory);
  }
});

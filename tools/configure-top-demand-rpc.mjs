import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { checkKey, validateAlchemyKey } from './configure-alchemy.mjs';
import { hiddenKey } from './register-miner.mjs';

const root = resolve(import.meta.dirname, '..');
const cli = resolve(root, 'node_modules/wrangler/bin/wrangler.js');
const profile = 'referenceforge-saroj-release';
const directory = resolve(root, 'reports/top-demand-owner');
await mkdir(directory, { recursive: true });
const identityConfig = resolve(directory, 'identity.wrangler.json');
await writeFile(identityConfig, JSON.stringify({ name: 'referenceforge-ready', account_id: 'e1dcbb668b638708714fa7dc660b34b5' }));
const activated = spawnSync(process.execPath, [cli, 'auth', 'activate', profile, directory], { cwd: root, windowsHide: true, encoding: 'utf8' });
assert.equal(activated.status, 0, 'The Saroj release profile must be authorized first.');
const readback = spawnSync(process.execPath, [cli, 'whoami', '--json', '--config', identityConfig], { cwd: root, windowsHide: true, encoding: 'utf8' });
assert.equal(readback.status, 0, 'Could not verify the signed-in Cloudflare identity.');
const identity = JSON.parse(readback.stdout);
assert.equal(identity.email, 'sarojyadav123001@gmail.com');
assert(identity.accounts.some(account => account.id === 'e1dcbb668b638708714fa7dc660b34b5'));
assert(process.stdin.isTTY && process.stdout.isTTY, 'Run this helper in your own interactive terminal.');
console.log('This configures a free Alchemy app on the ReferenceForge candidate Worker in Saroj’s account.');
console.log('The key is checked on Base and Base Sepolia, then stored as the ALCHEMY_API_KEY Worker secret.');
const prompt = createInterface({ input: process.stdin, output: process.stdout });
let approved;
try { approved = await prompt.question('Confirm the Alchemy app is on its free plan by typing FREE: ') === 'FREE'; }
finally { prompt.close(); }
if (approved) {
  let key = await hiddenKey(process.stdin, process.stdout, { label: 'Alchemy APP API key (hidden): ', maxLength: 128 });
  try {
    key = validateAlchemyKey(key.trim());
    await checkKey(key);
    await new Promise((done, reject) => {
      const child = spawn(process.execPath, [cli, 'secret', 'put', 'ALCHEMY_API_KEY', '--config',
        resolve(root, 'deploy/top-demand.wrangler.jsonc'), '--profile', profile], {
        cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
      });
      child.stdout.resume();
      child.stderr.resume();
      child.stdin.on('error', () => {});
      child.on('error', () => reject(new Error('Cloudflare secret upload could not start.')));
      child.on('close', code => code === 0 ? done() : reject(new Error('Cloudflare did not confirm the secret upload.')));
      child.stdin.end(key + '\n');
    });
    console.log('RPC key configured. Rerun the hosted acceptance checks.');
  } finally {
    key = '';
  }
}

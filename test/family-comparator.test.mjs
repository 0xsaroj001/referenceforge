import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {keccak256} from 'ethers';
import {families} from '../evaluator-v2/deterministic-family-plan.mjs';
import {createFamilyComparator} from '../src/family-comparator.mjs';
import {referenceScore, referenceVectors, wireBatch, wireResult} from '../tools/lib/family-comparator-reference.mjs';
const vectors = referenceVectors();
const hashes = new Set();
for (const item of families) {
  const folder = `dist/three-evaluators/${item.family}`;
  const bytes = await readFile(`${folder}/public/${item.family}.wasm`);
  const identity = JSON.parse(await readFile(`${folder}/identity.json`, 'utf8'));
  const module = await WebAssembly.compile(bytes);
  const app = createFamilyComparator(module, identity);
  const request = (body, init = {}) => app.fetch(new Request('https://local.test/run', {method: 'POST', headers: {'content-type':'application/json'}, body, ...init}));
  test(item.family + ' binds a distinct artifact and rejects an artifact from another family', () => {
    assert.equal(identity.artifact_sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(identity.artifact_keccak256, keccak256(bytes));
    assert(!hashes.has(identity.artifact_keccak256)); hashes.add(identity.artifact_keccak256);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    assert.deepEqual(WebAssembly.Module.exports(module).map(x=>x.name).sort(), ['imw_alloc','imw_free','imw_score_deterministic','memory','referenceforge_family_id']);
    assert.throws(()=>createFamilyComparator(module, {...identity, family_id:item.id+1}), /FAMILY_ARTIFACT_MISMATCH/);
    assert.throws(()=>createFamilyComparator(module, {...identity, family:'WEATHER_CHECK'}), /FAMILY_ARTIFACT_MISMATCH/);
  });
  test(item.family + ' matches 868 integer vectors twice and its domain fixtures', () => {
    const wasm = new WebAssembly.Instance(module).exports, p=wasm.imw_alloc(16), view=new DataView(wasm.memory.buffer);
    assert.equal(vectors.length, 868);
    for (const [t,m,c,b] of vectors) {
      view.setBigInt64(p,c,true); view.setBigInt64(p+8,b,true);
      for (let n=0;n<2;n++) assert.equal(wasm.imw_score_deterministic(t,m,p), referenceScore(t,m,c,b));
    }
    for (const [t,m,expected] of item.cases) {
      view.setBigInt64(p,0n,true); view.setBigInt64(p+8,0n,true);
      assert.equal(wasm.imw_score_deterministic(t,m,p), BigInt(expected));
    }
    wasm.imw_free(p,16);
  });
  test(item.family + ' bounds allocations, zeroizes released slots, refuses invalid pointers and bounds memory', () => {
    const w=new WebAssembly.Instance(module).exports, pointers=Array.from({length:32},()=>w.imw_alloc(16));
    assert(pointers.every(p=>p>0)); assert.equal(new Set(pointers).size,32); assert.equal(w.imw_alloc(16),0);
    for (let i=0;i<32;i++){const v=new DataView(w.memory.buffer);v.setBigInt64(pointers[i],1n,true);v.setBigInt64(pointers[i]+8,BigInt(i+1),true);}
    for (let i=0;i<32;i++) assert.equal(w.imw_score_deterministic(100n,102n,pointers[i]),10000n*BigInt(i)/BigInt(i+1));
    for(const p of [0,-1,pointers[0]+1,pointers[0]+8,2147483647]){w.imw_free(p,16);assert.equal(w.imw_score_deterministic(1n,1n,p),-1n);}
    for(const size of [-1,0,8,17]){assert.equal(w.imw_alloc(size),0);w.imw_free(pointers[0],size);}
    for(const p of pointers){w.imw_free(p,16);assert(new Uint8Array(w.memory.buffer,p,16).every(x=>x===0));assert.equal(w.imw_score_deterministic(1n,1n,p),-1n);}
    assert.equal(w.imw_alloc(16),pointers[0]);
    w.memory.grow(32-w.memory.buffer.byteLength/65536);assert.throws(()=>w.memory.grow(1),RangeError);
  });
  test(item.family + ' executor preserves exact int64 wire values and concurrent request isolation', async () => {
    for(let start=0;start<vectors.length;start+=100){const rows=vectors.slice(start,start+100);const r=await request(wireBatch(rows));assert.equal(r.status,200);assert.deepEqual(await r.json(),wireResult(rows));}
    const scores=await Promise.all([1n,10n,100n].map(t=>request(wireBatch([[100n,105n,1n,t]])).then(r=>r.json())));
    assert.deepEqual(scores.map(x=>x.results[0].score),[0,7500,9750]);
    const health=await (await app.fetch(new Request('https://local.test/health'))).json();assert.equal(health.family,item.family);assert.equal(health.network_admission_verified,false);
  });
  test(item.family + ' executor rejects malformed, oversized and unsupported requests', async () => {
    for(const body of ['{"batch":[],"batch":[]}','{"batch":[]}','{"batch":[1e3]}','not JSON']) assert.equal((await request(body)).status,400);
    assert.equal((await request(' '.repeat(1048577))).status,413);
    assert.equal((await request('{}',{headers:{'content-type':'text/plain'}})).status,415);
    assert.equal((await app.fetch(new Request('https://local.test/run'))).status,405);
    assert.equal((await app.fetch(new Request('https://local.test/.env'))).status,404);
  });
}

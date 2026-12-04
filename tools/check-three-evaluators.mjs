// Local workerd checks for the exact deployment bundles. No authentication/deployment.
import assert from 'node:assert/strict';
import {readFile, writeFile, readdir, mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {Miniflare} from 'miniflare';
import {families} from '../evaluator-v2/deterministic-family-plan.mjs';
import {referenceVectors, wireBatch, wireResult} from './lib/family-comparator-reference.mjs';
process.chdir(resolve(import.meta.dirname, '..'));
assert.equal(process.argv.length, 2);
const root = 'dist/three-evaluators', sha = b=>createHash('sha256').update(b).digest('hex');
const report = {checked_at: new Date().toISOString(), pass:false, network_calls:0, results:[]};
const vectors = referenceVectors();
await mkdir('reports/three-evaluators-local', {recursive:true});
try {
  for (const item of families) {
    const dir=resolve(root,item.family), bundle=resolve(root,'bundles',item.family);
    const identity=JSON.parse(await readFile(`${dir}/identity.json`,'utf8'));
    const config=JSON.parse(await readFile(`${dir}/wrangler.jsonc`,'utf8'));
    const dry=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','deploy','--config',`${dir}/wrangler.jsonc`,'--dry-run','--minify','--outdir',bundle],
      {encoding:'utf8',windowsHide:true,env:{...process.env,WRANGLER_SEND_METRICS:'false',CI:'1'}});
    await writeFile(`reports/three-evaluators-local/${item.family}-dry-run.txt`,dry.stdout+dry.stderr);
    assert.equal(dry.status,0,dry.error?.message??dry.stderr);
    const files=await readdir(bundle), names=files.filter(x=>x.endsWith('.wasm'));assert.equal(names.length,1);
    const bytes=await readFile(`${bundle}/${names[0]}`), code=await readFile(`${bundle}/worker.js`,'utf8');
    assert.equal(sha(bytes),identity.artifact_sha256);
    const map=JSON.parse(await readFile(`${bundle}/worker.js.map`,'utf8'));
    const allowed=['worker.mjs','identity.json','src/comparator-runnable.mjs','src/family-comparator.mjs'].map(p=>resolve(dir,p)).sort();
    assert.deepEqual(map.sources.map(p=>resolve(bundle,p)).sort(),allowed);
    for(let i=0;i<map.sources.length;i++) assert.equal(map.sourcesContent[i],await readFile(resolve(bundle,map.sources[i]),'utf8'));
    assert.deepEqual(await readdir(`${dir}/public`),[`${item.family}.wasm`]);
    let worker;
    try {
      // Runtime-only probe wrapper; never written into the deployment bundle.
      const probe=`import app from './worker.js';
export default {async fetch(request,env){if(new URL(request.url).pathname!=='/__local_lifecycle_probe')return app.fetch(request,env);
const controllers=Array.from({length:8},()=>new AbortController());
const pending=controllers.map(c=>app.fetch(new Request('http://local.test/run',{method:'POST',headers:{'content-type':'application/json'},signal:c.signal,body:new ReadableStream({cancel(){return new Promise(()=>{});}})}),env));
const extra=await app.fetch(new Request('http://local.test/run',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),env);
controllers.forEach(c=>c.abort());const cancelled=await Promise.all(pending);
const restored=await app.fetch(new Request('http://local.test/run',{method:'POST',headers:{'content-type':'application/json'},body:'{"batch":[{"ground_truth_value":1,"miner_value":1,"spec":[0,0]}]}'}),env);
return Response.json({overload:extra.status,aborted:cancelled.map(r=>r.status),restored:restored.status});}};`;
      worker=new Miniflare({workers:[{config:{name:'local-'+item.slug,compatibilityDate:config.compatibility_date,
        manifest:{mainModule:'probe.mjs',modules:{'probe.mjs':{type:'esm',contents:probe},'worker.js':{type:'esm',contents:code},[names[0]]:{type:'wasm',contents:bytes}}},
        env:{ASSETS:{type:'assets'}},assets:{directory:resolve(dir,'public'),runWorkerFirst:true,hasUserWorker:true}}}]});
      const call=(path,init)=>worker.dispatchFetch('http://local.test'+path,init);
      const post=body=>call('/run',{method:'POST',headers:{'content-type':'application/json'},body});
      const health=await(await call('/health')).json();assert.equal(health.family,item.family);assert.equal(health.artifact_sha256,identity.artifact_sha256);
      assert.equal(health.max_inflight_requests,8);
      assert.deepEqual(await(await call('/__local_lifecycle_probe')).json(),{overload:503,aborted:Array(8).fill(408),restored:200});
      const downloaded=await call(`/${item.family}.wasm`);assert.equal(downloaded.status,200);assert.equal(sha(Buffer.from(await downloaded.arrayBuffer())),identity.artifact_sha256);
      assert.equal((await call(`/${item.family}.wasm`,{method:'HEAD'})).status,200);
      for(let i=0;i<vectors.length;i+=100){const batch=vectors.slice(i,i+100);for(let pass=0;pass<2;pass++){const r=await post(wireBatch(batch));assert.equal(r.status,200);assert.deepEqual(await r.json(),wireResult(batch));}}
      const domain=item.cases.map(([t,m])=>[t,m,0n,0n]);assert.deepEqual(await(await post(wireBatch(domain))).json(),{results:item.cases.map(([, ,score])=>({score}))});
      const concurrent=await Promise.all([1n,10n,100n].map(t=>post(wireBatch([[100n,105n,1n,t]])).then(r=>r.json())));
      assert.deepEqual(concurrent.map(x=>x.results[0].score),[0,7500,9750]);
      assert.equal((await post('{"batch":[],"batch":[]}')).status,400);
      assert.equal((await post('{"batch":[1.2]}')).status,400);
      const invalid=await(await post('{"batch":[{"ground_truth_value":9223372036854775808,"miner_value":1,"spec":[0,0]}]}')).json();
      assert.deepEqual(invalid,{results:[{error:'INVALID_COMPARATOR_INPUT'}]});
      const stream=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(' '.repeat(1048577)));c.close();}});
      assert.equal((await call('/run',{method:'POST',headers:{'content-type':'application/json'},body:stream,duplex:'half'})).status,413);
      assert.equal((await call('/run')).status,405);
      for(const path of ['/identity.json','/wrangler.jsonc','/source/lib.rs','/.env','/WEATHER_CHECK.wasm'])assert.equal((await call(path)).status,404);
      report.results.push({family:item.family,pass:true,sha256:sha(bytes),keccak256:identity.artifact_keccak256,
        vectors:vectors.length,repeated_passes:2,domain_fixtures:domain.length,concurrency_pass:true,
        malformed_and_size_limits_pass:true,source_boundary_pass:true,abort_and_capacity_recovery_pass:true,bundle_sha256:sha(code),compatibility_date:config.compatibility_date,
        package_inputs:Object.fromEntries(await Promise.all(['worker.mjs','wrangler.jsonc','identity.json','BUILD.json','examples.json',
          `public/${item.family}.wasm`,'source/lib.rs','source/Cargo.toml','source/Cargo.lock','src/comparator-runnable.mjs','src/family-comparator.mjs']
          .map(async file=>[file,sha(await readFile(resolve(dir,file)))])))});
    } finally {await worker?.dispose();}
  }
  report.pass=true;
} catch(error){report.error=error.stack;process.exitCode=1;}
await writeFile('reports/three-evaluators-local/runtime.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));

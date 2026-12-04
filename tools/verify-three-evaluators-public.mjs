// Anonymous verification only. Emits submission URLs only after all families pass.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {keccak256} from 'ethers';
import {families} from '../evaluator-v2/deterministic-family-plan.mjs';
import {wireBatch,wireResult,referenceVectors} from './lib/family-comparator-reference.mjs';
process.chdir(resolve(import.meta.dirname,'..'));
assert.equal(process.argv.length,2);
const sha=b=>createHash('sha256').update(b).digest('hex');
const results=[], vectors=referenceVectors();
async function get(url,init={}){const r=await fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(20000)});assert.equal(r.status,200,'Public check failed: '+url);return r;}
for(const family of families){
  const expected=JSON.parse(await readFile(`dist/three-evaluators/${family.family}/identity.json`,'utf8'));
  const origin=`https://referenceforge-${family.slug}.sarojyadav123001.workers.dev`;
  const bytes=Buffer.from(await(await get(`${origin}/${family.family}.wasm`)).arrayBuffer());
  assert.equal(sha(bytes),expected.artifact_sha256);assert.equal(keccak256(bytes),expected.artifact_keccak256);
  const h=await(await get(origin+'/health')).json();
  for(const key of ['family','family_id','artifact_sha256','artifact_keccak256'])assert.equal(h[key],expected[key]);
  for(let i=0;i<vectors.length;i+=100){const batch=vectors.slice(i,i+100);for(let repeat=0;repeat<2;repeat++){
    const r=await get(origin+'/run',{method:'POST',headers:{'content-type':'application/json'},body:wireBatch(batch)});assert.deepEqual(await r.json(),wireResult(batch));}}
  const live=await(await get('https://devnode.telegraphprotocol.com/api/wasm?intent='+family.family+'&resolve='+family.family)).json();
  assert.equal(live.resolve.class,'deterministic','Family class changed; stop before registration');
  const own=(live.intents[family.family]?.entries??[]).filter(x=>x.author_address?.toLowerCase()==='0xfec66e0f5c64296ff190edced88c781eeedfd9d3');
  assert(!own.some(x=>x.wasm_hash?.replace(/^0x/,'')===expected.artifact_keccak256.slice(2)&&x.activation_status!=='deregistered'), 'Matching owner registration already exists; do not register it again');
  results.push({intent:family.family,wasm_url:`${origin}/${family.family}.wasm`,runnable_url:origin+'/run',keccak256:expected.artifact_keccak256,
    fee_address:'0xfec66e0f5c64296ff190edced88c781eeedfd9d3',network:'Ethereum Sepolia',public_verification:true,network_admission_verified:false});
}
await mkdir('reports/three-evaluators-local',{recursive:true});
const report={checked_at:new Date().toISOString(),results};
const file='reports/three-evaluators-local/public-verified-'+Date.now()+'.json';
await writeFile(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({...report,report:file},null,2));

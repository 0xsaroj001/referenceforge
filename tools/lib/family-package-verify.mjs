import assert from 'node:assert/strict';
import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,relative,sep} from 'node:path';
import {serve} from './serve.mjs';
import {referenceVectors,wireBatch,wireResult} from './reference.mjs';
const root=import.meta.dirname, hash=b=>createHash('sha256').update(b).digest('hex');
const manifest=JSON.parse(await readFile(resolve(root,'manifest.json'),'utf8'));
const identity=JSON.parse(await readFile(resolve(root,'identity.json'),'utf8'));
async function inventory(dir){const out=[];for(const name of await readdir(dir)){const path=resolve(dir,name),s=await lstat(path);assert(!s.isSymbolicLink());if(s.isDirectory())out.push(...await inventory(path));else{assert(s.isFile());out.push(relative(root,path).split(sep).join('/'));}}return out;}
assert.deepEqual((await inventory(root)).sort(),['manifest.json',...Object.keys(manifest.files)].sort());
for(const [file,expected]of Object.entries(manifest.files)){assert(!file.startsWith('/')&&!file.includes('..')&&!file.includes('\\'));const bytes=await readFile(resolve(root,file));assert.equal(hash(bytes),expected,'Package file changed: '+file);}
const {server,origin}=await serve();
try{
  const health=await(await fetch(origin+'/health')).json();assert.equal(health.family,identity.family);
  const artifact=await fetch(origin+'/'+identity.family+'.wasm');assert.equal(artifact.status,200);assert.equal(hash(Buffer.from(await artifact.arrayBuffer())),identity.artifact_sha256);
  const rows=referenceVectors();
  for(let start=0;start<rows.length;start+=100){const batch=rows.slice(start,start+100);for(let repeat=0;repeat<2;repeat++){
    const r=await fetch(origin+'/run',{method:'POST',headers:{'content-type':'application/json'},body:wireBatch(batch)});assert.equal(r.status,200);assert.deepEqual(await r.json(),wireResult(batch));}}
  const domain=JSON.parse(await readFile(resolve(root,'examples.json'),'utf8'));
  const r=await fetch(origin+'/run',{method:'POST',headers:{'content-type':'application/json'},body:domain.request});assert.deepEqual(await r.json(),domain.response);
  console.log(JSON.stringify({family:identity.family,pass:true,actual_http:true,numeric_cases:rows.length,repeated_passes:2,domain_cases:domain.response.results.length,external_network_calls:0}));
}finally{await new Promise(done=>server.close(done));}

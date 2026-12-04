// Execute only the pinned, reviewed MIT official answer key as a local oracle.
// No competitor source or hidden validator data is used or distributed.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {families} from '../evaluator-v2/deterministic-family-plan.mjs';
import {referenceVectors} from './lib/family-comparator-reference.mjs';
process.chdir(resolve(import.meta.dirname,'..'));
const root='reports/three-evaluators-review-2026-11-19';
const revision='1ed063e2f0066cfaf0e124d66ec6a17b7a6121fd';
const sha=b=>createHash('sha256').update(b).digest('hex');
const source=await readFile(`${root}/reference.go`),license=await readFile(`${root}/LICENSE`);
assert.equal(sha(source),'26e9e139e690398ee751361a5bfde7c48f6d4465f83f8f6a488c2743511af017');
assert.equal(sha(license),'e20635bc37e1ec73cc962c20cf23b0043bfcf20d01dbcefb959238ebc2f8fde1');
const dir=resolve(root,'oracle');await mkdir(dir,{recursive:true});
await writeFile(`${dir}/reference.go`,source.toString().replace(/^package comparator/m,'package main'));
await writeFile(`${dir}/LICENSE`,license);
await writeFile(`${dir}/main.go`,`package main
import ("encoding/json"; "os"; "strconv")
const(CmpExact int64=0; CmpAbsTol int64=1; CmpRelTol int64=2; CmpPassFail int64=3)
func main(){var rows [][4]string;if err:=json.NewDecoder(os.Stdin).Decode(&rows);err!=nil{panic(err)};out:=make([]string,len(rows));for i,row:=range rows{var n [4]int64;for j,s:=range row{v,e:=strconv.ParseInt(s,10,64);if e!=nil{panic(e)};n[j]=v};out[i]=strconv.FormatInt(ReferenceScore(n[2],n[3],n[0],n[1]),10)};if err:=json.NewEncoder(os.Stdout).Encode(out);err!=nil{panic(err)}}
`);
const vectors=referenceVectors();
const run=spawnSync('go',['run','main.go','reference.go'],{cwd:dir,input:JSON.stringify(vectors.map(v=>v.map(String))),encoding:'utf8',timeout:60000,windowsHide:true,env:{...process.env,GOPROXY:'off',GOTOOLCHAIN:'local'}});
assert.equal(run.status,0,run.error?.message??run.stderr);
const expected=JSON.parse(run.stdout);assert.equal(expected.length,vectors.length);
const max=(1n<<63n)-1n,min=-(1n<<63n);
const report={checked_at:new Date().toISOString(),official_revision:revision,official_source_sha256:sha(source),license:'MIT',
  scope:'Published official source comparison, not a deployed-node admission result. Zero truth and unsafe signed-overflow inputs are separate explicit refusals.',families:[]};
for(const family of families){
  const bytes=await readFile(`dist/three-evaluators/${family.family}/public/${family.family}.wasm`);
  const w=new WebAssembly.Instance(await WebAssembly.compile(bytes)).exports,p=w.imw_alloc(16),view=new DataView(w.memory.buffer);
  let matches=0,refusals=0;const differences=[];
  for(let i=0;i<vectors.length;i++){
    const[t,m,c,b]=vectors[i],kind=BigInt.asIntN(32,c),delta=m-t;
    const supported=t!==0n&&(![1n,2n].includes(kind)||(delta>=-max&&delta<=max&&!(kind===2n&&t===min)));
    view.setBigInt64(p,c,true);view.setBigInt64(p+8,b,true);
    const actual=w.imw_score_deterministic(t,m,p);
    if(!supported){assert.equal(actual,-1n);refusals++;continue;}
    if(actual===BigInt(expected[i]))matches++;else differences.push({input:vectors[i].map(String),actual:String(actual),official:expected[i]});
  }
  w.imw_free(p,16);report.families.push({family:family.family,sha256:sha(bytes),tested:vectors.length,official_matches:matches,explicit_refusals:refusals,mismatches:differences.length,examples:differences.slice(0,4)});
}
report.pass=report.families.every(f=>f.mismatches===0);
await writeFile(`${root}/official-differential.json`,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));if(!report.pass)process.exitCode=1;

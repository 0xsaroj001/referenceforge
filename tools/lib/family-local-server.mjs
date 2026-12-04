import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createFamilyComparator} from './src/family-comparator.mjs';

export async function serve(port = 0) {
  const identity=JSON.parse(await readFile(new URL('./identity.json',import.meta.url),'utf8'));
  const bytes=await readFile(new URL(`./public/${identity.family}.wasm`,import.meta.url));
  const app=createFamilyComparator(await WebAssembly.compile(bytes),identity);
  const server=createServer(async(req,res)=>{
    try {
      const url=new URL(req.url,'http://127.0.0.1');let response;
      if(url.pathname===`/${identity.family}.wasm`&&['GET','HEAD'].includes(req.method)){
        response=new Response(req.method==='HEAD'?null:bytes,{headers:{'content-type':'application/wasm','cache-control':'no-store'}});
      } else {
        const options={method:req.method,headers:req.headers};
        if(!['GET','HEAD'].includes(req.method)){options.body=Readable.toWeb(req);options.duplex='half';}
        response=await app.fetch(new Request(url,options));
      }
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch{res.writeHead(500,{'content-type':'application/json'});res.end('{"error":"LOCAL_SERVER_ERROR"}');}
  });
  await new Promise((done,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',done);});
  return {server,origin:`http://127.0.0.1:${server.address().port}`};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const port=Number(process.argv[2]??8811);
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('Usage: node serve.mjs [port]');
  const {origin}=await serve(port);console.log(`Local only: ${origin}/health ; scorer: ${origin}/run`);
}

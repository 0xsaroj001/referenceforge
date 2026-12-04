"""Build three allowlisted local ZIPs; never upload or copy private material."""
from pathlib import Path
import hashlib,json,zipfile

ROOT=Path(__file__).resolve().parents[1]
BASE=ROOT/'dist/three-evaluators'
FAMILIES=['CRYPTO_PRICE','CURRENCY_EXCHANGE','SSL_VERIFICATION']
def digest(b): return hashlib.sha256(b).hexdigest()
def main():
    runtime=json.loads((ROOT/'reports/three-evaluators-local/runtime.json').read_text())
    assert runtime['pass'] and len(runtime['results'])==3
    out=ROOT/'reports/three-evaluators-local/packages';out.mkdir(parents=True,exist_ok=True)
    artifacts=[]
    for family in FAMILIES:
        folder=BASE/family
        names=['worker.mjs','wrangler.jsonc','identity.json','BUILD.json',f'public/{family}.wasm',
               'source/lib.rs','source/Cargo.toml','source/Cargo.lock','src/comparator-runnable.mjs','src/family-comparator.mjs']
        files={name:(folder/name).read_bytes() for name in names}
        identity=json.loads(files['identity.json'])
        row=next(x for x in runtime['results'] if x['family']==family)
        assert row['sha256']==digest(files[f'public/{family}.wasm'])==identity['artifact_sha256']
        for name,data in files.items():
            assert row['package_inputs'][name]==digest(data), 'Untested package input changed: '+name
        for src,dest in [('tools/lib/family-local-server.mjs','serve.mjs'),('tools/lib/family-package-verify.mjs','verify.mjs'),
                         ('tools/lib/family-comparator-reference.mjs','reference.mjs'),('docs/THREE_EVALUATORS_LOCAL.md','README.md')]:
            files[dest]=(ROOT/src).read_bytes()
        files['examples.json']=(folder/'examples.json').read_bytes()
        assert row['package_inputs']['examples.json']==digest(files['examples.json'])
        files['manifest.json']=(json.dumps({'family':family,'release_date':'2026-11-19','status':'local_tested_not_deployed',
             'files':{name:digest(data) for name,data in sorted(files.items())}},indent=2)+'\n').encode()
        archive=out/(family+'.zip')
        with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED) as z:
            for name,data in sorted(files.items()):
                info=zipfile.ZipInfo(name,(2026,11,19,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o100644<<16;z.writestr(info,data)
        artifacts.append({'family':family,'zip':str(archive.relative_to(ROOT)).replace('\\','/'),'zip_sha256':digest(archive.read_bytes()),
                          'wasm_sha256':identity['artifact_sha256'],'wasm_keccak256':identity['artifact_keccak256'],'bytes':archive.stat().st_size})
    (out/'SHA256SUMS.txt').write_text(''.join(f"{a['zip_sha256']}  {a['family']}.zip\n" for a in artifacts),encoding='utf-8')
    (out/'release.json').write_text(json.dumps({'release_date':'2026-11-19','status':'local_tested_not_deployed','artifacts':artifacts},indent=2)+'\n',encoding='utf-8')
    print(json.dumps(artifacts,indent=2))
if __name__=='__main__':main()

"""Read-only alias/source provenance audit. Does not link, install or execute Metro."""
import hashlib,json,os,re
from pathlib import Path
owner=Path(__file__).resolve().parents[5];stage=owner/'.dev/native-browser-menu-static';here=Path(__file__).resolve().parent
prepared=here.parent/'prepared';old=json.loads((prepared/'runtime-inputs.json').read_text())
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def save(name,value):(here/name).write_text(json.dumps(value,indent=2)+'\n')
assert sha(prepared/'runtime-inputs.json')=='779898eaa85f58a9be8d0bc0dce6e5338a8142da88ba791e962453fc4f4039e5'
for row in old:
 p=Path(row['path'])
 assert (p.is_symlink() and os.readlink(p)==row['target']) if row.get('kind')=='link' else sha(p)==row['sha256'],str(p)
plan=json.loads((owner/'docs/qa-evidence/native-next/test-integration/static-environment/admission.json').read_text())
packages=[];additional=[]
for name in ['react','react-dom']:
 local=stage/'packages/app/node_modules'/name;root=stage/'node_modules'/name
 assert not local.exists() and not local.is_symlink(),str(local)
 real=root.resolve();metadata=json.loads((real/'package.json').read_text());qualified=plan['toolchainMetadata'][name]
 assert sha(real/'package.json')==qualified['packageSha256']
 entries=[]
 for file in sorted(real.rglob('*')):
  if file.is_file():
   row={'path':str(file),'sha256':sha(file),'bytes':file.stat().st_size}
   additional.append({'path':str(file),'sha256':row['sha256']});entries.append(row)
 target='../../../node_modules/'+name
 additional.append({'path':str(local),'kind':'link','target':target})
 packages.append({'package':name,'version':metadata['version'],'license':metadata.get('license'),'qualifiedPackageSha256':qualified['packageSha256'],'immutableRoot':str(real),'existingStagedRootLink':str(root),'proposedAppLink':str(local),'proposedLinkTarget':target,'fileCount':len(entries),'bytes':sum(e['bytes'] for e in entries),'fileHashes':entries})
save('immutable-packages.json',packages)
config=stage/'packages/app/metro.config.cjs';source=config.read_text()
expected={'react':'react','react-dom':'react-dom','react/jsx-runtime':'react/jsx-runtime','react/jsx-dev-runtime':'react/jsx-dev-runtime'}
for key,value in expected.items():assert f'path.join(appNodeModulesRoot, "{value}")' in source
aliases=[]
for key,relative in expected.items():
 requested=stage/'packages/app/node_modules'/relative
 actual=stage/'node_modules'/relative
 if key.startswith('react/jsx-'):actual=Path(str(actual)+'.js')
 assert actual.exists()
 aliases.append({'name':key,'configuredPath':str(requested),'configuredExistsBefore':requested.exists(),'proposedResolvedPath':str(actual.resolve()),'existsAfterProposedLinkBySourceProof':True,'resolvedFileSha256':sha(actual) if actual.is_file() else None})
links=json.loads((owner/'.dev/native-browser-menu-static-evidence/dependency-links.json').read_text());audited=[]
for row in links:
 p=stage/row['path'];assert p.is_symlink() and os.readlink(p)==row['target']
 if '/node_modules/@getpaseo/' in '/'+row['path']:
  assert p.resolve().is_relative_to(stage),str(p)
  audited.append({'path':row['path'],'resolved':str(p.resolve())})
for name,relative in plan['workspaceAliases'].items():assert (stage/'node_modules'/name).resolve()==stage/relative
watchRoots=[str((stage/'node_modules/expo').resolve().parent),str((stage/'packages/app/node_modules/expo-clipboard').resolve().parent),str((stage/'node_modules/react-native-draggable-flatlist').resolve())]
assert all(str(Path(p['immutableRoot'])).startswith(watchRoots[0]+'/') for p in packages)
byPath={row['path']:row for row in old}
for row in additional:
 if row['path'] in byPath:assert byPath[row['path']]==row
 byPath[row['path']]=row
proposed=list(byPath.values());save('runtime-inputs-proposed.json',proposed)
metadata={'status':'SOURCE/PROVENANCE PLAN ONLY; no links applied or runtime launched','existingInputCount':len(old),'existingInputSha256':sha(prepared/'runtime-inputs.json'),'proposedInputCount':len(proposed),'proposedInputSha256':sha(here/'runtime-inputs-proposed.json'),'linkOnlyEnvironmentCorrection':[{'path':p['proposedAppLink'],'target':p['proposedLinkTarget'],'immutableRealTarget':p['immutableRoot']} for p in packages],'configSha256':sha(config),'explicitExtraNodeModules':aliases,'reusedWatchRoots':watchRoots,'workspaceAliasesExpected':len(plan['workspaceAliases']),'localWorkspaceLinkCountAudited':len(audited),'allWorkspaceAliasesLocal':True,'workspaceLinks':audited,'duplicateReactPolicy':'Both existing root and proposed app aliases resolve to exactly one qualified React19.1.0 tree and one ReactDOM19.1.0 tree; no second payload or alternate version. No symlink is created by this plan.','configAndCodeChanges':0,'dependencyPayloadCopiedBytes':0,'installRequired':False,'producerRebuildRequired':False,'cachePolicy':'Fresh future label/profile/TMP/Metro/npm caches; no copying or reuse of prior deleted runtime caches. Staged .expo contains README and generated router declarations only; earlier outputs remain fixed and accounted as source baseline.','preservedImmutablePackets':['original11616-input manifest779898...','fixture6200...','wrapper00828...','menu13v7 84864...','desktopowner e725...'],'readOnlyResolveScope':'Literal Metro override path inventory plus realpath/file existence/content proof; no Metro resolver/bundle runtime executed. Existing code selects these exact app-local paths for reused inputs.','nextAdmission':{'permission':'Separate coordinator grant required','applyOnly':'Add two admitted local symlinks after verifying absent targets; preserve original manifest then install proposed input manifest at existing wrapper path. Verify all existing11616 plus added immutable package payload/link entries before/after. Product/menu/fixtures/wrapper unchanged.','command':['taskset','-c','0,1','env','TSX_DISABLE_CACHE=1','node','--import',str(stage/'node_modules/tsx/dist/loader.mjs'),str(prepared/'runner-source.ts'),'menu-alias-closure'],'sandboxPermissions':'require_escalated for already demonstrated spawnSync/localIPC/private-display sandbox boundary','limits':'ONE300s program,CPU0/1,oneworker,retries0,125bundle90UI25stage,384MiBhard350stop incremental,8PNG64MiB/log4MiB; first failure stop/no replay.','resourcesAdded':{'aliasCount':2,'payloadCopies':0,'sourceBytesChanged':0,'readOnlyPackageBytesHashed':sum(p['bytes'] for p in packages)},'acceptanceUnchanged':True}}
save('admission.json',metadata)
print(json.dumps({k:metadata[k] for k in ['status','existingInputCount','proposedInputCount','proposedInputSha256','workspaceAliasesExpected','localWorkspaceLinkCountAudited','configAndCodeChanges']}))

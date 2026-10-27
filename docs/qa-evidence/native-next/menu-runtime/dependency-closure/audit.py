"""Bounded metadata audit of prepared dependency leaves, not a Metro bundle/test."""
import hashlib,json,os,time
from pathlib import Path
owner=Path(__file__).resolve().parents[5];stage=owner/'.dev/native-browser-menu-static';here=Path(__file__).resolve().parent
start=time.monotonic();metadata={};roots={};edges=[];missing=[]
def read(root):
 root=root.resolve()
 if root in metadata:return metadata[root]
 try:value=json.loads((root/'package.json').read_text())
 except (FileNotFoundError,NotADirectoryError,json.JSONDecodeError):return None
 metadata[root]=value;return value
for folder in [stage/'node_modules',*stage.glob('packages/*/node_modules'),stage/'plugins/node_modules']:
 if not folder.is_dir():continue
 for p in folder.iterdir():
  if p.name.startswith('.'):continue
  leaves=list(p.iterdir()) if p.name.startswith('@') and p.is_dir() else [p]
  for leaf in leaves:
   if leaf.is_dir() and not leaf.resolve().is_relative_to(stage) and read(leaf):roots.setdefault(leaf.resolve(),[]).append(str(leaf))
def nearest(root,name):
 for ancestor in [root,*root.parents]:
  if ancestor.name=='node_modules':continue
  candidate=ancestor/'node_modules'/name
  if (candidate/'package.json').is_file():return candidate.resolve()
 return None
def flattened(name):
 for prefix in [stage/'packages/app/node_modules',stage/'node_modules']:
  p=prefix/name
  if (p/'package.json').is_file():return p.resolve()
 return None
queue=list(sorted(roots));visited=set()
while queue:
 root=queue.pop()
 if root in visited:continue
 visited.add(root)
 value=read(root)
 for dep,required in (value.get('dependencies') or {}).items():
  normal=nearest(root,dep);flat=flattened(dep)
  normalmeta=read(normal) if normal else None;flatmeta=read(flat) if flat else None
  if normal and normal not in visited:queue.append(normal)
  if flat and flat not in visited:queue.append(flat)
  if not normal and not flat:missing.append({'importer':value.get('name'),'importerVersion':value.get('version'),'dependency':dep,'range':required,'optional':dep in (value.get('optionalDependencies') or {}),'scope':'Declared metadata only, not evidence runtime loads this edge'})
  if normal!=flat:
   edges.append({'importer':value.get('name'), 'importerVersion':value.get('version'),'importerRoot':str(root),'dependency':dep,'declaredRange':required,'nearestRoot':str(normal) if normal else None,'nearestVersion':normalmeta.get('version') if normalmeta else None,'flattenedRoot':str(flat) if flat else None,'flattenedVersion':flatmeta.get('version') if flatmeta else None,'interpretation':'Potential resolution divergence, not proof this edge is loaded or incompatible. Includes installed dev/build leaves.'})
 if time.monotonic()-start>15:raise TimeoutError('Readonly metadata audit15s bound')
lock=json.loads((stage/'package-lock.json').read_text())['packages'];selected=[]
for key in ['node_modules/markdown-it','node_modules/markdown-it/node_modules/entities','node_modules/entities','packages/app/node_modules/entities']:
 row=lock[key];selected.append({'lockPath':key,'version':row['version'],'integrity':row.get('integrity'),'dependencies':row.get('dependencies')})
preview=Path('/home/rewen/development/paseo/.dev/worktrees/preview-distribution/.dev/user-test-delivery/preview/metro.cjs')
result={'scope':'Metadata inventory of ALL prepared nonworkspace leaf bindings and declared dependencies; Node nearest package path vs current reused-Metro app/root flattening. No source import evaluation, bundle, test, package install or assumption of app runtime reachability.','sourceStage':str(stage),'boundSeconds':15,'elapsedSeconds':time.monotonic()-start,'uniquePreparedLeafPackages':len(roots),'preparedBindingsCount':sum(map(len,roots.values())),'metadataPackagesRead':len(metadata),'transitivePackagesVisited':len(visited),'missingDeclaredDependencies':missing,'declaredDependencyDivergences':len(edges),'divergences':edges,'lockSelected':selected,'metroPolicySource':str(stage/'packages/app/metro.config.cjs'),'metroPolicySha256':hashlib.sha256((stage/'packages/app/metro.config.cjs').read_bytes()).hexdigest(),'workingPreviewOverrideSource':str(preview),'workingPreviewOverrideSha256':hashlib.sha256(preview.read_bytes()).hexdigest(),'workingPreviewSourceFact':'Override adds real watchFolders and explicit React/ReactDOM/JSX pinning. Coordinator verified PASEO_METRO_REUSED_DEPENDENCY_ROOTS is not active there, so normal nested hierarchy remains available. No preview runtime was controlled by this audit.','actualKnownFailure':'markdown-it10.0.0 requires entities~2.0.0, nested2.0.3 provides legacy maps. Current reused branch disables hierarchy and chooses app8.0.0 first/root4.5.0 fallback, neither has the required legacy map.'}
(here/'prepared-leaf-audit-v2.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps({k:result[k] for k in ['elapsedSeconds','uniquePreparedLeafPackages','preparedBindingsCount','metadataPackagesRead','transitivePackagesVisited','declaredDependencyDivergences']}))

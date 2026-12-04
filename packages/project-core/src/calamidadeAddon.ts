import { binaryResources } from './structures';
import { effectiveDependencies, packFiles, type FileMap } from './exports';
import { validateProject } from './project';
import { EXPORTABLE_ORIGINS } from './importers';
import { sha256 } from './sha256';
import type { Project } from './schema';
import classes from '../../calamidade/src/runtime.json';

const metadata = `modLoader="javafml"
loaderVersion="[4,)"
license="MIT"
[[mods]]
modId="worldforge_scenes"
version="1.0.0"
displayName="WorldForge Scenes"
[[dependencies.worldforge_scenes]]
modId="calamidade_awakening"
type="required"
versionRange="[0.17.1]"
ordering="AFTER"
side="BOTH"
`;
export function calamidadeAddon(p: Project, binaries: Record<string, Uint8Array> = {}): FileMap {
  const scenes = p.modules.calamidade.scenes;
  if (!p.modules.calamidade.enabled || !scenes?.length) throw new Error('Ative o módulo e adicione uma cena.');
  const errors = validateProject(p).filter(i => i.level === 'error');
  if (errors.length) throw new Error(errors.map(i => i.path + ': ' + i.message).join('\n'));
  const missing = binaryResources(p, binaries).missing;
  if (missing.length) throw new Error('NBT ausente: ' + missing.join(', '));
  let toml = metadata;
  for (const dep of effectiveDependencies(p)) {
    if (dep.kind !== 'mod' || dep.id === 'calamidade_awakening') continue;
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(dep.id) || dep.id === 'worldforge_scenes')
      throw new Error('Identifique o mod dono da dependência: ' + dep.id);
    if (!/^[a-zA-Z0-9_+.*(),[\] -]{1,128}$/.test(dep.versionRange))
      throw new Error('Faixa de versão inválida: ' + dep.id);
    toml += '\n[[dependencies.worldforge_scenes]]\nmodId=' + JSON.stringify(dep.id) +
      '\ntype=' + JSON.stringify(dep.required ? 'required' : 'optional') + '\nversionRange=' +
      JSON.stringify(dep.versionRange === '*' ? '[0,)' : dep.versionRange) + '\nordering="AFTER"\nside="BOTH"\n';
  }
  const files: FileMap = {
    'META-INF/neoforge.mods.toml': toml,
    'worldforge-scenes.json': JSON.stringify({ namespace: p.meta.namespace, scenes }),
  };
  for (const [path, data] of Object.entries(classes))
    files[path] = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  for (const [path, data] of Object.entries(packFiles(p, binaries))) {
    if (!/^(?:data|assets)\/[a-z0-9_.-]+\/[a-z0-9_./-]+\.(?:json|nbt)$/.test(path)
      || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Recurso inválido: ' + path);
    files[path] = data;
  }
  for (const scene of scenes) {
    if (!scene.texture.startsWith(p.meta.namespace + ':')) continue;
    const path = 'assets/' + scene.texture.replace(':', '/');
    const asset = p.assets.find(a => a.path === path && a.stored && EXPORTABLE_ORIGINS.has(a.origin));
    if (!asset || !binaries[path] || asset.sha256 !== sha256(binaries[path]))
      throw new Error('Textura ausente ou sem origem exportável: ' + path);
    files[path] = binaries[path];
  }
  return files;
}

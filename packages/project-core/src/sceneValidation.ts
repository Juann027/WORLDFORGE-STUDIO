import Ajv from 'ajv';
import { sceneDefaults, sceneProperties } from '@worldforge/calamidade';
import type { Issue, Project } from './schema';

const validate = new Ajv({ ownProperties: true }).compile({
  type: 'object', required: ['id', ...Object.keys(sceneDefaults)], additionalProperties: false,
  properties: { ...sceneProperties, id: { type: 'string', pattern: '^[a-z0-9_]{1,48}$' }, name: {type: 'string'} },
});
export function validateScenes(p: Project): Issue[] {
  const rows = p.modules.calamidade.scenes;
  if (rows === undefined) return [];
  const path = 'modules.calamidade.scenes';
  if (!Array.isArray(rows) || rows.length > 128) return [{level: 'error', path, message: 'Esperada lista de até 128 cenas.'}];
  const ids = new Set<string>(), skies = new Set<string>();
  const issues: Issue[] = [];
  rows.forEach((s, i) => {
    const error = (field: string, message: string) => issues.push({level:'error', path: path + '/' + i + '/' + field, message});
    if (!validate(s)) {
      const e = validate.errors![0];
      error(e.instancePath.slice(1) || String(e.params.missingProperty ?? ''), e.message ?? 'Campo inválido');
      return;
    }
    if (ids.has(s.id)) error('id', 'ID duplicado.');
    ids.add(s.id);
    if (s.sky && skies.has(s.dimension)) error('sky', 'A dimensão já possui perfil de céu.');
    if (s.sky) skies.add(s.dimension);
    if (!p.dimensions.some(d => d.id === s.dimension) && s.dimension.startsWith(p.meta.namespace + ':'))
      error('dimension', 'Dimensão do projeto ausente.');
    if (!!s.geometry !== !!s.texture) error('geometry', 'Informe geometria e textura juntas.');
    for (const field of ['geometry', 'texture'] as const) {
      const ref = s[field];
      if (!ref.startsWith(p.meta.namespace + ':')) continue;
      const file = 'assets/' + ref.replace(':', '/');
      if (!(file in p.resources) && !p.assets.some(a => a.path === file && a.stored))
        error(field, 'Asset do projeto ausente: ' + file);
    }
  });
  const existing = p.dependencies.find(d => d.id === 'calamidade_awakening');
  if (rows.length && p.modules.calamidade.enabled && existing && existing.versionRange !== '[0.17.1]')
    issues.push({level:'warning', path:'dependencies', message: 'Verifique a dependência declarada: o addon de cenas requer Calamidade 0.17.1.'});
  return issues;
}

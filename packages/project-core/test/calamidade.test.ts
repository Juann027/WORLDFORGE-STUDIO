import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readExchange } from '../src/portablePackage';
import { reviewBlueprint } from '../src/blueprint';
import { calamidadeAddon, createProject, validateProject } from '../src';

const sample = async () => {
  const base = createProject({id:'atlas', name:'Atlas', namespace:'atlas_relevos'});
  const archive = readFileSync(new URL('../../../examples/calamidade/fiordes.zip', import.meta.url));
  return reviewBlueprint(base, await readExchange(archive, true));
};

describe('Calamidade scene addon', () => {
  it('includes resolved scene references, model assets, terrain and a compiled Java 21 entry point', async () => {
    const {project, issues, binaries} = await sample();
    expect(issues.filter(i => i.level === 'error')).toEqual([]);
    const files = calamidadeAddon(project,binaries);
    expect(JSON.parse(String(files['worldforge-scenes.json'])).scenes[0].dimension).toBe('atlas_relevos:fiordes');
    expect(files['data/atlas_relevos/dimension/fiordes.json']).toBeTruthy();
    expect(files['assets/atlas_relevos/geo/cristal.geo.json']).toBeTruthy();
    expect(files['assets/atlas_relevos/textures/cristal.png']).toBeTruthy();
    expect(Array.from((files['studio/worldforge/WorldForgeScenes.class'] as Uint8Array).slice(0,8)))
      .toEqual([202,254,186,190,0,0,0,65]);
  });
  it('blocks missing textures, duplicate sky profiles and invalid parameters', async () => {
    const { project } = await sample();
    expect(() => calamidadeAddon(project)).toThrow(/Textura/);
    const scenes = project.modules.calamidade.scenes!;
    scenes[1].sky = true;
    expect(validateProject(project).some(i => i.message.includes('perfil de céu'))).toBe(true);
    scenes[0].crater = 900;
    expect(validateProject(project).some(i => i.path.endsWith('/crater'))).toBe(true);
  });
  it('retains external model references as mod dependencies', async () => {
    const { project, binaries } = await sample();
    const scene = project.modules.calamidade.scenes![1];
    scene.geometry = 'another_mod:geo/test.geo.json';
    scene.texture = 'another_mod:textures/test.png';
    expect(calamidadeAddon(project,binaries)['META-INF/neoforge.mods.toml']).toContain('modId="another_mod"');
  });
});

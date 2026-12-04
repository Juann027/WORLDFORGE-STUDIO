const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const flag = { type: 'boolean' };
const path = '[a-z0-9_-]+(?:[./-][a-z0-9_-]+)*';
const asset = (folder: string, suffix: string) => ({
  type: 'string', maxLength: 240, pattern: '^(?:[a-z0-9_-]+:' + folder + '/' + path + suffix + ')?$',
});
export const sceneProperties = {
  dimension: { type: 'string', maxLength: 240, pattern: '^[a-z0-9_.-]+:' + path + '$' },
  color: integer(0, 0xffffff), skyTop: integer(0, 0xffffff), horizon: integer(0, 0xffffff),
  stars: integer(0, 6000), duration: integer(4, 2400), radius: integer(2, 32), crater: integer(0, 8),
  sky: flag, light: flag, fog: flag, worldEvent: flag, boss: flag,
  geometry: asset('geo', '\\.geo\\.json'), texture: asset('textures', '\\.png'),
  modelMode: { type: 'string', enum: ['sky', 'cinematic'] },
};
export const sceneDefaults = {
  dimension: 'minecraft:overworld', color: 0x79d8ff, skyTop: 0x16264a, horizon: 0x966fa3,
  stars: 1200, duration: 120, radius: 8, crater: 0, sky: false, light: true, fog: false,
  worldEvent: false, boss: false, geometry: '', texture: '', modelMode: 'sky',
};
export type Scene = typeof sceneDefaults & { id: string; name?: string };

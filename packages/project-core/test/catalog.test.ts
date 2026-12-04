import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { BridgeClient, type BridgeHello, type ContentItem } from '../../../apps/editor/src/lib/bridge';
import { portableCatalog, refreshCatalog, listCatalogs, searchCatalog, listMods, modSummary, catalogStatus, getContent, validateRefs } from '../../../apps/editor/server/catalog';
import { createMcp } from '../../../apps/editor/server/mcp';
import { createProject, aiContextExport, serializeProject, parseProject } from '../src';
import { writeProjectChecked, writeUserConfig } from '../../../apps/editor/server/workspaceCore';
import type { ContentKind } from '../src';
import type { ContentQuery } from '../../../apps/editor/src/lib/bridge';

const env = {...process.env};
afterEach(() => { process.env = {...env}; vi.restoreAllMocks(); });
const temp = () => mkdtempSync(join(tmpdir(), 'wf-catalog-'));
function fixture(version = '1.0', world = true, ns = 'respectcraft') {
  let h: BridgeHello = {
    app: 'worldforge-bridge', protocol: 1, bridgeVersion: '1.1.0', minecraft: '1.21.1', loader: 'neoforge', loaderVersion: '21.1.267',
    mods: [{id:'minecraft',version:'1.21.1'}, {id:ns,version}], server: {running:world, ...(world ? {levelName:'test', dimensions:['minecraft:overworld'], packs:['vanilla',ns]} : {})}, operations: [], limits: {maxPoints:1,maxSize:1,maxBody:1},
  };
  const item = (path: string, extras: Partial<ContentItem> = {}): ContentItem => ({id: ns + ':' + path, ns, mod: ns, ...extras});
  const block = item('crystal', {properties:{axis:['x','y','z']}, defaults:{axis:'y'}, nameKey:'block.'+ns+'.crystal'});
  const blocks = [block, ...Array.from({length: 510}, (_,i) => item('ore_' + i.toString().padStart(4,'0')))];
  const data: Partial<Record<ContentKind, ContentItem[]>> = {
    block: blocks, item: [item('crystal')], entity: [item('sprite',{category:'creature'})], placed_feature: [item('crystal_patch')],
    configured_feature: [item('crystal_patch')], biome: [item('grove')], tag: [item('ores',{registry:'minecraft:block',values:blocks.map(b=>b.id),size:blocks.length})]
  };
  return {
    hello: async () => h,
    setHello: (next: BridgeHello) => {h=next;},
    content: async (kind: ContentKind, q: ContentQuery = {}) => {
      const list = kind === 'tag' && q.registry !== 'block' ? [] : data[kind] ?? [];
      const offset = q.offset ?? 0, limit = q.limit ?? 100;
      return {kind, total:list.length, offset, limit, namespaces:{}, items:list.slice(offset,offset+limit)};
    }
  };
}
describe('Content Intelligence 1.1', () => {
  it('persists paged searches, typed IDs, tag membership and declared metadata across catalogs', async () => {
    const root = temp(); mkdirSync(join(root,'imports'));
    writeFileSync(join(root,'imports','content.json'), JSON.stringify([{kind:'block',id:'respectcraft:crystal',name:'Azure crystal',categories:['crystal'],description:'Developer declaration'}]));
    const jar = new JSZip(); jar.file('assets/respectcraft/lang/en_us.json',JSON.stringify({'block.respectcraft.crystal':'Translated crystal'})); jar.file('META-INF/worldforge-content.json', JSON.stringify([{kind:'entity',id:'respectcraft:sprite',mechanicalPurpose:'Developer-described creature'}])); jar.file('ignored.class', 'Never execute');
    writeFileSync(join(root,'imports','authorized.jar'), await jar.generateAsync({type:'nodebuffer'}));
    await refreshCatalog(root,'pack-a',fixture(),{metadata:'content.json',jars:['authorized.jar']});
    await refreshCatalog(root,'pack-b',fixture('2',true,'alternate'),{instance:'other'});
    const portable=portableCatalog(root,'pack-a',['respectcraft'],['block'],[]);
    expect(portable.entries).toHaveLength(511);
    expect(portable.entries.find((e:{id:string})=>e.id==='respectcraft:crystal')).toMatchObject({
      properties:{axis:['x','y','z']},defaults:{axis:'y'},semantic:{categories:['crystal']}
    });
    expect(JSON.stringify(portable)).not.toContain(root);
    expect(portableCatalog(root,'pack-a',['other'],['block'],[]).entries).toEqual([]);
    expect(listCatalogs(root).map(c=>c.id)).toEqual(['pack-a','pack-b']);
    expect(listMods(root,'pack-a').items.find(m=>m.id==='respectcraft')?.version).toBe('1.0');
    expect(searchCatalog(root,'pack-a',{kind:'block',offset:500,limit:100}).items).toHaveLength(11);
    expect(searchCatalog(root,'pack-a',{kind:'block',q:'azure',property:'axis',value:'x'}).total).toBe(1);
    expect(searchCatalog(root,'pack-a',{kind:'block',tag:'respectcraft:ores'}).total).toBe(511);
    expect(getContent(root,'pack-a','block','respectcraft:crystal').item).toMatchObject({provenance:'minecraft',translation:'Translated crystal',semantic:{name:'Azure crystal'}});
    expect(getContent(root,'pack-a','item','respectcraft:crystal').item?.kind).toBe('item');
    expect(getContent(root,'pack-a','entity','respectcraft:sprite').item?.semantic?.mechanicalPurpose).toBe('Developer-described creature');
    const offline = temp(); mkdirSync(join(offline,'catalogs')); copyFileSync(join(root,'catalogs','pack-a.json'),join(offline,'catalogs','pack-a.json'));
    expect(searchCatalog(offline,'pack-a',{kind:'block',q:'azure'}).total).toBe(1);
    expect(searchCatalog(root,'pack-a',{tag:'respectcraft:ores'}).items.every(e=>e.kind==='block')).toBe(true);
    expect(modSummary(root,'pack-b','alternate').counts.block).toBe(511);
    expect(searchCatalog(root,'pack-b',{ns:'respectcraft'}).total).toBe(0);
    expect((await catalogStatus(root,'pack-a',{hello:async()=>{throw new Error('offline');}})).online).toBe(false);
    expect(readFileSync(join(root,'catalogs','pack-a.json'),'utf8')).not.toContain('Bearer');
  });
  it('detects mod version changes and retains stale world entries when the world closes', async () => {
    const root = temp();
    await refreshCatalog(root,'default',fixture());
    expect((await catalogStatus(root,'default',fixture('2'))).stale).toBe(true);
    const status = await refreshCatalog(root,'default',fixture('2',false));
    expect(status.changes.changedMods).toContain('respectcraft');
    expect(status.unavailable).toContain('biome');
    expect(getContent(root,'default','biome','respectcraft:grove').item?.stale).toBe(true);
    const checks = validateRefs(root,'default',[
      {kind:'block',id:'respectcraft:crystal[axis=x]'},
      {kind:'block',id:'respectcraft:crystal[axis=bad]'},
      {kind:'biome',id:'respectcraft:missing'},
      {kind:'entity',id:'respectcraft:sprite',category:'monster'},
      {kind:'block',id:'bad ID'},
    ]);
    expect(checks.map(c=>c.level)).toEqual(['ok','warning','warning','warning','error']);
    expect(validateRefs(root,'default',[{kind:'block',id:'respectcraft:crystal[axis=bad]'}],true)[0].level).toBe('error');
    await expect(refreshCatalog(root,'default',fixture(),{instance:'other'})).rejects.toThrow(/another instance/);
    await expect(refreshCatalog(root,'../escape',fixture())).rejects.toThrow(/Invalid catalog/);
    expect(() => searchCatalog(root,'default',{limit:0})).toThrow(/Invalid limit/);
    expect(() => searchCatalog(root,'default',{offset:-1})).toThrow(/Invalid offset/);
    await expect(refreshCatalog(root,'bad',fixture(),{metadata:'../private.json'})).rejects.toThrow(/Invalid import/);
  });
  it('discovers content, creates a biome and dimension via MCP, validates and exports dependencies', async () => {
    const root = temp(); process.env.WF_WORKSPACE=root; process.env.WF_HOME=join(root,'config');
    await refreshCatalog(root,'default',fixture());
    const dir = join(root,'projects','demo');
    const p = createProject({id:'demo',name:'Demo',namespace:'demo'});
    const sha = writeProjectChecked(dir,serializeProject(p),null);
    const mcp = createMcp(root);
    let sequence=0;
    const call = async (name:string,args:Record<string,unknown>={}) => {
      const r = await mcp.handle({id:++sequence,method:'tools/call',params:{name,arguments:args}});
      return (r as {result:{isError:boolean;structuredContent:any;content:unknown[]}}).result;
    };
    const search = await call('search_content',{kind:'placed_feature',q:'crystal'});
    expect(search.structuredContent.items[0].id).toBe('respectcraft:crystal_patch');
    const values = {temperature:0.6,features:Array.from({length:10},(_,i)=>i===9?['respectcraft:crystal_patch']:[])};
    expect((await call('create_worldgen',{project:'demo',expectedSha256:sha,catalog:'default',kind:'biome',id:'crystal',values})).isError).toBe(true);
    process.env.WF_MCP_WRITE='1';
    const created = await call('create_worldgen',{project:'demo',expectedSha256:sha,catalog:'default',kind:'biome',id:'crystal',values});
    expect(created.isError).toBe(false);
    const dim = await call('create_worldgen',{project:'demo',expectedSha256:created.structuredContent.sha256,kind:'dimension',id:'crystal_isles',preset:'worldforge:ocean_islands',values:{islandBiome:'demo:crystal',surfaceBlock:'respectcraft:crystal[axis=x]'}});
    expect(dim.isError).toBe(false);
    expect((await call('validate_project',{project:'demo'})).structuredContent.errors).toBe(0);
    expect((await call('create_worldgen',{project:'demo',expectedSha256:sha,kind:'biome',id:'duplicate'})).isError).toBe(true);
    const result = parseProject(readFileSync(join(dir,'worldforge.project.json'),'utf8'));
    expect(result.contentRefs?.['respectcraft:crystal_patch']).toMatchObject({kind:'placed_feature',mod:'respectcraft',modVersion:'1.0'});
    expect(result.contentRefs?.['respectcraft:crystal']).toMatchObject({kind:'block',mod:'respectcraft'});
    const exported = aiContextExport(result);
    const manifest = JSON.parse(exported['manifest.json'] as string);
    expect(manifest.dependencies.find((d:{id:string})=>d.id==='respectcraft')).toMatchObject({required:true,kind:'mod'});
    expect(exported['files/data/demo/worldgen/biome/crystal.json']).toContain('respectcraft:crystal_patch');
  });
  it('refreshes via MCP using only the configured instance and checks live static references', async () => {
    const root=temp(); process.env.WF_WORKSPACE=root; process.env.WF_HOME=join(root,'config'); process.env.WF_MCP_WRITE='1';
    const game=join(root,'minecraft'); mkdirSync(join(game,'worldforge-bridge'),{recursive:true});
    writeFileSync(join(game,'worldforge-bridge','session.json'),JSON.stringify({url:'http://127.0.0.1:9123',token:'private-test-token'}));
    writeUserConfig({mcInstance:game});
    const bridge=fixture();
    const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async (input,init) => {
      expect(init?.headers).toMatchObject({Authorization:'Bearer private-test-token'});
      const u=new URL(String(input));
      if (u.pathname.endsWith('/ping')) return new Response(JSON.stringify({app:'worldforge-bridge',protocol:1}));
      if (u.pathname.endsWith('/hello')) return new Response(JSON.stringify(await bridge.hello()));
      const [kind]=u.pathname.split('/').slice(-1) as ContentKind[];
      const q={offset:Number(u.searchParams.get('offset')),limit:Number(u.searchParams.get('limit')),registry:u.searchParams.get('registry')??undefined};
      return new Response(JSON.stringify(await bridge.content(kind,q)));
    });
    const mcp=createMcp(root);
    const r=await mcp.handle({id:1,method:'tools/call',params:{name:'refresh_catalog',arguments:{catalog:'default'}}});
    expect((r as any).result.isError).toBe(false);
    expect(JSON.stringify(r)).not.toContain('private-test-token');
    const verified=await mcp.handle({id:2,method:'tools/call',params:{name:'validate_content_refs',arguments:{live:true,refs:[{kind:'block',id:'respectcraft:crystal[axis=bad]'}]}}});
    expect((verified as any).result.structuredContent).toMatchObject({liveVerified:true,results:[{level:'error'}]});
    expect(fetch).toHaveBeenCalled();
  });
  it('uses local authenticated Bridge calls with no redirect or exposed token', async () => {
    const token='test-token';
    const fetch=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({kind:'block',total:0,offset:0,limit:100,items:[],namespaces:{}})));
    expect(()=>new BridgeClient('https://example.com',token)).toThrow(/local/);
    await new BridgeClient('http://127.0.0.1:9123',token).content('block');
    expect(fetch.mock.calls[0][1]).toMatchObject({headers:{Authorization:'Bearer '+token},redirect:'error'});
  });
});

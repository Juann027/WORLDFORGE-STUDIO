// 1.4: prepara os recursos do aplicativo desktop (Tauri) em desktop/staging/:
//   server/worldforge-server.mjs  servidor local (editor compilado + API /api, inclusive /api/ai)
//   server/wf-mcp.mjs             servidor MCP stdio (mesmas ferramentas) — `node wf-mcp.mjs` ou `… call <tool> '<json>'`
//   server/wf.mjs                 CLI completa (`node wf.mjs validate|export|patch|context|op …`)
//   server/dist/                  editor compilado (vite build)
//   node/node(.exe)               runtime Node embarcado (o usuário não instala Node/npm)
//   bridge/*.jar                  Bridge NeoForge (se compilado: cd bridge && ./gradlew jar)
// Uso: node scripts/build-desktop.mjs [--target win-x64|linux-x64] [--node <caminho do binário node>]
// Sem --node para win-x64, baixa o Node oficial (nodejs.org) com SHA-256 conferido pelo SHASUMS256.txt.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync, copyFileSync, chmodSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const target = arg('--target', process.platform === 'win32' ? 'win-x64' : 'linux-x64');
const NODE_VERSION = '22.12.0';
const out = join(root, 'desktop', 'staging');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'server'), { recursive: true });

const dist = join(root, 'apps/editor/dist');
if (!existsSync(join(dist, 'index.html'))) throw new Error('Editor não compilado: rode npm run build antes.');
cpSync(dist, join(out, 'server', 'dist'), { recursive: true });

const common = {
  bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning', legalComments: 'none', minify: false,
  banner: { js: "import { createRequire as __wfRequire } from 'node:module'; const require = __wfRequire(import.meta.url);" },
};
await build({ ...common, entryPoints: [join(root, 'apps/editor/server/standalone.ts')], outfile: join(out, 'server', 'worldforge-server.mjs') });
await build({ ...common, entryPoints: [join(root, 'apps/editor/server/mcp.ts')], outfile: join(out, 'server', 'wf-mcp.mjs') });
await build({ ...common, entryPoints: [join(root, 'packages/project-core/src/cli.ts')], outfile: join(out, 'server', 'wf.mjs') });
writeFileSync(join(out, 'server', 'wf-mcp.cmd'), '@echo off\r\n"%~dp0..\\node\\node.exe" "%~dp0wf-mcp.mjs" %*\r\n');
writeFileSync(join(out, 'server', 'wf.cmd'), '@echo off\r\n"%~dp0..\\node\\node.exe" "%~dp0wf.mjs" %*\r\n');

// Managed Development Preview runtime (recuperado de 1.3.3: ModDevGradle oficial, prepara launch.json em cache uma vez)
const previewRt = join(root, 'desktop', 'preview-runtime');
if (existsSync(previewRt)) cpSync(previewRt, join(out, 'preview-runtime'), { recursive: true });

// Bridge (opcional nesta etapa; o instalador acusa ausência no relatório)
const libs = join(root, 'bridge', 'build', 'libs');
const jars = existsSync(libs) ? readdirSync(libs).filter((f) => /^worldforge_bridge-.*\.jar$/.test(f) && !/sources|javadoc/.test(f)) : [];
mkdirSync(join(out, 'bridge'), { recursive: true });
for (const j of jars) copyFileSync(join(libs, j), join(out, 'bridge', j));
writeFileSync(join(out, 'bridge', 'README.txt'), jars.length ? 'Copie o JAR para a pasta mods/ da instância NeoForge 21.1 (ou use o editor: Projeto › Workspace e instância › Instalar Bridge).\n' : 'Bridge não incluído nesta compilação (cd bridge && ./gradlew jar antes de build-desktop).\n');

// Runtime Node
mkdirSync(join(out, 'node'), { recursive: true });
const nodeOut = join(out, 'node', target.startsWith('win') ? 'node.exe' : 'node');
const local = arg('--node');
if (local) copyFileSync(local, nodeOut);
else if (target === 'win-x64') {
  const cache = join(root, 'desktop', '.cache'); mkdirSync(cache, { recursive: true });
  const name = `node-v${NODE_VERSION}-win-x64`, zip = join(cache, `${name}.zip`), base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  if (!existsSync(zip)) writeFileSync(zip, Buffer.from(await (await fetch(`${base}/${name}.zip`)).arrayBuffer()));
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const want = sums.split('\n').find((l) => l.endsWith(`  ${name}.zip`))?.split(' ')[0];
  const got = createHash('sha256').update(readFileSync(zip)).digest('hex');
  if (!want || want !== got) { rmSync(zip); throw new Error(`SHA-256 do Node não confere (${got} ≠ ${want})`); }
  const { default: JSZip } = await import('jszip');
  const z = await JSZip.loadAsync(readFileSync(zip));
  const exeEntry = z.file(`${name}/node.exe`);
  const licEntry = z.file(`${name}/LICENSE`);
  if (!exeEntry || !licEntry) throw new Error(`node.exe ou LICENSE ausente em ${name}.zip`);
  writeFileSync(nodeOut, await exeEntry.async('nodebuffer'));
  writeFileSync(join(out, 'node', 'LICENSE'), await licEntry.async('nodebuffer'));
} else copyFileSync(process.execPath, nodeOut);
if (!target.startsWith('win')) chmodSync(nodeOut, 0o755);

writeFileSync(join(out, 'build.json'), JSON.stringify({ version: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, target, node: local ? 'local' : target === 'win-x64' ? NODE_VERSION : process.version, bridge: jars, builtAt: new Date().toISOString() }, null, 2));
console.log(`desktop/staging pronto (${target}); bridge: ${jars.length ? jars.join(', ') : 'AUSENTE (cd bridge && ./gradlew jar)'}`);

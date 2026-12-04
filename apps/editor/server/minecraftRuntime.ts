// 1.4.1 (recuperado de 1.3.0–1.3.3): gerenciamento dos dois modos de preview nativo do Minecraft 1.21.1 + NeoForge 21.1.x.
// 1) Managed Development Preview: runtime oficial NeoForge ModDevGradle (sem login Microsoft, prepara e faz cache do launch.json uma vez).
// 2) External Minecraft Instance: qualquer instância NeoForge compatível (Prism, MultiMC, CurseForge ou manual — Prism não é obrigatório).
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import JSZip from 'jszip';
import { checkedPath } from '../../../packages/project-core/src/node/apply';
import { readUserConfig, wfHome } from './workspaceCore';

const RUNTIME_FILES = ['build.gradle', 'settings.gradle', 'gradle/wrapper/gradle-wrapper.jar', 'gradle/wrapper/gradle-wrapper.properties'];
const TEMURIN_DIR = 'jdk-21.0.13+9';
const TEMURIN_URL = 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13%2B9/OpenJDK21U-jdk_x64_windows_hotspot_21.0.13_9.zip';
const TEMURIN_SHA256 = 'a4dbaa05fca4bd89d84584e58c459bd732efebb1722af80ab13c6516832004f9';
const NEOFORGE_VERSION = '21.1.267';

export interface BridgeSessionInfo {
  url: string;
  token: string;
  port?: number;
  pid?: number;
  minecraft?: string;
  loader?: string;
  bridgeVersion?: string;
}

export interface ExternalInstanceInfo {
  path: string;
  exists: boolean;
  minecraftVersion: string | null;
  neoforgeVersion: string | null;
  compatible: boolean;
  compatibilityErrors: string[];
  compatibilityWarnings: string[];
  modsDir: string;
  mods: { file: string; size: number; isBridge: boolean }[];
  bridgeInstalled: string | null;
  bridgeBundled: string | null;
  bridgeUpToDate: boolean;
  sessionFound: boolean;
}

export interface ManagedRuntimeStatus {
  mode: 'managed' | 'external';
  instancePath: string;
  java21: string | null;
  bridgeBundled: string | null;
  previewRuntimeBundled: boolean;
  toolchainPrepared: boolean;
  launchRunning: boolean;
  lastError: string | null;
}

interface LaunchPlan {
  java: string;
  mainClass: string;
  jvm: string[];
  args: string[];
  classpath: string[];
  env: Record<string, string>;
}

const isWin = process.platform === 'win32';
const javaExe = isWin ? 'java.exe' : 'java';
const javacExe = isWin ? 'javac.exe' : 'javac';

export function findBundledBridgeJar(repoRoot: string): string | null {
  const dirs = [
    join(repoRoot, 'bridge'),
    join(repoRoot, 'bridge', 'build', 'libs'),
    join(repoRoot, 'runtime'),
    repoRoot,
  ];
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    const found = readdirSync(d)
      .filter((f) => /^worldforge_bridge-[0-9.]+\.jar$/.test(f))
      .sort()
      .reverse()[0];
    if (found) return join(d, found);
  }
  return null;
}

export function findPreviewRuntimeDir(repoRoot: string): string | null {
  for (const d of [join(repoRoot, 'preview-runtime'), join(repoRoot, 'desktop', 'preview-runtime'), join(repoRoot, 'runtime', 'preview-runtime')]) {
    if (RUNTIME_FILES.every((f) => existsSync(join(d, f)))) return d;
  }
  return null;
}

export function managedInstanceDir(): string {
  return join(wfHome(), 'managed-preview', 'client');
}

export function activeMinecraftTarget(repoRoot: string): { mode: 'managed' | 'external'; path: string; external: boolean } {
  const cfg = readUserConfig();
  if (cfg.mcInstance) return { mode: 'external', path: resolve(cfg.mcInstance), external: true };
  if (process.env.WF_DESKTOP === '1' || findPreviewRuntimeDir(repoRoot)) {
    return { mode: 'managed', path: managedInstanceDir(), external: false };
  }
  return { mode: 'managed', path: join(repoRoot, 'bridge', 'run', 'client'), external: false };
}

function probeJdk21(javaBin: string): Promise<{ java: string; version: string } | null> {
  return new Promise((resolveProbe) => {
    execFile(javaBin, ['-XshowSettings:properties', '-version'], { timeout: 4500, windowsHide: true }, (err, _stdout, stderr) => {
      if (err) return resolveProbe(null);
      const version = /version "([^"]+)"/.exec(stderr)?.[1];
      const home = /^\s*java\.home = (.+)$/m.exec(stderr)?.[1]?.trim();
      if (!version?.startsWith('21.') || !home) return resolveProbe(null);
      const javac = join(home, 'bin', javacExe);
      const java = join(home, 'bin', javaExe);
      if (existsSync(java) && existsSync(javac)) return resolveProbe({ java, version });
      resolveProbe(null);
    });
  });
}

export async function findJdk21(): Promise<{ java: string; version: string } | null> {
  const candidates: string[] = [];
  if (process.env.JAVA_HOME) candidates.push(join(process.env.JAVA_HOME, 'bin', javaExe));
  candidates.push(javaExe);
  const bundledTemurin = join(wfHome(), 'temurin-21.0.13', TEMURIN_DIR, 'bin', javaExe);
  if (existsSync(bundledTemurin)) candidates.push(bundledTemurin);
  if (isWin) {
    const pf = process.env.ProgramFiles ?? 'C:/Program Files';
    for (const vendor of ['Eclipse Adoptium', 'Microsoft', 'Java']) {
      const dir = join(pf, vendor);
      if (!existsSync(dir)) continue;
      for (const entry of readdirSync(dir)) {
        const candidate = join(dir, entry, 'bin', javaExe);
        if (existsSync(candidate)) candidates.push(candidate);
      }
    }
  }
  for (const c of new Set(candidates)) {
    const ok = await probeJdk21(c);
    if (ok) return ok;
  }
  return null;
}

async function downloadVerifiedZip(label: string, url: string, expectedSha256: string, targetDir: string, expectedRelExe: string, maxBytes: number): Promise<string> {
  const exe = checkedPath(targetDir, expectedRelExe);
  if (existsSync(exe)) return exe;
  if (existsSync(targetDir)) throw new Error(`${label} incompleto em ${targetDir}. Remova a pasta para baixar novamente.`);
  const resp = await fetch(url, { signal: AbortSignal.timeout(300_000) }).catch(() => {
    throw new Error(`Não foi possível baixar ${label}. Verifique a conexão e tente novamente.`);
  });
  if (!resp.ok || !resp.body) throw new Error(`Download de ${label} falhou (HTTP ${resp.status}).`);
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = resp.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const buf = Buffer.from(value);
    total += buf.byteLength;
    if (total > maxBytes) throw new Error(`Pacote de ${label} excedeu o tamanho esperado.`);
    chunks.push(buf);
  }
  const zipBytes = Buffer.concat(chunks);
  if (createHash('sha256').update(zipBytes).digest('hex') !== expectedSha256) {
    throw new Error(`Checksum SHA-256 inválido no pacote de ${label}.`);
  }
  const zip = await JSZip.loadAsync(zipBytes);
  const parent = resolve(dirname(targetDir));
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(join(parent, 'runtime-download-'));
  try {
    for (const file of Object.values(zip.files)) {
      if (file.dir) continue;
      if ((file as { unsafeOriginalName?: string }).unsafeOriginalName !== file.name || ((Number(file.unixPermissions) & 0o170000) === 0o120000)) {
        throw new Error(`Caminho inválido no pacote de ${label}.`);
      }
      const dst = checkedPath(temp, file.name);
      mkdirSync(dirname(dst), { recursive: true });
      writeFileSync(dst, await file.async('nodebuffer'), { flag: 'wx' });
    }
    if (!existsSync(checkedPath(temp, expectedRelExe))) throw new Error(`Executável ausente no pacote de ${label}.`);
    if (!existsSync(targetDir)) renameSync(temp, targetDir);
    return exe;
  } finally {
    if (dirname(resolve(temp)) === parent && existsSync(temp)) rmSync(temp, { recursive: true, force: true });
  }
}

function readValidLaunchPlan(projectDir: string): LaunchPlan | null {
  try {
    const plan = JSON.parse(readFileSync(join(projectDir, 'launch.json'), 'utf8')) as LaunchPlan;
    if (
      plan.mainClass !== 'net.neoforged.devlaunch.Main' ||
      !isAbsolute(plan.java) || !existsSync(plan.java) ||
      !Array.isArray(plan.classpath) || !plan.classpath.length ||
      plan.classpath.some((p) => !isAbsolute(p) || !existsSync(p)) ||
      !Array.isArray(plan.jvm) || !Array.isArray(plan.args) || !plan.env ||
      [...plan.jvm, ...plan.args].some((a) => typeof a !== 'string' || (a.startsWith('@') && !existsSync(a.slice(1))))
    ) return null;
    const legacyCp = join(projectDir, 'build', 'moddev', 'clientLegacyClasspath.txt');
    if (existsSync(legacyCp)) {
      const missing = readFileSync(legacyCp, 'utf8').split(/\r?\n/).filter(Boolean).some((p) => !existsSync(p));
      if (missing) return null;
    }
    return plan;
  } catch {
    return null;
  }
}

function toolchainDir(previewRuntimeDir: string): string {
  const hash = createHash('sha256');
  for (const rel of RUNTIME_FILES) hash.update(readFileSync(join(previewRuntimeDir, rel)));
  return join(wfHome(), 'neoforge-toolchain', hash.digest('hex').slice(0, 16));
}

function spawnLogged(cmd: string, args: string[], cwd: string, logPath: string, env: NodeJS.ProcessEnv, detached = false): ChildProcess {
  mkdirSync(dirname(logPath), { recursive: true });
  const fd = openSync(logPath, 'w');
  try {
    return spawn(cmd, args, { cwd, env, windowsHide: true, detached, stdio: ['ignore', fd, fd] });
  } finally {
    closeSync(fd);
  }
}

async function prepareManagedToolchain(repoRoot: string, gameDir: string): Promise<{ plan: LaunchPlan; projectDir: string }> {
  const runtimeDir = findPreviewRuntimeDir(repoRoot);
  if (!runtimeDir) throw new Error('preview-runtime não encontrado nesta instalação.');
  const projectDir = toolchainDir(runtimeDir);
  const cached = readValidLaunchPlan(projectDir);
  if (cached) return { plan: cached, projectDir };

  mkdirSync(projectDir, { recursive: true });
  for (const rel of RUNTIME_FILES) {
    const dst = join(projectDir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(join(runtimeDir, rel), dst);
  }

  let javaBin = (await findJdk21())?.java ?? null;
  if (!javaBin) {
    if (!isWin) throw new Error('JDK 21 não encontrado no PATH/JAVA_HOME. Instale o OpenJDK 21 para preparar o runtime gerenciado.');
    javaBin = await downloadVerifiedZip('Java 21', TEMURIN_URL, TEMURIN_SHA256, join(wfHome(), 'temurin-21.0.13'), join(TEMURIN_DIR, 'bin', 'java.exe'), 225 * 1024 * 1024);
  }
  const gradleHome = process.env.GRADLE_USER_HOME ?? join(homedir(), '.gradle');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WF_PREVIEW_GAME_DIR: gameDir,
    JAVA_HOME: dirname(dirname(javaBin)),
    GRADLE_USER_HOME: gradleHome,
  };
  const logPath = join(projectDir, 'prepare.log');
  const baseArgs = ['-classpath', join(projectDir, 'gradle', 'wrapper', 'gradle-wrapper.jar'), 'org.gradle.wrapper.GradleWrapperMain', '-p', projectDir, 'prepareWorldForgePreview', '--console=plain', '--no-daemon'];
  const runGradle = async (offline: boolean) => {
    const child = spawnLogged(javaBin!, offline ? [...baseArgs, '--offline'] : baseArgs, projectDir, logPath, env);
    const [code] = await once(child, 'exit');
    return code === 0;
  };
  const hasNeoForgeCache = existsSync(join(gradleHome, 'caches', 'modules-2', 'files-2.1', 'net.neoforged', 'neoforge', NEOFORGE_VERSION));
  if (!(hasNeoForgeCache && await runGradle(true)) && !(await runGradle(false))) {
    throw new Error(`O preparo do NeoForge falhou. Consulte ${logPath}.`);
  }
  const plan = readValidLaunchPlan(projectDir);
  if (!plan) throw new Error(`O NeoForge não gerou um plano de execução completo. Consulte ${logPath}.`);
  return { plan, projectDir };
}

export function installBridgeToInstance(repoRoot: string, instancePath: string): { ok: true; installed: string; jarName: string; disabled: string[]; alreadyInstalled: boolean } {
  const jar = findBundledBridgeJar(repoRoot);
  if (!jar) throw new Error('Bridge não incluído nesta instalação (compile: cd bridge && ./gradlew jar)');
  const inst = resolve(instancePath);
  if (!existsSync(inst)) throw new Error(`Pasta da instância não existe: ${inst}`);
  const jarName = basename(jar);
  const mods = checkedPath(inst, 'mods');
  mkdirSync(mods, { recursive: true });
  const target = checkedPath(mods, jarName);
  const disabled: string[] = [];
  for (const existing of readdirSync(mods)) {
    if (/^worldforge[-_]bridge-.*\.jar$/i.test(existing) && existing !== jarName) {
      const from = checkedPath(mods, existing);
      const to = checkedPath(mods, existing + '.disabled');
      renameSync(from, to);
      disabled.push(existing);
    }
  }
  if (existsSync(target) && readFileSync(target).equals(readFileSync(jar))) {
    return { ok: true, installed: target, jarName, disabled, alreadyInstalled: true };
  }
  copyFileSync(jar, target);
  return { ok: true, installed: target, jarName, disabled, alreadyInstalled: false };
}

export function inspectExternalInstance(repoRoot: string, instancePath: string): ExternalInstanceInfo {
  const inst = resolve(instancePath);
  const bundled = findBundledBridgeJar(repoRoot);
  const bundledName = bundled ? basename(bundled) : null;
  const modsDir = join(inst, 'mods');
  if (!existsSync(inst)) {
    return {
      path: inst, exists: false, minecraftVersion: null, neoforgeVersion: null, compatible: false,
      compatibilityErrors: [`Pasta da instância não existe: ${inst}`], compatibilityWarnings: [],
      modsDir, mods: [], bridgeInstalled: null, bridgeBundled: bundledName, bridgeUpToDate: false, sessionFound: false,
    };
  }
  let mcVersion: string | null = null;
  let nfVersion: string | null = null;
  const errors: string[] = [];
  const warnings: string[] = [];

  // Prism / MultiMC: mmc-pack.json na pasta da instância ou na pasta pai (quando o usuário aponta para `.minecraft` / `minecraft`).
  for (const mmc of [join(inst, 'mmc-pack.json'), join(dirname(inst), 'mmc-pack.json')]) {
    if (!existsSync(mmc)) continue;
    try {
      const pack = JSON.parse(readFileSync(mmc, 'utf8')) as { components?: { uid?: string; version?: string }[] };
      mcVersion ??= pack.components?.find((c) => c.uid === 'net.minecraft')?.version ?? null;
      nfVersion ??= pack.components?.find((c) => c.uid === 'net.neoforged')?.version ?? null;
    } catch { /* ignore malformed launcher metadata */ }
  }
  // CurseForge: minecraftinstance.json
  const cf = join(inst, 'minecraftinstance.json');
  if (existsSync(cf)) {
    try {
      const data = JSON.parse(readFileSync(cf, 'utf8')) as { baseModLoader?: { minecraftVersion?: string; name?: string } };
      mcVersion ??= data.baseModLoader?.minecraftVersion ?? null;
      const loaderName = data.baseModLoader?.name ?? '';
      if (!nfVersion && /neoforge-([0-9.]+)/i.test(loaderName)) nfVersion = /neoforge-([0-9.]+)/i.exec(loaderName)![1];
    } catch { /* ignore */ }
  }

  if (mcVersion && mcVersion !== '1.21.1') {
    errors.push(`Versão do Minecraft incompatível: ${mcVersion} (WorldForge exige 1.21.1).`);
  }
  if (nfVersion && !/^21\.1\./.test(nfVersion)) {
    errors.push(`Versão do NeoForge incompatível: ${nfVersion} (WorldForge exige NeoForge 21.1.x).`);
  }
  if (!mcVersion && !nfVersion) {
    warnings.push('Metadados de launcher não detectados; a compatibilidade (MC 1.21.1 + NeoForge 21.1.x) será verificada ao conectar no Bridge.');
  }

  const mods: { file: string; size: number; isBridge: boolean }[] = [];
  let bridgeInstalled: string | null = null;
  let bridgeUpToDate = false;
  if (existsSync(modsDir)) {
    for (const name of readdirSync(modsDir).sort()) {
      if (!name.endsWith('.jar')) continue;
      const full = join(modsDir, name);
      const isBridge = /^worldforge[-_]bridge-.*\.jar$/i.test(name);
      mods.push({ file: name, size: statSync(full).size, isBridge });
      if (isBridge) {
        bridgeInstalled = name;
        if (bundled && name === bundledName && readFileSync(full).equals(readFileSync(bundled))) bridgeUpToDate = true;
      }
    }
  }
  if (!bridgeInstalled) warnings.push('WorldForge Bridge não está instalado em mods/. Use "Instalar Bridge nesta instância".');
  else if (bundled && !bridgeUpToDate) warnings.push(`Bridge instalado (${bridgeInstalled}) difere da versão empacotada (${bundledName}).`);

  const sessionFound = existsSync(join(inst, 'worldforge-bridge', 'session.json'));
  return {
    path: inst, exists: true, minecraftVersion: mcVersion, neoforgeVersion: nfVersion,
    compatible: errors.length === 0, compatibilityErrors: errors, compatibilityWarnings: warnings,
    modsDir, mods, bridgeInstalled, bridgeBundled: bundledName, bridgeUpToDate, sessionFound,
  };
}

export function readBridgeSession(gameDir: string): BridgeSessionInfo | null {
  const f = join(gameDir, 'worldforge-bridge', 'session.json');
  if (!existsSync(f)) return null;
  try {
    const raw = JSON.parse(readFileSync(f, 'utf8')) as Partial<BridgeSessionInfo>;
    if (typeof raw.url === 'string' && typeof raw.token === 'string') return raw as BridgeSessionInfo;
  } catch { /* ignore */ }
  return null;
}

async function reserveLocalPort(): Promise<number> {
  const srv = createServer();
  try {
    srv.listen(0, '127.0.0.1');
    await once(srv, 'listening');
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('Não foi possível reservar uma porta local para o Bridge.');
    return addr.port;
  } finally {
    srv.close();
  }
}

let launchPromise: Promise<void> | null = null;
let managedChild: ChildProcess | null = null;
let managedRunning = false;
let managedLastError: string | null = null;

export function stopManagedPreviewProcess(): void {
  if (managedChild && !managedChild.killed) {
    try { managedChild.kill(); } catch { /* ignore */ }
  }
  managedChild = null;
  managedRunning = false;
}

export async function getManagedRuntimeStatus(repoRoot: string): Promise<ManagedRuntimeStatus> {
  const target = activeMinecraftTarget(repoRoot);
  const bundled = findBundledBridgeJar(repoRoot);
  const runtimeDir = findPreviewRuntimeDir(repoRoot);
  const jdk = await findJdk21();
  return {
    mode: target.mode,
    instancePath: target.path,
    java21: jdk?.version ?? null,
    bridgeBundled: bundled ? basename(bundled) : null,
    previewRuntimeBundled: !!runtimeDir,
    toolchainPrepared: runtimeDir ? !!readValidLaunchPlan(toolchainDir(runtimeDir)) : false,
    launchRunning: managedRunning,
    lastError: managedLastError,
  };
}

export async function checkMinecraftConnection(repoRoot: string, pending = false): Promise<{
  state: 'connected' | 'external' | 'managed';
  mode: 'managed' | 'external';
  instancePath: string;
  session?: BridgeSessionInfo;
  hello?: Record<string, unknown>;
}> {
  const target = activeMinecraftTarget(repoRoot);
  const session = readBridgeSession(target.path);
  if (session) {
    try {
      const resp = await fetch(new URL('/v1/hello', session.url), {
        headers: { Authorization: `Bearer ${session.token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(1500),
      });
      if (resp.ok) {
        const hello = (await resp.json()) as Record<string, unknown>;
        if (hello.protocol !== 1 || hello.minecraft !== '1.21.1' || hello.loader !== 'neoforge') {
          throw new Error(`Instância incompatível (MC ${String(hello.minecraft ?? '?')} / ${String(hello.loader ?? '?')} / protocolo ${String(hello.protocol ?? '?')}). WorldForge exige Minecraft 1.21.1, NeoForge e Bridge protocolo 1.`);
        }
        return { state: 'connected', mode: target.mode, instancePath: target.path, session, hello };
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('Instância incompatível')) throw e;
    }
  }
  if (pending && !target.external && managedLastError) throw new Error(managedLastError);
  return { state: target.external ? 'external' : 'managed', mode: target.mode, instancePath: target.path };
}

export async function launchOrConnectMinecraft(repoRoot: string): Promise<{
  state: 'connected' | 'external' | 'launcher';
  mode: 'managed' | 'external';
  instancePath: string;
  session?: BridgeSessionInfo;
  hello?: Record<string, unknown>;
}> {
  const current = await checkMinecraftConnection(repoRoot);
  if (current.state === 'connected' || current.state === 'external') {
    return { ...current, state: current.state };
  }

  if (!launchPromise && !managedRunning) {
    launchPromise = (async () => {
      managedLastError = null;
      const gameDir = current.instancePath;
      mkdirSync(gameDir, { recursive: true });
      installBridgeToInstance(repoRoot, gameDir);
      const { plan, projectDir } = await prepareManagedToolchain(repoRoot, gameDir);
      const cpFile = join(projectDir, 'java-classpath.args');
      const cpTmp = cpFile + '.tmp';
      const sepChar = isWin ? ';' : ':';
      const escaped = plan.classpath.join(sepChar).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
      writeFileSync(cpTmp, `-classpath\n"${escaped}"\n`);
      renameSync(cpTmp, cpFile);
      const port = await reserveLocalPort();
      const startedAt = Date.now();
      managedRunning = true;
      try {
        const child = spawnLogged(
          plan.java,
          [...plan.jvm, `-Dworldforge.bridge.port=${port}`, `@${cpFile}`, plan.mainClass, ...plan.args],
          gameDir,
          join(gameDir, 'worldforge-client.log'),
          { ...process.env, ...plan.env },
          true,
        );
        managedChild = child;
        await once(child, 'spawn');
        child.once('exit', (code) => {
          managedRunning = false;
          managedChild = null;
          if (code !== 0 && Date.now() - startedAt < 180_000) {
            managedLastError = `O cliente NeoForge encerrou antes da conexão (código ${code ?? '?'}). Consulte ${join(gameDir, 'worldforge-client.log')}.`;
          }
        });
        child.unref();
      } catch (e) {
        managedRunning = false;
        managedChild = null;
        throw e;
      }
    })().finally(() => {
      launchPromise = null;
    });
  }
  if (launchPromise) await launchPromise;
  return { state: 'launcher', mode: 'managed', instancePath: current.instancePath };
}

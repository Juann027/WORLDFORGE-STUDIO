import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createProject, parseProject, selectiveExport, serializeProject, sha256 } from '../src';
import { startServer } from '../../../apps/editor/server/standalone';
import { getManagedRuntimeStatus, inspectExternalInstance, installBridgeToInstance } from '../../../apps/editor/server/minecraftRuntime';

const REPO = resolve(import.meta.dirname, '../../..');
const tmpDirs: string[] = [];
const mkTmp = (prefix: string) => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d; };

afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

describe('WorldForge 1.4.1 — Desktop Recovery, Runtime & AI Connectivity', () => {
  it('standalone server: localhost-only, session cookie auth, WF_API_TOKEN on /api/ai, observable activity, and manual save-session without ID conflicts', async () => {
    const ws = mkTmp('wf141-ws-');
    const dist = mkTmp('wf141-dist-');
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>WF</title>');
    const prevWs = process.env.WF_WORKSPACE;
    const prevTok = process.env.WF_API_TOKEN;
    process.env.WF_WORKSPACE = ws;
    process.env.WF_API_TOKEN = 'test-local-token-141';
    const secret = '0123456789abcdef0123456789abcdef';

    const srv = await startServer({ dist, repoRoot: REPO, port: 0, sessionSecret: secret });
    try {
      expect(srv.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/session\/0123456789abcdef0123456789abcdef$/);
      const base = srv.url.replace(`/session/${secret}`, '');

      // 1. /api/health accessible locally
      const health = await (await fetch(`${base}/api/health`)).json() as { ok: boolean; version: string };
      expect(health.ok).toBe(true);
      expect(health.version).toBe('1.5.0');

      // 2. UI/workspace routes require desktop session cookie
      expect((await fetch(`${base}/api/projects`)).status).toBe(401);
      const mount = await fetch(srv.url, { redirect: 'manual' });
      expect(mount.status).toBe(303);
      const cookie = mount.headers.get('set-cookie')?.split(';')[0] ?? '';
      expect(cookie).toBe(`wf_desktop=${secret}`);
      expect((await fetch(`${base}/api/projects`, { headers: { Cookie: cookie } })).status).toBe(200);

      // 3. /api/ai/* requires Bearer token when WF_API_TOKEN is set
      expect((await fetch(`${base}/api/ai/status`)).status).toBe(401);
      const aiHeaders = { Authorization: 'Bearer test-local-token-141', 'Content-Type': 'application/json', 'X-WF-Agent': 'vitest-agent' };
      const st0 = await (await fetch(`${base}/api/ai/status`, { headers: aiHeaders })).json() as { ok: boolean; localhostOnly: boolean; toolCount: number; mcpConfig: { mcpServers: Record<string, unknown> } };
      expect(st0.ok).toBe(true);
      expect(st0.localhostOnly).toBe(true);
      expect(st0.toolCount).toBeGreaterThanOrEqual(20);
      expect(st0.mcpConfig.mcpServers.worldforge).toBeTruthy();

      // 4. Repeated Blueprint / project imports saved via save-session get independent storageIds without ID conflict, preserving Minecraft namespace
      const bpProj = createProject({ id: 'same_bp', name: 'Repeated BP', namespace: 'respectcraft', goal: 'test' });
      const raw = serializeProject(bpProj);
      const save1 = await (await fetch(`${base}/api/projects/save-session`, {
        method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: raw, expectedDisk: null, binaries: {}, baseline: raw }),
      })).json() as { storageId: string; sha256: string };
      const save2 = await (await fetch(`${base}/api/projects/save-session`, {
        method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: raw, expectedDisk: null, binaries: {}, baseline: raw }),
      })).json() as { storageId: string; sha256: string };
      expect(save1.storageId).not.toBe(save2.storageId);
      const opened1 = parseProject(await (await fetch(`${base}/api/projects/${save1.storageId}`, { headers: { Cookie: cookie } })).text());
      const opened2 = parseProject(await (await fetch(`${base}/api/projects/${save2.storageId}`, { headers: { Cookie: cookie } })).text());
      expect(opened1.meta.namespace).toBe('respectcraft');
      expect(opened2.meta.namespace).toBe('respectcraft');

      // Updating existing storageId checks expectedDisk sha256
      const stale = await fetch(`${base}/api/projects/save-session`, {
        method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: raw, storageId: save1.storageId, expectedDisk: '0'.repeat(64), binaries: {} }),
      });
      expect(stale.status).toBe(409);

      // 5. Observable AI activity via /api/ai/call
      const callRes = await (await fetch(`${base}/api/ai/call`, {
        method: 'POST', headers: aiHeaders,
        body: JSON.stringify({ tool: 'list_operations', args: {} }),
      })).json() as { ok: boolean };
      expect(callRes.ok).toBe(true);
      const st1 = await (await fetch(`${base}/api/ai/status`, { headers: aiHeaders })).json() as { recentActivity: { tool: string; client: string; ok: boolean }[] };
      expect(st1.recentActivity[0]).toMatchObject({ tool: 'list_operations', client: 'vitest-agent', ok: true });
    } finally {
      srv.close();
      if (prevWs === undefined) delete process.env.WF_WORKSPACE; else process.env.WF_WORKSPACE = prevWs;
      if (prevTok === undefined) delete process.env.WF_API_TOKEN; else process.env.WF_API_TOKEN = prevTok;
    }
  });

  it('Managed Development Preview & External Minecraft Instance detection, compatibility errors, and Bridge installation', async () => {
    const rt = await getManagedRuntimeStatus(REPO);
    expect(rt.previewRuntimeBundled).toBe(true);

    // Compatible external NeoForge 1.21.1 instance (no Prism required)
    const ext = mkTmp('wf141-ext-');
    mkdirSync(join(ext, 'mods'), { recursive: true });
    mkdirSync(join(ext, 'worldforge-bridge'), { recursive: true });
    writeFileSync(join(ext, 'mmc-pack.json'), JSON.stringify({
      formatVersion: 1,
      components: [{ uid: 'net.minecraft', version: '1.21.1' }, { uid: 'net.neoforged', version: '21.1.267' }],
    }));
    writeFileSync(join(ext, 'mods', 'respectcraft-1.0.0.jar'), 'fake-mod');
    writeFileSync(join(ext, 'mods', 'worldforge_bridge-1.1.0.jar'), 'old-bridge');
    writeFileSync(join(ext, 'worldforge-bridge', 'session.json'), JSON.stringify({ url: 'http://127.0.0.1:47823', token: 'abc' }));

    const info = inspectExternalInstance(REPO, ext);
    expect(info.exists).toBe(true);
    expect(info.compatible).toBe(true);
    expect(info.minecraftVersion).toBe('1.21.1');
    expect(info.neoforgeVersion).toBe('21.1.267');
    expect(info.mods.map((m) => m.file)).toContain('respectcraft-1.0.0.jar');
    expect(info.bridgeInstalled).toBe('worldforge_bridge-1.1.0.jar');
    expect(info.sessionFound).toBe(true);

    // Incompatible instance (wrong MC version) gives clear error
    const bad = mkTmp('wf141-bad-');
    writeFileSync(join(bad, 'mmc-pack.json'), JSON.stringify({
      formatVersion: 1,
      components: [{ uid: 'net.minecraft', version: '1.20.1' }, { uid: 'net.neoforged', version: '20.4.1' }],
    }));
    const badInfo = inspectExternalInstance(REPO, bad);
    expect(badInfo.compatible).toBe(false);
    expect(badInfo.compatibilityErrors.length).toBe(2);

    // Bridge installation disables old Bridge JAR without deleting it
    const fakeRepo = mkTmp('wf141-repo-');
    mkdirSync(join(fakeRepo, 'bridge', 'build', 'libs'), { recursive: true });
    writeFileSync(join(fakeRepo, 'bridge', 'build', 'libs', 'worldforge_bridge-1.4.1.jar'), 'new-bridge-141');
    const installed = installBridgeToInstance(fakeRepo, ext);
    expect(installed.ok).toBe(true);
    expect(installed.jarName).toBe('worldforge_bridge-1.4.1.jar');
    expect(installed.disabled).toEqual(['worldforge_bridge-1.1.0.jar']);
    expect(existsSync(join(ext, 'mods', 'worldforge_bridge-1.1.0.jar.disabled'))).toBe(true);
    expect(readdirSync(join(ext, 'mods'))).toContain('respectcraft-1.0.0.jar');
  });

  it('Inverted Realm acceptance: lossless import, AI proposal review/approve/reject, and selective export preserving RespectCraft refs', async () => {
    const ws = mkTmp('wf141-ir-');
    const dist = mkTmp('wf141-ir-dist-');
    writeFileSync(join(dist, 'index.html'), '<!doctype html>');
    const prevWs = process.env.WF_WORKSPACE;
    const prevTok = process.env.WF_API_TOKEN;
    process.env.WF_WORKSPACE = ws;
    delete process.env.WF_API_TOKEN;

    const srv = await startServer({ dist, repoRoot: REPO, port: 0 });
    try {
      const irRaw = readFileSync(join(REPO, 'examples/inverted-realm/worldforge.project.json'), 'utf8');
      const saved = await (await fetch(`${srv.url}/api/projects/save-session`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: irRaw, expectedDisk: null, binaries: {}, baseline: irRaw }),
      })).json() as { storageId: string; sha256: string };

      // Propose a small AI modification (shift floating islands by -10)
      const prop = await (await fetch(`${srv.url}/api/ai/call`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'propose_worldgen_patch',
          args: {
            project: saved.storageId,
            title: 'Lower Inverted Realm floating islands by 10 blocks',
            patch: {
              format: 'worldforge-patch', version: 1,
              ops: [{ op: 'component.shift', dimension: 'respectcraft:inverted_realm', dy: -10 }],
            },
          },
        }),
      })).json() as { ok: boolean; result: { proposal: string; touched: string[] } };
      expect(prop.ok).toBe(true);
      expect(prop.result.proposal).toBeTruthy();

      // Propose a second modification and reject it
      const prop2 = await (await fetch(`${srv.url}/api/ai/call`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'propose_worldgen_patch',
          args: {
            project: saved.storageId,
            title: 'Rejected shift +20',
            patch: {
              format: 'worldforge-patch', version: 1,
              ops: [{ op: 'component.shift', dimension: 'respectcraft:inverted_realm', dy: 20 }],
            },
          },
        }),
      })).json() as { ok: boolean; result: { proposal: string } };
      expect(prop2.ok).toBe(true);

      // Project on disk MUST remain unchanged before approval
      const diskBefore = readFileSync(join(ws, 'projects', saved.storageId, 'worldforge.project.json'), 'utf8');
      expect(sha256(diskBefore)).toBe(saved.sha256);

      // Reject second proposal and approve first as human (same-origin)
      const host = new URL(srv.url).host;
      const rejected = await (await fetch(`${srv.url}/api/ai/call`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://${host}` },
        body: JSON.stringify({ tool: 'review_proposal', args: { project: saved.storageId, proposal: prop2.result.proposal, decision: 'reject' } }),
      })).json() as { ok: boolean };
      expect(rejected.ok).toBe(true);

      const approved = await (await fetch(`${srv.url}/api/ai/call`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://${host}` },
        body: JSON.stringify({ tool: 'review_proposal', args: { project: saved.storageId, proposal: prop.result.proposal, decision: 'approve' } }),
      })).json() as { ok: boolean; result: { revision: number; touched: string[] } };
      expect(approved.ok).toBe(true);
      expect(approved.result.revision).toBeGreaterThan(0);

      // Selective export contains ONLY the approved modified noise_settings and preserves all RespectCraft registry IDs
      const afterProj = parseProject(readFileSync(join(ws, 'projects', saved.storageId, 'worldforge.project.json'), 'utf8'));
      const modFiles = selectiveExport(afterProj, 'modified').files;
      const paths = Object.keys(modFiles).filter((k) => k.startsWith('files/'));
      expect(paths).toEqual(['files/data/respectcraft/worldgen/noise_settings/inverted_realm.json']);
      const nsText = String(modFiles[paths[0]]);
      expect(nsText).toContain('respectcraft:');
    } finally {
      srv.close();
      if (prevWs === undefined) delete process.env.WF_WORKSPACE; else process.env.WF_WORKSPACE = prevWs;
      if (prevTok === undefined) delete process.env.WF_API_TOKEN; else process.env.WF_API_TOKEN = prevTok;
    }
  });
});

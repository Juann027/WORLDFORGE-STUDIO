import { useEffect, useRef, useState } from 'react';
import {
  createProject,
  effectiveDependencies,
  serializeProject,
  type Project,
  type Issue,
} from '@worldforge/project-core';
import { portableKinds, type Kind } from '../../../../packages/project-core/src/blueprintSchema';
import {
  limits,
  reviewBlueprint,
  type Decisions,
  type ExchangeInput,
} from '../../../../packages/project-core/src/blueprint';
import { creationKit } from '../../../../packages/project-core/src/creationKit';
import { readExchange } from '../../../../packages/project-core/src/portablePackage';
import { downloadZip } from '../lib/files';
import { workspace, type CatalogInfo } from '../lib/workspace';
import { useEditor } from '../state/context';
import { Modal } from './Modal';

type Review = ReturnType<typeof reviewBlueprint>;
const split = (s: string) =>
  s
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
export function PortableDialog({
  kit,
  close,
  load,
}: {
  kit: boolean;
  close: () => void;
  load: (p: Project, label: string) => Promise<void>;
}) {
  const ed = useEditor();
  const [catalogs, setCatalogs] = useState<CatalogInfo[]>([]);
  const [catalog, setCatalog] = useState(String(ed.project.meta.contentCatalog ?? ''));
  const [mods, setMods] = useState(''),
    [registries, setRegistries] = useState('');
  const [modules, setModules] = useState<Kind[]>([...portableKinds]),
    [dims, setDims] = useState('');
  const [context, setContext] = useState(false),
    [fresh, setFresh] = useState(false);
  const [ns, setNs] = useState(ed.project.meta.namespace),
    [pid, setPid] = useState(ed.project.meta.id + '_novo');
  const [input, setInput] = useState<ExchangeInput>({ text: '', assets: [] });
  const [review, setReview] = useState<Review>(),
    [choices, setChoices] = useState<Decisions>({});
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const current = useRef(ed.project);
  current.current = ed.project;
  const reviewed = useRef<Project>();
  useEffect(() => {
    if (ed.workspaceOk)
      workspace
        .catalogs()
        .then((r) => setCatalogs(r.catalogs))
        .catch((e) => setError(e.message));
  }, [ed.workspaceOk]);
  function invalidate() {
    setReview(undefined);
    setChoices({});
    setError('');
  }
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
      setReview(undefined);
    } finally {
      setBusy(false);
    }
  }
  const target = () => {
    if (!fresh) return ed.project;
    if (!/^[a-z0-9_-]{1,64}$/.test(pid) || !/^[a-z0-9_-]{1,64}$/.test(ns) || pid === ed.project.meta.id)
      throw new Error('Escolha um ID novo e um namespace válido.');
    return createProject({ id: pid, name: pid, namespace: ns });
  };
  async function inspect(decisions: Decisions) {
    const base = target();
    const result = reviewBlueprint(base, input, fresh ? {} : Object.fromEntries(ed.binaries), decisions);
    if (catalog) {
      try {
        const response = await fetch('/api/catalogs/' + encodeURIComponent(catalog) + '/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: serializeProject(result.project),
        });
        if (!response.ok) throw new Error('Catálogo indisponível');
        const data = (await response.json()) as { contentRefs: Project['contentRefs']; issues: Issue[] };
        result.project.contentRefs = data.contentRefs;
        result.project.meta.contentCatalog = catalog;
        result.issues.push(...data.issues);
      } catch {
        result.issues.push({
          level: 'warning',
          path: 'catalog',
          message: 'Catálogo indisponível. Referências externas sem verificação.',
        });
      }
    } else
      result.issues.push({
        level: 'warning',
        path: 'catalog',
        message: 'Sem catálogo. Referências externas sem verificação.',
      });
    if (!ed.workspaceOk && Object.keys(result.binaries).length)
      result.issues.push({
        level: 'error',
        path: 'assets',
        message: 'Abra o editor com o workspace para persistir os binários no autosave.',
      });
    result.dependencies = effectiveDependencies(result.project);
    reviewed.current = ed.project;
    setChoices(decisions);
    setReview(result);
  }
  async function confirm() {
    if (!review || review.conflicts.length || review.issues.some((i) => i.level === 'error')) return;
    if (current.current !== reviewed.current) throw new Error('O projeto mudou. Revise novamente.');
    const base = target();
    if (fresh && ed.workspaceOk && (await workspace.projectSha(pid)) !== null)
      throw new Error('ID de projeto já existe.');
    for (const [path, bytes] of Object.entries(review.binaries))
      await workspace.putAsset(base.meta.id, path, bytes, true);
    if (current.current !== reviewed.current) throw new Error('O projeto mudou. Revise novamente.');
    if (fresh) await load(base, 'Novo projeto para Blueprint');
    ed.addBinaries(review.binaries);
    ed.apply('Importar Blueprint ' + new Date().toISOString(), () => review.project);
    close();
  }
  async function exportKit() {
    let snapshot;
    if (catalog) {
      const query = new URLSearchParams();
      for (const [k, v] of [
        ['mod', mods],
        ['registry', registries],
        ['dimension', dims],
      ])
        for (const id of split(v)) query.append(k, id);
      const res = await fetch('/api/catalogs/' + encodeURIComponent(catalog) + '/portable?' + query);
      if (!res.ok) throw new Error('Não foi possível ler o catálogo.');
      snapshot = await res.json();
    }
    await downloadZip(
      'WorldForge-Creation-Kit.zip',
      creationKit(ed.project, snapshot, { context, modules, dimensions: split(dims) }),
    );
    close();
  }
  return (
    <Modal
      wide
      title={kit ? 'Exportar AI Creation Kit' : 'Importar AI Blueprint ou pacote de assets'}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <fieldset disabled={busy}>
        <label>
          Catálogo{' '}
          <select
            value={catalog}
            onChange={(e) => {
              setCatalog(e.target.value);
              invalidate();
            }}
          >
            <option value="">Sem catálogo</option>
            {catalogs.map((c) => (
              <option key={c.id}>{c.id}</option>
            ))}
          </select>
        </label>
        {kit ? (
          <>
            <label>
              Mods (IDs separados por vírgula)
              <input value={mods} onChange={(e) => setMods(e.target.value)} />
            </label>
            <label>
              Registries (ex. block, biome, tag:block)
              <input value={registries} onChange={(e) => setRegistries(e.target.value)} />
            </label>
            <label>
              Dimensões (IDs completos)
              <input value={dims} onChange={(e) => setDims(e.target.value)} />
            </label>
            <div>Módulos</div>
            {portableKinds.map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={modules.includes(k)}
                  onChange={(e) => setModules(e.target.checked ? [...modules, k] : modules.filter((v) => v !== k))}
                />
                {k}
              </label>
            ))}
            <label>
              <input type="checkbox" checked={context} onChange={(e) => setContext(e.target.checked)} /> Incluir
              IDs do projeto atual
            </label>
            <button disabled={!modules.length} onClick={() => run(exportKit)}>
              Baixar Creation Kit
            </button>
          </>
        ) : (
          <>
            <label>
              Blueprint JSON ou pacote ZIP
              <input
                type="file"
                accept=".json,.zip"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f)
                    void run(async () => {
                      invalidate();
                      setInput({ text: '', assets: [] });
                      const zip = /\.zip$/i.test(f.name);
                      if (f.size > (zip ? limits.archive : limits.json))
                        throw new Error('Arquivo excede o limite.');
                      setInput(await readExchange(new Uint8Array(await f.arrayBuffer()), zip));
                    });
                }}
              />
            </label>
            <label>
              Colar ou editar JSON
              <textarea
                rows={5}
                value={input.text}
                onChange={(e) => {
                  setInput({ ...input, text: e.target.value });
                  invalidate();
                }}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={fresh}
                onChange={(e) => {
                  setFresh(e.target.checked);
                  invalidate();
                }}
              />{' '}
              Importar como novo projeto
            </label>
            {fresh && (
              <>
                <label>
                  ID do novo projeto
                  <input
                    value={pid}
                    onChange={(e) => {
                      setPid(e.target.value);
                      invalidate();
                    }}
                  />
                </label>
                <label>
                  Namespace
                  <input
                    value={ns}
                    onChange={(e) => {
                      setNs(e.target.value);
                      invalidate();
                    }}
                  />
                </label>
              </>
            )}
            <button disabled={!input.text} onClick={() => run(() => inspect(choices))}>
              Revisar Blueprint
            </button>
            {review && (
              <section aria-label="Revisão">
                <h3>Alterações</h3>
                <pre>{review.changes.join('\n') || 'Nenhuma alteração'}</pre>
                {Object.entries(review.edits).map(([key, changes]) => (
                  <details key={key}>
                    <summary>
                      {key}: {changes.length} campos
                    </summary>
                    <pre>{JSON.stringify(changes, null, 2)}</pre>
                  </details>
                ))}
                <p>Dependências: {review.dependencies.map((d) => d.id + ' ' + d.versionRange).join(', ')}</p>
                {review.issues.map((i, n) => (
                  <p className={i.level === 'error' ? 'err' : 'hint'} key={n}>
                    {i.path} · {i.message}
                  </p>
                ))}
                {review.conflicts.map((k) => (
                  <p key={k}>
                    Conflito <code>{k}</code>{' '}
                    {(['keep', 'replace'] as const).map((a) => (
                      <button key={a} onClick={() => run(() => inspect({ ...choices, [k]: a }))}>
                        {a === 'keep' ? 'Manter atual' : 'Substituir'}
                      </button>
                    ))}
                  </p>
                ))}
                <button
                  className="primary"
                  disabled={!!review.conflicts.length || review.issues.some((i) => i.level === 'error')}
                  onClick={() => run(confirm)}
                >
                  Confirmar importação
                </button>
              </section>
            )}
          </>
        )}
      </fieldset>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

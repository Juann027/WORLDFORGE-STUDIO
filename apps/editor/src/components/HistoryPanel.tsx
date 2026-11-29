import { useEditor } from '../state/context';

export function HistoryPanel() {
  const ed = useEditor();
  const h = ed.history;
  const all = [...h.past, h.present, ...h.future];
  const cur = h.past.length;
  return (
    <section className="panel history">
      <div className="panel-head">Histórico
        <span><button className="icon tiny" disabled={!h.past.length} onClick={ed.undo} title="Desfazer (Ctrl+Z)">↶</button><button className="icon tiny" disabled={!h.future.length} onClick={ed.redo} title="Refazer (Ctrl+Y)">↷</button></span>
      </div>
      <ol className="hist">
        {all.map((s, i) => <li key={i} className={i === cur ? 'cur' : i > cur ? 'future' : ''} onClick={() => ed.jump(i)}>{s.label}</li>).reverse()}
      </ol>
    </section>
  );
}

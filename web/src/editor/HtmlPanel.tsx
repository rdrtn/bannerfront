import { HTML_OVERRIDE_MAX, type ProjectDocument } from '@bannerfront/shared';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { copyText } from '../clipboard';
import { useDialog, useToast } from '../Feedback';
import { SortTh, useSortedRows } from '../sort';
import type { ExportReportView } from './Panels';

const kb = (bytes: number) => `${(bytes / 1000).toFixed(1).replace('.', ',')} KB`;

interface PreviewData {
  report: ExportReportView;
  generatedHtml: string | null;
  generatedHash: string | null;
}

interface Props {
  projectId: string;
  doc: ProjectDocument;
  readOnly: boolean;
  onDoc(fn: (d: ProjectDocument) => ProjectDocument, coalesce?: string): void;
}

/**
 * Aba HTML: o HTML final da peça (editável; o que for editado vai no ZIP no lugar do gerado)
 * e o peso total com os recursos (imagens) do pacote. Usa o rascunho do editor, sem precisar salvar.
 */
export function HtmlPanel({ projectId, doc, readOnly, onDoc }: Props) {
  const toast = useToast();
  const dialog = useDialog();
  const override = doc.htmlOverride;

  // ----- conferência do rascunho (gera o HTML e o peso no servidor) -----
  const [data, setData] = useState<PreviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      api<PreviewData>('POST', `/api/projects/${projectId}/export/preview`, { document: doc })
        .then((r) => {
          if (ctrl.signal.aborted) return;
          setData(r);
          setError(null);
        })
        .catch((err) => !ctrl.signal.aborted && setError(errorMessage(err)))
        .finally(() => !ctrl.signal.aborted && setLoading(false));
    }, 700);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [projectId, doc, reload]);

  const generated = data?.generatedHtml ?? null;
  const generatedHash = data?.generatedHash ?? null;

  // ----- editor de texto -----
  const [text, setText] = useState<string>(override?.html ?? '');
  const committed = useRef<string | null>(override?.html ?? null);
  const dirtyText = useRef(false);

  // Mostra o gerado quando ainda não há edição; acompanha mudanças vindas de fora (desfazer, regerar).
  useEffect(() => {
    if (dirtyText.current) return;
    if (override) {
      if (override.html !== committed.current) committed.current = override.html;
      setText(override.html);
    } else if (generated !== null) {
      committed.current = null;
      setText(generated);
    }
  }, [override, generated]);

  const commit = (value: string) => {
    dirtyText.current = false;
    if (readOnly || generated === null) return;
    if (value === generated && !override) return;
    if (value === generated) {
      committed.current = null;
      onDoc(({ htmlOverride: _drop, ...rest }) => rest as ProjectDocument, 'html');
      return;
    }
    if (value.length === 0 || value.length > HTML_OVERRIDE_MAX) return;
    committed.current = value;
    onDoc((d) => ({ ...d, htmlOverride: { html: value, baseHash: d.htmlOverride?.baseHash ?? generatedHash ?? '' } }), 'html');
  };

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onType = (value: string) => {
    setText(value);
    dirtyText.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(value), 900);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const edited = !!override;
  const stale = edited && generatedHash !== null && override.baseHash !== generatedHash;
  const tooBig = text.length > HTML_OVERRIDE_MAX;

  const restore = async () => {
    const ok = await dialog.confirm({
      title: 'Voltar ao HTML gerado',
      message: 'O HTML editado à mão será descartado e o ZIP volta a usar o HTML gerado a partir do desenho. Dá para desfazer com Ctrl+Z.',
      confirmLabel: 'Descartar edição',
      danger: true,
    });
    if (!ok) return;
    clearTimeout(timer.current);
    dirtyText.current = false;
    committed.current = null;
    onDoc(({ htmlOverride: _drop, ...rest }) => rest as ProjectDocument, 'html');
    if (generated !== null) setText(generated);
  };

  const keepEdited = () => {
    if (generatedHash === null) return;
    onDoc((d) => (d.htmlOverride ? { ...d, htmlOverride: { ...d.htmlOverride, baseHash: generatedHash } } : d), 'html');
    toast('Mantendo o HTML editado.', 'info');
  };

  const report = data?.report ?? null;
  const imageFiles = report?.files.filter((f) => f.name !== 'index.html') ?? [];
  // O index.html fica sempre no topo; a ordenação vale para as imagens.
  const fileSort = useSortedRows(imageFiles, { name: (f) => f.name, bytes: (f) => f.bytes });
  const images = fileSort.sorted;
  const html = report?.files.find((f) => f.name === 'index.html');

  return (
    <div className="props html-panel">
      <section className="sec">
        <h3>HTML da peça</h3>
        <div className="html-status">
          <span className={`pill ${edited ? 'edited' : 'auto'}`}>{edited ? 'Editado à mão' : 'Gerado automaticamente'}</span>
          <span className="muted small">{kb(new Blob([text]).size)}</span>
        </div>
        {!edited && <p className="muted small">Este é o index.html do ZIP. Se você alterar o texto abaixo, a sua versão passa a valer na exportação no lugar do HTML gerado.</p>}
        {stale && (
          <div className="html-stale">
            <p>O desenho mudou depois da sua edição. O ZIP está levando o HTML editado, <strong>sem as mudanças mais recentes</strong>.</p>
            {!readOnly && (
              <div className="row">
                <button type="button" onClick={() => void restore()}>Regerar a partir do desenho</button>
                <button type="button" onClick={keepEdited}>Manter o editado</button>
              </div>
            )}
          </div>
        )}
        {error && <p className="error">{error}</p>}
        {report && report.errors.length > 0 && generated === null ? (
          report.errors.map((e, i) => <p key={i} className="error">{e}</p>)
        ) : (
          <textarea
            className="html-editor"
            value={text}
            spellCheck={false}
            wrap="off"
            readOnly={readOnly}
            disabled={generated === null && !override}
            aria-label="HTML da peça"
            placeholder={loading ? 'Gerando o HTML…' : ''}
            onChange={(e) => onType(e.target.value)}
            onBlur={() => {
              clearTimeout(timer.current);
              if (dirtyText.current) commit(text);
            }}
          />
        )}
        {tooBig && <p className="error">O HTML passou do limite de {kb(HTML_OVERRIDE_MAX)}: a edição não é salva até ficar menor.</p>}
        <div className="row html-actions">
          <button
            type="button"
            disabled={!text}
            onClick={async () => toast((await copyText(text)) ? 'HTML copiado.' : 'Não foi possível copiar.', 'info')}
          >
            Copiar HTML
          </button>
          {!readOnly && edited && (
            <button type="button" onClick={() => void restore()}>Voltar ao HTML gerado</button>
          )}
        </div>
      </section>

      <section className="sec">
        <h3>Peso e recursos</h3>
        <div className="row">
          <button type="button" disabled={loading} onClick={() => setReload((n) => n + 1)}>{loading ? 'Atualizando…' : 'Atualizar'}</button>
          <span className="muted small">Conta o rascunho do editor (não precisa salvar).</span>
        </div>
        {report && report.files.length > 0 && (
          <div className={`weight${report.overBudget ? ' over' : ''}`}>
            <div className="bar-bg"><div className="bar-fg" style={{ width: `${Math.min(100, (report.totalBytes / Math.max(1, report.maxBytes)) * 100)}%` }} /></div>
            <p>
              <strong>{kb(report.totalBytes)}</strong> de {kb(report.maxBytes)} permitidos
              {report.overBudget ? ' — acima do limite' : ' — dentro do limite'}
            </p>
            <table className="files">
              <thead>
                <tr>
                  <SortTh label="Recurso" sortKey="name" sort={fileSort.sort} onSort={fileSort.onSort} />
                  <SortTh label="Peso" sortKey="bytes" firstDir="desc" className="right" sort={fileSort.sort} onSort={fileSort.onSort} />
                </tr>
              </thead>
              <tbody>
                {html && (
                  <tr>
                    <td>
                      index.html
                      <div className="muted small">{edited ? 'HTML editado à mão' : 'HTML gerado (CSS, JS e vetores dentro)'}</div>
                    </td>
                    <td className="right">{kb(html.bytes)}</td>
                  </tr>
                )}
                {images.map((f) => (
                  <tr key={f.name}>
                    <td>
                      {f.name}
                      {f.layers && f.layers.length > 0 && <div className="muted small">Imagem usada em: {f.layers.join(', ')}</div>}
                    </td>
                    <td className="right">{kb(f.bytes)}</td>
                  </tr>
                ))}
                {images.length === 0 && (
                  <tr><td colSpan={2} className="muted small">Nenhuma imagem externa: o pacote é só o index.html.</td></tr>
                )}
              </tbody>
            </table>
            {report.imageQuality !== null && report.imageQuality < 88 && (
              <p className="muted small">As imagens foram comprimidas (qualidade {report.imageQuality}) para caber no limite.</p>
            )}
            <p className="muted small">Soma dos arquivos sem compressão, como o limite do formato conta.</p>
          </div>
        )}
        {report?.errors.map((e, i) => <p key={i} className="error">{e}</p>)}
        {report?.warnings.map((w, i) => <p key={i} className="warn">⚠ {w}</p>)}
        {!report && !error && <p className="muted small">{loading ? 'Calculando…' : ''}</p>}
      </section>
    </div>
  );
}

import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Download,
  ArrowUpRight,
  Save,
  FileQuestion,
  FolderOpen,
  FilePlus2,
  Paperclip,
} from 'lucide-react'
import {
  api,
  Context,
  Icon,
  Button,
  Empty,
  showError,
  type DataTab,
} from './common'
import {
  suffix,
  basename,
  imageExt,
  sheetExt,
  type FileData,
} from '../shared/domain'
import { decode, word, pdf, sheets, type Sheets } from './lib/reader'
import type { PDFDocumentProxy } from 'pdfjs-dist'

export function MarkdownView({ text }: { text: string }) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children }) => <span>{children}</span>,
          img: ({ alt }) => <span>{alt || '外部图片已屏蔽'}</span>,
          table: ({ children }) => (
            <div className="table-wrap">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}
function PdfView({ data }: { data: Uint8Array }) {
  const [doc, set] = useState<PDFDocumentProxy>(),
    [page, go] = useState(1),
    [zoom, scale] = useState(1),
    [err, error] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let active = true,
      loaded: PDFDocumentProxy | undefined
    pdf(data)
      .then((d) => {
        if (active) {
          loaded = d
          set(d)
        } else void d.loadingTask.destroy()
      })
      .catch((e) => error(showError(e)))
    return () => {
      active = false
      void loaded?.loadingTask.destroy()
    }
  }, [data])
  useEffect(() => {
    if (!doc) return
    let active = true,
      job: { cancel: () => void } | undefined
    doc
      .getPage(page)
      .then((p) => {
        const el = canvas.current
        if (!active || !el) return
        const factor = Math.min(window.devicePixelRatio || 1, 2)
        const viewport = p.getViewport({ scale: zoom * factor })
        el.width = viewport.width
        el.height = viewport.height
        el.style.width = viewport.width / factor + 'px'
        el.style.height = viewport.height / factor + 'px'
        const task = p.render({ canvas: el, viewport })
        job = task
        return task.promise
      })
      .catch((e) => {
        if (active) error(showError(e))
      })
    return () => {
      active = false
      job?.cancel()
    }
  }, [doc, page, zoom])
  return (
    <>
      <div className="pdf-bar">
        <Icon title="上一页" disabled={page <= 1} onClick={() => go(page - 1)}>
          <ChevronLeft />
        </Icon>
        <span>
          {page} / {doc?.numPages || '—'}
        </span>
        <Icon
          title="下一页"
          disabled={!doc || page >= doc.numPages}
          onClick={() => go(page + 1)}
        >
          <ChevronRight />
        </Icon>
        <i />
        <Icon
          title="缩小"
          disabled={zoom <= 0.5}
          onClick={() => scale(zoom - 0.25)}
        >
          <Minus />
        </Icon>
        <span>{Math.round(zoom * 100)}%</span>
        <Icon
          title="放大"
          disabled={zoom >= 3}
          onClick={() => scale(zoom + 0.25)}
        >
          <Plus />
        </Icon>
      </div>
      <div className="pdf-paper scroll">
        {err ? <p className="red">{err}</p> : <canvas ref={canvas} />}
      </div>
    </>
  )
}
function SheetView({ book }: { book: Sheets }) {
  const [index, set] = useState(0),
    [page, go] = useState(0)
  const sheet = book[index] || book[0]
  if (!sheet) return <p>没有可显示的工作表。</p>
  const rows = sheet.rows.slice(page * 150, page * 150 + 150)
  const width = Math.max(0, ...rows.map((row) => row.length))
  const col = (i: number): string =>
    i >= 26
      ? col(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26))
      : String.fromCharCode(65 + i)
  return (
    <>
      <div className="sheet scroll">
        <table>
          <thead>
            <tr>
              <th />
              {Array.from({ length: width }, (_, i) => (
                <th key={i}>{col(i)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <th>{page * 150 + i + 1}</th>
                {r.map((v, j) => (
                  <td key={j}>{String(v ?? '')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sheet-tabs row">
        {book.map((s, i) => (
          <button
            className={i === index ? 'active' : ''}
            key={i}
            onClick={() => {
              set(i)
              go(0)
            }}
          >
            {s.name}
          </button>
        ))}
        <span className="grow" />
        <Icon
          title="上 150 行"
          disabled={page === 0}
          onClick={() => go(page - 1)}
        >
          <ChevronLeft />
        </Icon>
        {page * 150 + 1}–{page * 150 + rows.length} / {sheet.rows.length} 行
        <Icon
          title="下 150 行"
          disabled={(page + 1) * 150 >= sheet.rows.length}
          onClick={() => go(page + 1)}
        >
          <ChevronRight />
        </Icon>
      </div>
    </>
  )
}
function ImageView({ data }: { data: Uint8Array }) {
  const [url, set] = useState(''),
    [zoom, toggle] = useState(false)
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([Uint8Array.from(data)]))
    set(u)
    return () => URL.revokeObjectURL(u)
  }, [data])
  return (
    <div className="scroll image-wrap">
      <img
        src={url || undefined}
        alt="图片预览"
        className={zoom ? 'zoomed' : ''}
        onClick={() => toggle(!zoom)}
      />
    </div>
  )
}
export function Preview({
  tab,
  active,
  readonly = false,
  clientId,
  onToast,
  onSaved,
}: {
  tab: DataTab
  active: boolean
  readonly?: boolean
  clientId?: string
  onToast?: (msg: string) => void
  onSaved?: (rel: string) => void
}) {
  const desk = useContext(Context)
  const { path, virtual } = tab,
    cid = clientId || desk?.account.client.id || '',
    name = virtual?.name || basename(path)
  const filesTick = desk?.filesTick || 0
  const open = desk?.open || (() => {})
  const dirty = desk?.dirty || (() => {})
  const toast = onToast || desk?.toast || (() => {})
  const notifySaved = desk?.notifySaved || (() => {})
  const settings = desk?.settings
  const attach = desk?.attach || (() => {})
  const ext = suffix(name),
    editable = ['md', 'txt', 'markdown'].includes(ext),
    isMd = editable && ext !== 'txt'
  const [edit, editing] = useState(ext === 'txt' && !virtual && !readonly)
  const [file, set] = useState<FileData>(),
    [err, error] = useState('')
  const [source, original] = useState(''),
    [text, update] = useState(''),
    [html, rich] = useState(''),
    [book, parsed] = useState<Sheets>()
  const last = useRef(''),
    unsaved = source !== text
  useEffect(() => {
    if (!readonly) dirty(path, unsaved)
  }, [unsaved, path])
  useEffect(() => {
    if (!active || unsaved) return
    let ignore = false
    const load = async () => {
      const fd = virtual
        ? { data: virtual.bytes, stamp: path }
        : await api('read', cid, path)
      if (ignore) return
      error('')
      if (last.current === fd.stamp) return
      if (editable) {
        const t = decode(fd.data)
        original(t)
        update(t)
      } else if (ext === 'docx') {
        const t = await word(fd.data)
        if (!ignore) rich(t)
      } else if (ext === 'doc') {
        const t = await api('legacyWord', cid, path)
        if (!ignore) rich(t)
      } else if (sheetExt.includes(ext) || ext === 'csv') {
        const s = await sheets(fd.data, ext)
        if (!ignore) parsed(s)
      }
      if (!ignore) {
        set(fd)
        last.current = fd.stamp
      }
    }
    load().catch((e) => {
      if (!ignore) error(showError(e))
    })
    return () => {
      ignore = true
    }
  }, [cid, path, virtual, filesTick, active, unsaved])
  async function save(duplicate = false) {
    if (virtual) {
      const rel = virtual.targetDir
        ? await api(
            'saveFileToDir',
            cid,
            virtual.targetDir,
            virtual.name,
            virtual.bytes,
          )
        : await api('output', cid, virtual.name, virtual.bytes)
      notifySaved(rel)
      if (onSaved) onSaved(rel)
      else open(rel)
      return
    }
    if (!file) return
    const result = await api('saveText', cid, path, text, file.stamp, duplicate)
    if (!result) return
    if (duplicate) {
      update(source)
      dirty(path, false)
      open(result.path)
    } else {
      set({ ...file, stamp: result.stamp })
      last.current = result.stamp
      original(text)
      dirty(path, false)
    }
    notifySaved(result.path)
  }
  useEffect(() => {
    if (!active || !editable || virtual || readonly) return
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (unsaved) void save()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  let content: ReactNode
  if (err)
    content = (
      <Empty title="无法加载此文件" body={err} icon={<FileQuestion />} />
    )
  else if (!file) content = <p className="muted p-6">正在打开…</p>
  else if (editable)
    content = edit ? (
      <textarea
        className="text-editor"
        value={text}
        aria-label="文本编辑区"
        spellCheck={false}
        onChange={(e) => update(e.target.value)}
      />
    ) : (
      <div className="paper scroll">
        {isMd ? <MarkdownView text={text} /> : <pre>{text}</pre>}
      </div>
    )
  else if (ext === 'pdf') content = <PdfView data={file.data} />
  else if (ext === 'docx')
    content = (
      <div className="paper scroll">
        <div
          className="prose word"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    )
  else if (ext === 'doc')
    content = (
      <div className="paper scroll">
        <pre>{html}</pre>
      </div>
    )
  else if (book) content = <SheetView book={book} />
  else if (imageExt.includes(ext)) content = <ImageView data={file.data} />
  else
    content = (
      <Empty
        title="暂不支持内部预览"
        icon={<FileQuestion />}
        body="可定位到所在文件夹，再使用系统软件打开。"
      />
    )
  return (
    <div className="preview" hidden={!active}>
      <div className="file-toolbar row">
        <span className="truncate" title={path}>
          {virtual ? 'AI 生成预览' : path}
          {unsaved ? ' · 未保存' : ''}
        </span>
        <span className="grow" />
        {virtual ? (
          <Button size="sm" onClick={() => save()}>
            <Download />
            保存到客户目录
          </Button>
        ) : (
          <>
            {isMd && !readonly && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => editing(!edit)}
              >
                {edit ? '阅读' : '编辑'}
              </Button>
            )}
            {editable && !readonly && (
              <>
                <Icon title="另存为副本" onClick={() => save(true)}>
                  <FilePlus2 />
                </Icon>
                <Icon
                  title="保存文件"
                  disabled={!unsaved}
                  onClick={() => save()}
                >
                  <Save />
                </Icon>
              </>
            )}
            {settings?.access && !readonly && (
              <Icon
                title="引用到 Codex"
                onClick={() => {
                  if (unsaved) toast('请先保存文件')
                  else attach([path])
                }}
              >
                <Paperclip />
              </Icon>
            )}
            <Icon
              title="另存为 / 下载文件"
              onClick={() =>
                void api('download', cid, path).then(
                  (ok) => ok && toast('文件已保存'),
                )
              }
            >
              <Download />
            </Icon>
            <Icon
              title="打开所在目录"
              onClick={() => api('reveal', cid, path, false)}
            >
              <FolderOpen />
            </Icon>
            <Icon
              title="使用系统默认软件打开"
              onClick={() => api('reveal', cid, path, true)}
            >
              <ArrowUpRight />
            </Icon>
          </>
        )}
      </div>
      {content}
    </div>
  )
}

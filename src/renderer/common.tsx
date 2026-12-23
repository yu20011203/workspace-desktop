import {
  createContext,
  useContext,
  useState,
  type ReactNode,
  type ComponentProps,
} from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  X,
  FileText,
  FileSpreadsheet,
  FileImage,
  File,
  Paperclip,
  Plus,
  ArrowUpRight,
  Folder,
  FileType2,
  FileCode2,
  FolderOpen,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  basename,
  suffix,
  sheetExt,
  imageExt,
  type Account,
  type Currency,
  type Quote,
  type Receipt,
  type FileItem,
  type Settings,
  type CodexState,
  type Profile,
} from '../shared/domain'
import type { Proposal } from './lib/generated'
import { Preview } from './Preview'
export { Button, Input, Badge }
export const api = window.workspace.invoke
export const showError = (err: unknown) =>
  String((err as Error)?.message || err)
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .replace(/^Error: /, '')
    .replace(/^ENOENT:.*/, '文件已被移动或删除，请检查所在目录。')
export const timeLabel = (time: number) =>
  new Date(time).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
export type Page = 'profile' | 'quotes' | 'receipts' | 'files'
export type Editor =
  | {
      kind: 'quote'
      quote?: Quote
      offer?: Proposal
      initialProject?: string
      initialCurrency?: Currency
    }
  | { kind: 'receipt'; receipt?: Receipt; plan?: string; offer?: Proposal }
  | { kind: 'versions'; quote: Quote }
export type Virtual = { name: string; bytes: Uint8Array; targetDir?: string }
export type DataTab = { path: string; virtual?: Virtual }
export type Desk = {
  account: Account
  refresh: () => Promise<void>
  saveProfile: (p: Profile) => void
  flush: () => Promise<void>
  toast: (msg: string) => void
  open: (path: string, virtual?: Virtual) => void
  filesTick: number
  changed: (from?: string, to?: string) => void
  editor: (edit: Editor | null) => void
  go: (v: Page) => void
  settings: Settings
  applySettings: (s: Settings) => void
  preview: string
  dirty: (path: string, v: boolean) => void
  notifySaved: (path: string) => void
  showAI: () => void
  attach: (paths: string[]) => void
  dirtyPaths: string[]
}
export const Context = createContext<Desk | null>(null)
export const useDesk = () => useContext(Context)!
export function Icon({
  title,
  children,
  className = '',
  ...props
}: ComponentProps<typeof Button> & { title: string }) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      className={'icon ' + className}
      title={title}
      aria-label={title}
      {...props}
    >
      {children}
    </Button>
  )
}
export function Modal({
  title,
  children,
  close,
  wide = false,
  description,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
  description?: string
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="veil" />
        <Dialog.Content
          className={'modal ' + (wide ? 'wide' : '')}
          aria-describedby={undefined}
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          <header>
            <Dialog.Title>{title}</Dialog.Title>
            <Icon title="关闭" onClick={close}>
              <X />
            </Icon>
          </header>
          {description && <p className="dialog-description">{description}</p>}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function Field({
  label,
  children,
  full = false,
  hint,
  group = false,
}: {
  label: string
  children: ReactNode
  full?: boolean
  hint?: string
  group?: boolean
}) {
  const Tag = group ? 'div' : 'label'
  return (
    <Tag className={'field ' + (full ? 'full' : '')}>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </Tag>
  )
}
export function Footer({
  close,
  submit = '保存',
  busy,
  extra,
}: {
  close: () => void
  submit?: string
  busy?: boolean
  extra?: ReactNode
}) {
  return (
    <footer className="form-actions">
      {extra}
      <span className="grow" />
      <Button type="button" variant="outline" onClick={close}>
        取消
      </Button>
      <Button type="submit" disabled={busy}>
        {submit}
      </Button>
    </footer>
  )
}
export function FileGlyph({
  name,
  dir = false,
  size = 19,
}: {
  name: string
  dir?: boolean
  size?: number
}) {
  const ext = suffix(name)
  if (dir)
    return (
      <Folder
        size={size}
        className="folder-symbol"
        fill="currentColor"
        strokeWidth={1.3}
      />
    )
  const [Glyph, color] =
    sheetExt.includes(ext) || ext === 'csv'
      ? [FileSpreadsheet, 'green']
      : imageExt.includes(ext)
        ? [FileImage, 'violet']
        : ext === 'pdf'
          ? [FileType2, 'red']
          : ext === 'md'
            ? [FileCode2, 'blue']
            : ['doc', 'docx'].includes(ext)
              ? [FileText, 'blue']
              : [File, 'muted']
  return <Glyph size={size} className={'file-icon ' + color} />
}
export function Attachments({
  paths,
  folder,
  set,
  disabled = false,
}: {
  paths: string[]
  folder: string
  set: (p: string[]) => void
  disabled?: boolean
}) {
  const { account, open, toast, changed } = useDesk()
  const [drag, setDrag] = useState(false)
  const [picker, setPicker] = useState(false)
  const [inDialog, inspect] = useState('')
  const cid = account.client.id
  async function add(dropped?: File[]) {
    const list = dropped
      ? await window.workspace.drop(cid, folder, dropped)
      : await api('import', cid, folder)
    if (list.length) {
      set([...new Set([...paths, ...list])])
      changed()
      toast('已复制 ' + list.length + ' 个文件到「' + folder + '」')
    }
  }
  return (
    <div
      className={'attachments ' + (drag ? 'is-drag' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setDrag(false)
        if (!disabled) void add(Array.from(e.dataTransfer.files))
      }}
    >
      <div className="line-head">
        <span>
          <Paperclip size={15} />
          相关附件 <small>{paths.length || ''}</small>
        </span>
        <div className="row">
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => setPicker(true)}
          >
            <FolderOpen />
            从客户文件选择
          </Button>
          <Button
            size="sm"
            type="button"
            variant="outline"
            onClick={() => add()}
          >
            <Plus />
            添加附件
          </Button>
        </div>
      </div>
      {paths.length === 0 ? (
        <button type="button" className="drop-target" onClick={() => add()}>
          拖入文件或点击添加，副本保存在「{folder}」
        </button>
      ) : (
        paths.map((p) => (
          <div key={p} className="attached-row">
            <FileGlyph name={p} />
            <button
              type="button"
              className="text-link truncate"
              title={p}
              onClick={(e) =>
                e.currentTarget.closest('form') ? inspect(p) : open(p)
              }
            >
              {basename(p)}
            </button>
            <span className="grow" />
            <Icon title="定位文件" onClick={() => api('reveal', cid, p, false)}>
              <ArrowUpRight />
            </Icon>
            <Icon
              title="解除关联，保留文件"
              onClick={() => set(paths.filter((x) => x !== p))}
            >
              <X />
            </Icon>
          </div>
        ))
      )}
      {inDialog && (
        <Modal title={basename(inDialog)} close={() => inspect('')} wide>
          <div className="inline-preview">
            <Preview tab={{ path: inDialog }} active readonly />
          </div>
        </Modal>
      )}
      {picker && (
        <Picker
          onPick={(p) => {
            set([...new Set([...paths, p])])
            setPicker(false)
          }}
          close={() => setPicker(false)}
        />
      )}
    </div>
  )
}
export function Picker({
  onPick,
  close,
  acceptExts,
}: {
  onPick: (path: string) => void
  close: () => void
  acceptExts?: string[]
}) {
  const { account } = useDesk()
  const [dir, setDir] = useState(''),
    [items, setItems] = useState<FileItem[]>([])
  const load = async (path: string) => {
    const list = await api('list', account.client.id, path)
    setItems(
      acceptExts?.length
        ? list.filter((f) => f.dir || acceptExts.includes(suffix(f.name)))
        : list,
    )
    setDir(path)
  }
  return (
    <Modal title="选择客户文件" close={close}>
      <div
        className="modal-body"
        ref={(el) => {
          if (el && !el.dataset.open) {
            el.dataset.open = '1'
            void load('')
          }
        }}
      >
        <button type="button" className="crumb" onClick={() => load('')}>
          全部文件
        </button>{' '}
        {dir && ' / ' + dir}
        <div className="picks">
          {items.map((f) => (
            <button
              type="button"
              key={f.path}
              onClick={() => (f.dir ? load(f.path) : onPick(f.path))}
            >
              <FileGlyph name={f.name} dir={f.dir} />
              {f.name}
            </button>
          ))}
          {!items.length && <p className="muted py-6">文件夹为空</p>}
        </div>
      </div>
    </Modal>
  )
}
export function StateDot({ state }: { state: CodexState | null }) {
  return (
    <span
      aria-hidden="true"
      className={
        'state-dot ' + (!state ? 'loading' : state.ok ? 'online' : 'offline')
      }
      title={state?.label || '正在检测 Codex'}
    />
  )
}
export function Empty({
  title,
  body,
  children,
  icon,
}: {
  title: string
  body: string
  children?: ReactNode
  icon: ReactNode
}) {
  return (
    <div className="empty">
      <span className="empty-icon">{icon}</span>
      <h3>{title}</h3>
      <p>{body}</p>
      {children}
    </div>
  )
}

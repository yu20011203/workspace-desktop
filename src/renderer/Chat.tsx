import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
} from 'react'
import {
  Plus,
  History,
  ArrowUp,
  Paperclip,
  FolderOpen,
  FileText,
  FileCheck2,
  Wallet,
  Square,
  X,
  Trash2,
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  ArrowDownToLine,
  LoaderCircle,
  Cloud,
  ScanLine,
  ExternalLink,
  Gauge,
  FileSpreadsheet,
  Search,
  Eye,
  FolderPlus,
  RefreshCw,
  PanelRightClose,
  PanelRightOpen,
  ChevronLeft,
  Languages,
  FileSearch,
} from 'lucide-react'
import {
  api,
  Button,
  Context,
  Icon,
  Modal,
  FileGlyph,
  StateDot,
  timeLabel,
  showError,
  type DataTab,
} from './common'
import { MarkdownView, Preview } from './Preview'
import {
  parseReply,
  generate,
  proposalToBoqItems,
  type Proposal,
} from './lib/generated'
import { exportFactoryInquiryXlsx } from './lib/exporter'
import { extract } from './lib/reader'
import {
  basename,
  codexThreadRef,
  STANDALONE_CID,
  type AiChannel,
  type Client,
  type ExternalFileRef,
  type FileItem,
  type Message,
  type Chat as Thread,
  type CodexState,
  type ReasoningLevel,
  type Scope,
  type Settings,
} from '../shared/domain'

const contextList = [
  { key: 'profile', title: '客户资料', glyph: FileText },
  { key: 'quotes', title: '报价及历史版本', glyph: FileCheck2 },
  { key: 'receipts', title: '回款及应收', glyph: Wallet },
] as const

export function CodexGlyph({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7.3 4.4a7.8 7.8 0 0 1 11.4 3.4 6.3 6.3 0 0 1-2.2 12.1H7a6.2 6.2 0 0 1-2.3-12 7.7 7.7 0 0 1 2.6-3.5Z" />
      <path d="m7.3 10.2 2.8 2.6-2.8 2.6m5.4 0H16" />
    </svg>
  )
}

const channelMeta: Record<
  AiChannel,
  {
    title: string
    welcomeTitle: string
    welcomeActive: string
    welcomeEmpty: string
    placeholder: string
    defaultPrompt: string
    privacy: string
  }
> = {
  codex: {
    title: 'Codex',
    welcomeTitle: '有什么可以帮你？',
    welcomeActive:
      '直接输入需求，从右侧挑选任意客户文件，或上传、拖入本地文件交由 Codex 处理。',
    welcomeEmpty:
      '直接输入需求或上传本地文件，也可新建客户后从客户目录挑选文件处理。',
    placeholder: '向 Codex 提问，从右侧选择客户文件，或拖入 / 粘贴本地文件处理…',
    defaultPrompt: '请查看并处理我选择的文件。',
    privacy: 'Codex 独立工作目录 · 生成的文件自动保存到客户资料',
  },
  translate: {
    title: '翻译',
    welcomeTitle: '文件与文本翻译',
    welcomeActive:
      '从右侧挑选客户文件，或上传/拖入表格、文档、图片，译文文件会自动保存到客户资料中。',
    welcomeEmpty:
      '直接粘贴文字或上传本地文件进行翻译，生成的译文文件支持一键预览与下载。',
    placeholder:
      '粘贴待翻译内容，或选择客户文件说明翻译要求（如：翻译为中英双语 Excel）…',
    defaultPrompt: '请翻译我上传或选择的文件，并生成保留原结构的译文文件。',
    privacy: '翻译板块由 Codex 驱动 · 译文文件自动保存到客户资料',
  },
  check: {
    title: '核对',
    welcomeTitle: '文件与数据核对',
    welcomeActive:
      '从右侧勾选两份或多份客户文件，或上传本地单据交由 Codex 逐项核对差异，核对结果自动保存到客户资料。',
    welcomeEmpty:
      '上传两份或多份表格、报价单、图纸或单据进行逐项比对，找出差异与遗漏。',
    placeholder:
      '从右侧勾选多份客户文件，或说明核对要求（如：比对新旧两版清单的数量、材质和单价差异）…',
    defaultPrompt: '请逐项核对我选择的文件，列出全部差异、变动与异常项。',
    privacy: '核对板块由 Codex 驱动 · 核对结果文件自动保存到客户资料',
  },
}

export function Welcome({
  active,
  channel = 'codex',
}: {
  active?: boolean
  channel?: AiChannel
}) {
  const meta = channelMeta[channel]
  return (
    <div className="ai-welcome">
      <div className="codex-mark">
        {channel === 'translate' ? (
          <Languages size={26} />
        ) : channel === 'check' ? (
          <FileSearch size={26} />
        ) : (
          <CodexGlyph size={28} />
        )}
      </div>
      <h3>{meta.welcomeTitle}</h3>
      <p>{active ? meta.welcomeActive : meta.welcomeEmpty}</p>
    </div>
  )
}

function Answer({
  text,
  refs,
  onOpenDraft,
}: {
  text: string
  refs: string[]
  onOpenDraft: (tab: DataTab) => void
}) {
  const desk = useContext(Context)
  const { body, blocks } = parseReply(text)
  const [generating, set] = useState(false)

  async function show(p: Proposal) {
    if (!desk) return
    if (p.kind === 'boq_items') {
      desk.editor({
        kind: 'quote',
        offer: p,
        initialProject: p.project,
        initialCurrency: p.currency || 'USD',
      })
      return
    }
    if (p.kind !== 'file') {
      desk.editor({ kind: p.kind, offer: p })
      return
    }
    if (p.merge && !desk.settings.access) throw Error('文件访问已关闭')
    set(true)
    try {
      const result = await generate(p, desk.account.client.id, refs)
      onOpenDraft({
        path: 'draft:' + crypto.randomUUID() + '/' + result.name,
        virtual: result,
      })
    } finally {
      set(false)
    }
  }

  async function exportBoqToFactory(p: Proposal) {
    if (!desk) return
    set(true)
    try {
      const items = proposalToBoqItems(p)
      const doc = await exportFactoryInquiryXlsx(
        p.project || desk.account.client.code || '定制项目',
        items,
      )
      onOpenDraft({
        path: 'draft:' + crypto.randomUUID() + '/' + doc.name,
        virtual: { ...doc, targetDir: '客户资料' },
      })
      desk.toast('已生成脱敏工厂双语询价单预览')
    } catch (e) {
      desk.toast(showError(e))
    } finally {
      set(false)
    }
  }

  return (
    <>
      <MarkdownView text={body} />
      {blocks.map((p, i) =>
        p.kind === 'boq_items' ? (
          <div key={i} className="space-y-1 my-2">
            <button
              className="artifact"
              disabled={generating || !desk}
              onClick={() => void show(p)}
            >
              <ScanLine size={19} />
              <span className="truncate">
                带入新增报价明细（共 {p.items?.length || 0} 项产品）
              </span>
              <ChevronRight size={15} />
            </button>
            <button
              className="artifact"
              disabled={generating || !desk}
              onClick={() => void exportBoqToFactory(p)}
            >
              <FileSpreadsheet size={19} />
              <span className="truncate">
                导出脱敏《工厂中英双语询价单》(.xlsx)
              </span>
              <ChevronRight size={15} />
            </button>
          </div>
        ) : (
          <button
            className="artifact"
            disabled={generating || !desk}
            key={i}
            onClick={() => void show(p)}
          >
            {p.kind === 'file' ? (
              <FileGlyph name={p.name || ''} />
            ) : (
              <ScanLine size={19} />
            )}
            <span className="truncate">
              {p.kind === 'file'
                ? p.name
                : '核对并录入' +
                  (p.kind === 'quote' ? '报价' : '回款') +
                  (p.amountYuan
                    ? ` · ${p.currency && p.currency !== 'CNY' ? p.currency + ' ' : '¥'}` +
                      p.amountYuan
                    : '')}
            </span>
            <ChevronRight size={15} />
          </button>
        ),
      )}
      {!!body.trim() && desk && (
        <button
          className="save-reply"
          onClick={() =>
            void show({ kind: 'file', name: '对话摘录.md', content: body })
          }
        >
          <ArrowDownToLine size={13} />
          另存为 Markdown
        </button>
      )}
    </>
  )
}

export default function Chat({
  channel = 'codex',
  clients,
  activeClientId,
  settings,
  applySettings,
  state,
  refs,
  setRefs,
  markBusy,
  showSettings,
  toast,
  flush,
  changed,
}: {
  channel?: AiChannel
  clients: Client[]
  activeClientId: string
  settings: Settings
  applySettings: (s: Settings) => void
  state: CodexState | null
  refs: string[]
  setRefs: (p: string[]) => void
  markBusy: (busy: boolean) => void
  showSettings: () => void
  toast: (msg: string) => void
  flush: () => Promise<void>
  changed: () => void
}) {
  const cid = activeClientId || STANDALONE_CID
  const isStandalone = cid === STANDALONE_CID
  const meta = channelMeta[channel]
  const storageKey = `chat-${channel}-${cid}`

  const [threads, setThreads] = useState<Thread[]>([]),
    [key, setKey] = useState('')
  const [messages, setMessages] = useState<Message[]>([]),
    [stream, setStream] = useState(''),
    [liveStatus, setLiveStatus] = useState('')
  const [busy, working] = useState(false),
    [preparing, prep] = useState(false),
    [text, type] = useState('')
  const [scopes, scope] = useState<Scope[]>([]),
    [panel, setPanel] = useState<'history' | 'context' | ''>('')
  const [externalRefs, setExternalRefs] = useState<ExternalFileRef[]>([])
  const [visualPdf, setVisualPdf] = useState(false)
  const [drag, hover] = useState(false)

  // Right-side Customer File Picker panel state
  const [showFilesPanel, setShowFilesPanel] = useState(true)
  const [browseClientId, setBrowseClientId] = useState(
    () =>
      activeClientId ||
      clients.find((c) => !c.archived)?.id ||
      clients[0]?.id ||
      '',
  )
  const [browseDir, setBrowseDir] = useState('')
  const [browseItems, setBrowseItems] = useState<FileItem[]>([])
  const [browseLoading, setBrowseLoading] = useState(false)
  const [browseQuery, setBrowseQuery] = useState('')

  // Modal file preview inside Codex view
  const [inspectFile, setInspectFile] = useState<{
    clientId: string
    tab: DataTab
  } | null>(null)

  const feed = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null),
    alive = useRef(true)

  const activeModel = settings.aiModel || ''
  const activeEffort: ReasoningLevel = settings.aiEffort || 'medium'

  const clientMap = useMemo(
    () => new Map(clients.map((c) => [c.id, c])),
    [clients],
  )

  useEffect(() => {
    if (
      activeClientId &&
      (!browseClientId || !clientMap.has(browseClientId))
    ) {
      setBrowseClientId(activeClientId)
      setBrowseDir('')
    } else if (!browseClientId && clients.length > 0) {
      setBrowseClientId(
        clients.find((c) => !c.archived)?.id || clients[0].id,
      )
      setBrowseDir('')
    }
  }, [activeClientId, clients, browseClientId, clientMap])

  const loadBrowseFiles = async (targetCid: string, dir: string) => {
    if (!targetCid || !clientMap.has(targetCid)) {
      setBrowseItems([])
      return
    }
    setBrowseLoading(true)
    try {
      const list = await api('list', targetCid, dir)
      if (alive.current) {
        setBrowseItems(list)
        setBrowseDir(dir)
      }
    } catch (e) {
      if (alive.current) {
        setBrowseItems([])
        toast(showError(e))
      }
    } finally {
      if (alive.current) setBrowseLoading(false)
    }
  }

  useEffect(() => {
    if (showFilesPanel && browseClientId) {
      void loadBrowseFiles(browseClientId, browseDir)
    }
  }, [showFilesPanel, browseClientId])

  const select = async (id: string, keepRefs = false) => {
    const items = id ? await api('messages', cid, id) : []
    if (!alive.current) return
    localStorage.setItem(storageKey, id)
    setKey(id)
    setMessages(items)
    setPanel('')
    setStream('')
    setLiveStatus('')
    scope([])
    if (!keepRefs) {
      setRefs([])
      setExternalRefs([])
    }
    type('')
  }

  const load = async () => {
    const list = await api('chats', cid, channel)
    if (!alive.current) return
    const last = localStorage.getItem(storageKey)
    setThreads(list)
    await select(
      list.find((t) => t.id === last)?.id || list[0]?.id || '',
      refs.length > 0,
    )
  }

  useEffect(() => {
    alive.current = true
    void load()
    return () => {
      alive.current = false
    }
  }, [cid, channel])

  useEffect(
    () =>
      window.workspace.onAI(async (e) => {
        if (e.clientId !== cid || e.chatId !== key) return
        if (e.done) {
          setMessages(await api('messages', cid, key))
          setThreads(await api('chats', cid, channel))
          setStream('')
          setLiveStatus('')
          working(false)
          markBusy(false)
          changed()
          if (showFilesPanel && browseClientId === cid) {
            void loadBrowseFiles(browseClientId, browseDir)
          }
        } else {
          setStream(e.text)
          if (e.status) setLiveStatus(e.status)
        }
      }),
    [cid, key, channel, showFilesPanel, browseClientId, browseDir],
  )

  useEffect(() => {
    const el = feed.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, stream, busy])

  useEffect(() => {
    if (!settings.access) {
      setRefs([])
      setExternalRefs([])
    }
  }, [settings.access])

  const newThread = async () => {
    if (key && !messages.length) {
      await select(key)
      return
    }
    const id = await api('newChat', cid, channel)
    await select(id)
    setThreads(await api('chats', cid, channel))
    input.current?.focus()
  }

  async function updateAiCfg(nextModel: string, nextEffort: ReasoningLevel) {
    try {
      const updated = await api('aiConfig', nextModel, nextEffort)
      applySettings(updated)
    } catch (e) {
      toast(showError(e))
    }
  }

  function isCustomerFileSelected(targetCid: string, filePath: string) {
    if (targetCid === cid) return refs.includes(filePath)
    return externalRefs.some(
      (x) => x.clientId === targetCid && x.path === filePath,
    )
  }

  function toggleCustomerFile(targetCid: string, filePath: string) {
    if (!settings.access) {
      toast('请先在设置中开启文件引用')
      return
    }
    if (busy) return
    if (targetCid === cid) {
      setRefs(
        refs.includes(filePath)
          ? refs.filter((p) => p !== filePath)
          : [...refs, filePath],
      )
      return
    }
    setExternalRefs((prev) =>
      prev.some((x) => x.clientId === targetCid && x.path === filePath)
        ? prev.filter(
            (x) => !(x.clientId === targetCid && x.path === filePath),
          )
        : [...prev, { clientId: targetCid, path: filePath }],
    )
  }

  const totalSelectedFiles = refs.length + externalRefs.length
  const hasPdfAttached =
    refs.some((r) => r.toLowerCase().endsWith('.pdf')) ||
    externalRefs.some((r) => r.path.toLowerCase().endsWith('.pdf'))

  async function send() {
    const prompt =
      text.trim() || (totalSelectedFiles > 0 ? meta.defaultPrompt : '')
    if (!prompt || busy) return
    if (!state?.ok) {
      showSettings()
      return
    }
    working(true)
    markBusy(true)
    prep(true)
    setLiveStatus('正在发送给 Codex…')
    setPanel('')
    try {
      await flush()
      const extracts: { path: string; text: string; images: string[] }[] = []
      if (visualPdf) {
        for (const ref of refs) {
          if (ref.toLowerCase().endsWith('.pdf')) {
            extracts.push(await extract(cid, ref, { visualPdf: true }))
          }
        }
        for (const extRef of externalRefs) {
          if (extRef.path.toLowerCase().endsWith('.pdf')) {
            const res = await extract(extRef.clientId, extRef.path, {
              visualPdf: true,
            })
            extracts.push({
              ...res,
              path: `${extRef.clientId}:${extRef.path}`,
            })
          }
        }
      }
      if (!alive.current) return
      const current = key || (await api('newChat', cid, channel))
      localStorage.setItem(storageKey, current)
      setKey(current)
      await api('send', cid, {
        text: prompt,
        chatId: current,
        channel,
        refs,
        externalRefs,
        scopes: isStandalone ? [] : scopes,
        extracts,
        model: activeModel || undefined,
        effort: activeEffort,
      })
      type('')
      setRefs([])
      setExternalRefs([])
      scope([])
      setMessages(await api('messages', cid, current))
      setThreads(await api('chats', cid, channel))
    } catch (e) {
      working(false)
      markBusy(false)
      setLiveStatus('')
      toast(showError(e))
    } finally {
      prep(false)
    }
  }

  async function uploadFiles(dropped?: File[]) {
    if (!settings.access || busy) return
    try {
      let list: string[] = []
      if (dropped) {
        try {
          list = await window.workspace.drop(cid, '客户资料', dropped)
        } catch {
          for (const f of dropped) {
            const bytes = new Uint8Array(await f.arrayBuffer())
            const fallbackName =
              f.name ||
              `粘贴文件-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${f.type.split('/')[1] || 'png'}`
            list.push(
              await api('uploadBytes', cid, '客户资料', fallbackName, bytes),
            )
          }
        }
      } else {
        list = await api('import', cid, '客户资料')
      }
      if (list.length) {
        changed()
        setRefs([...new Set([...refs, ...list])])
        toast(`已上传 ${list.length} 个文件`)
        if (showFilesPanel && browseClientId === cid) {
          void loadBrowseFiles(browseClientId, browseDir)
        }
      }
    } catch (e) {
      toast(showError(e))
    }
  }

  async function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!settings.access || busy) return
    const files = Array.from(e.clipboardData?.files || [])
    if (!files.length) return
    e.preventDefault()
    try {
      const uploaded: string[] = []
      for (const f of files) {
        const bytes = new Uint8Array(await f.arrayBuffer())
        const ext = f.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
        const name =
          f.name && f.name !== 'image.png'
            ? f.name
            : `粘贴图片-${Date.now().toString().slice(-6)}.${ext}`
        uploaded.push(await api('uploadBytes', cid, '客户资料', name, bytes))
      }
      if (uploaded.length) {
        changed()
        setRefs([...new Set([...refs, ...uploaded])])
        toast(`已添加 ${uploaded.length} 个粘贴文件`)
      }
    } catch (err) {
      toast(showError(err))
    }
  }

  async function downloadFile(targetCid: string, rel: string) {
    try {
      const saved = await api('download', targetCid, rel)
      if (saved) toast('文件已保存')
    } catch (e) {
      toast(showError(e))
    }
  }

  async function saveToSelectedClient(rel: string) {
    const destCid = browseClientId || activeClientId
    if (!destCid || !clientMap.has(destCid)) {
      toast('请先选择目标客户')
      return
    }
    try {
      const savedPath = await api(
        'copyFileToClient',
        cid,
        rel,
        destCid,
        '客户资料',
      )
      changed()
      toast(
        `已保存到「${clientMap.get(destCid)?.name}」的 ${savedPath}`,
      )
      if (showFilesPanel && browseClientId === destCid) {
        void loadBrowseFiles(destCid, browseDir)
      }
    } catch (e) {
      toast(showError(e))
    }
  }

  const change = (s: Scope) =>
    scope(scopes.includes(s) ? scopes.filter((x) => x !== s) : [...scopes, s])
  const currentName = threads.find((t) => t.id === key)?.title
  const models = state?.models || []

  const filteredBrowseItems = browseQuery.trim()
    ? browseItems.filter((item) =>
        item.name.toLowerCase().includes(browseQuery.trim().toLowerCase()),
      )
    : browseItems

  const crumbs = browseDir ? browseDir.split('/') : []
  const isEmptyChat = !messages.length && !busy

  return (
    <div
      className={'codex-studio chat ' + (drag ? 'is-drag' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        if (settings.access) hover(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) hover(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        hover(false)
        void uploadFiles(Array.from(e.dataTransfer.files))
      }}
    >
      {drag && (
        <div className="codex-drop-overlay">
          <div className="codex-drop-card">
            <Paperclip size={26} />
            <strong>松开以上传文件到 Codex</strong>
            <span>支持 Excel、PDF、Word、图片、压缩包等任意文件</span>
          </div>
        </div>
      )}
      {/* Left Conversation History Sidebar */}
      <aside className="codex-threads">
        <div className="codex-threads-head">
          <Button
            className="w-full"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void newThread()}
          >
            <Plus />
            新建对话
          </Button>
        </div>
        <div className="codex-threads-list scroll">
          {threads.length === 0 ? (
            <p className="muted p-3 text-xs">暂无历史对话</p>
          ) : (
            threads.map((t) => (
              <div
                key={t.id}
                className={'codex-thread-row ' + (key === t.id ? 'selected' : '')}
              >
                <button
                  className="history-title"
                  disabled={busy}
                  onClick={() => void select(t.id)}
                >
                  <div className="truncate">{t.title}</div>
                  <small>{timeLabel(t.updated)}</small>
                </button>
                <Icon
                  title="删除对话"
                  disabled={busy}
                  onClick={async () => {
                    if (await api('deleteChat', cid, t.id)) {
                      if (t.id === key) await load()
                      else setThreads(await api('chats', cid, channel))
                    }
                  }}
                >
                  <Trash2 />
                </Icon>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Center Spacious Codex Conversation Column */}
      <section className={'codex-main ' + (isEmptyChat ? 'is-empty' : '')}>
        <div className="codex-bar">
          <div className="codex-bar-left">
            <button
              className="history-btn codex-mobile-history"
              disabled={busy}
              onClick={() => setPanel(panel === 'history' ? '' : 'history')}
            >
              <History size={14} />
              <span className="truncate">{currentName || '新对话'}</span>
              <ChevronDown size={14} />
            </button>
            <span className="codex-thread-label truncate">
              {currentName || '新对话'}
            </span>
          </div>
          <span className="grow" />
          <div className="codex-bar-right">
            <Button
              size="sm"
              variant={showFilesPanel ? 'secondary' : 'outline'}
              className="codex-panel-toggle"
              onClick={() => setShowFilesPanel((v) => !v)}
            >
              {showFilesPanel ? <PanelRightClose /> : <PanelRightOpen />}
              客户文件
              {totalSelectedFiles > 0 && (
                <span className="codex-count-badge">{totalSelectedFiles}</span>
              )}
            </Button>
          </div>
        </div>

        {panel && (
          <div className="click-out" onClick={() => setPanel('')} />
        )}
        {panel === 'history' && (
          <div className="popup histories">
            <div className="row spread px-2 pb-1">
              <h4>对话历史</h4>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPanel('')
                  void newThread()
                }}
              >
                <Plus /> 新建
              </Button>
            </div>
            {threads.length === 0 ? (
              <p className="muted p-3">暂无历史对话</p>
            ) : (
              threads.map((t) => (
                <div
                  key={t.id}
                  className={'row ' + (key === t.id ? 'selected' : '')}
                >
                  <button
                    className="history-title"
                    onClick={() => void select(t.id)}
                  >
                    <div className="truncate">{t.title}</div>
                    <small>{timeLabel(t.updated)}</small>
                  </button>
                  <Icon
                    title="删除对话"
                    onClick={async () => {
                      if (await api('deleteChat', cid, t.id)) {
                        if (t.id === key) await load()
                        else setThreads(await api('chats', cid, channel))
                      }
                    }}
                  >
                    <Trash2 />
                  </Icon>
                </div>
              ))
            )}
          </div>
        )}

        <div className={'codex-stage ' + (isEmptyChat ? 'is-empty' : '')}>
          <div className="chat-feed scroll" ref={feed}>
            <div className="codex-feed-inner">
              {isEmptyChat && (
                <Welcome active={clients.length > 0} channel={channel} />
              )}
              {messages.map((m, i) => (
              <div key={m.id} className={'message ' + m.role}>
                {m.role === 'user' ? (
                  <>
                    <div>{m.text}</div>
                    {m.refs.length > 0 && (
                      <small>
                        {m.refs
                          .map((r) => (r.startsWith('[') ? r : basename(r)))
                          .join(' · ')}
                      </small>
                    )}
                  </>
                ) : (
                  <>
                    <strong>
                      <CodexGlyph size={18} />
                      Codex
                    </strong>
                    <Answer
                      text={m.text}
                      refs={messages[i - 1]?.refs || []}
                      onOpenDraft={(tab) => {
                        setInspectFile({ clientId: cid, tab })
                      }}
                    />
                    {m.refs.map((ref) =>
                      ref.startsWith(codexThreadRef) ? (
                        <Button
                          key={ref}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            api(
                              'openCodexThread',
                              cid,
                              key,
                              ref.slice(codexThreadRef.length),
                            )
                          }
                        >
                          <ExternalLink /> 在 Codex 打开
                        </Button>
                      ) : (
                        <div key={ref} className="artifact-row">
                          <button
                            type="button"
                            className="artifact"
                            title={`点击预览：${ref}`}
                            onClick={() =>
                              setInspectFile({
                                clientId: cid,
                                tab: { path: ref },
                              })
                            }
                          >
                            <FileGlyph name={ref} />
                            <span className="truncate">{basename(ref)}</span>
                            <ChevronRight size={14} />
                          </button>
                          {clients.length > 0 &&
                            (isStandalone ||
                              (browseClientId && browseClientId !== cid)) && (
                              <Icon
                                title={`保存到客户「${clientMap.get(browseClientId || activeClientId)?.name || ''}」的客户资料`}
                                onClick={() => void saveToSelectedClient(ref)}
                              >
                                <FolderPlus />
                              </Icon>
                            )}
                          <Icon
                            title="另存为 / 下载文件"
                            onClick={() => void downloadFile(cid, ref)}
                          >
                            <ArrowDownToLine />
                          </Icon>
                        </div>
                      ),
                    )}
                  </>
                )}
              </div>
            ))}
            {busy && (
              <div className="message assistant">
                <strong>
                  <LoaderCircle size={15} className="animate-spin" />
                  {preparing
                    ? '正在准备文件…'
                    : liveStatus || 'Codex 正在处理…'}
                </strong>
                {stream && <MarkdownView text={stream} />}
              </div>
            )}
          </div>
        </div>

        <div className="composer-wrap codex-composer-wrap">
          {state && !state.ok && (
            <button
              className="connect-warning"
              title={state.label}
              onClick={showSettings}
            >
              <StateDot state={state} />
              <span className="truncate">{state.label}</span>
              <ChevronRight size={14} />
            </button>
          )}
          <div className="composer">
            {(refs.length > 0 ||
              externalRefs.length > 0 ||
              scopes.length > 0) && (
              <div className="chips">
                {scopes.map((s) => (
                  <button key={s} onClick={() => change(s)}>
                    {contextList.find((c) => c.key === s)?.title}
                    <X />
                  </button>
                ))}
                {refs.map((p) => (
                  <button
                    key={p}
                    title={p}
                    onClick={() => setRefs(refs.filter((f) => f !== p))}
                  >
                    <FileGlyph name={p} size={14} />
                    <span className="truncate">{basename(p)}</span>
                    <X />
                  </button>
                ))}
                {externalRefs.map((ext) => {
                  const cname = clientMap.get(ext.clientId)?.name || '客户'
                  const label = `${cname} / ${basename(ext.path)}`
                  return (
                    <button
                      key={`${ext.clientId}:${ext.path}`}
                      title={`${cname} · ${ext.path}`}
                      onClick={() =>
                        setExternalRefs((prev) =>
                          prev.filter(
                            (x) =>
                              !(
                                x.clientId === ext.clientId &&
                                x.path === ext.path
                              ),
                          ),
                        )
                      }
                    >
                      <FileGlyph name={ext.path} size={14} />
                      <span className="truncate">{label}</span>
                      <X />
                    </button>
                  )
                })}
              </div>
            )}
            <textarea
              ref={input}
              rows={3}
              value={text}
              onChange={(e) => type(e.target.value)}
              onPaste={(e) => void handlePaste(e)}
              placeholder={meta.placeholder}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <div className="row composer-actions">
              <Button
                variant="ghost"
                size="sm"
                title="从电脑上传任意文件"
                disabled={!settings.access || busy}
                onClick={() => void uploadFiles()}
              >
                <Paperclip />
                上传文件
              </Button>
              <Button
                variant="ghost"
                size="sm"
                title="打开或收起右侧客户文件选择面板"
                disabled={!settings.access || busy}
                onClick={() => setShowFilesPanel((v) => !v)}
              >
                <FolderOpen />
                客户文件
              </Button>
              {!isStandalone && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    setPanel(panel === 'context' ? '' : 'context')
                  }
                >
                  <Layers />
                  客户上下文
                  <ChevronDown />
                </Button>
              )}
              {hasPdfAttached && (
                <label
                  className="row gap-1 text-xs muted ml-1"
                  title="扫描件或含图 PDF 可勾选渲染页面图像发送给 Codex"
                >
                  <input
                    type="checkbox"
                    checked={visualPdf}
                    onChange={(e) => setVisualPdf(e.target.checked)}
                  />
                  PDF 识图
                </label>
              )}
              <span className="grow" />
              {models.length > 0 && (
                <label className="composer-pill-select" title="切换 Codex 模型">
                  <select
                    aria-label="切换 Codex 模型"
                    disabled={busy}
                    value={activeModel}
                    onChange={(e) =>
                      void updateAiCfg(e.target.value, activeEffort)
                    }
                  >
                    <option value="">默认模型</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={12} />
                </label>
              )}
              <label className="composer-pill-select" title="切换 Codex 推理强度">
                <Gauge size={12} />
                <select
                  aria-label="AI 额度与推理档位"
                  disabled={busy}
                  value={activeEffort}
                  onChange={(e) =>
                    void updateAiCfg(
                      activeModel,
                      e.target.value as ReasoningLevel,
                    )
                  }
                >
                  <option value="low">省额度</option>
                  <option value="medium">均衡</option>
                  <option value="high">深度</option>
                </select>
                <ChevronDown size={12} />
              </label>
              {busy ? (
                <Icon
                  title="停止生成"
                  className="send"
                  disabled={preparing}
                  onClick={() => api('stop')}
                >
                  <Square fill="currentColor" />
                </Icon>
              ) : (
                <Icon
                  title="发送"
                  className="send"
                  disabled={!text.trim() && totalSelectedFiles === 0}
                  onClick={send}
                >
                  <ArrowUp />
                </Icon>
              )}
            </div>
          </div>
          {panel === 'context' && !isStandalone && (
            <div className="popup contexts">
              <h4>附上当前客户记录</h4>
              {contextList.map((s) => (
                <button key={s.key} onClick={() => change(s.key)}>
                  <s.glyph />
                  {s.title}
                  <span className="grow" />
                  {scopes.includes(s.key) && <Check />}
                </button>
              ))}
              <hr />
              <button onClick={() => setPanel('')}>完成</button>
            </div>
          )}
          <div className="privacy-note">
            <Cloud size={13} />
            {meta.privacy}
          </div>
        </div>
        </div>
      </section>

      {/* Right Built-in Customer Files Picker Panel */}
      {showFilesPanel && (
        <aside className="codex-files-panel">
          <div className="codex-files-head">
            <FolderOpen size={16} />
            <strong>选择客户文件</strong>
            <span className="grow" />
            {browseClientId && (
              <Icon
                title="刷新文件列表"
                onClick={() => void loadBrowseFiles(browseClientId, browseDir)}
              >
                <RefreshCw size={14} />
              </Icon>
            )}
            <Icon
              title="收起文件面板"
              onClick={() => setShowFilesPanel(false)}
            >
              <X size={15} />
            </Icon>
          </div>

          {clients.length === 0 ? (
            <div className="codex-files-empty">
              <FolderOpen size={28} />
              <p>暂无客户档案</p>
              <small>
                可直接点击下方「上传本地文件」或拖拽文件到对话区，或在左侧新建客户后再选择客户文件。
              </small>
              <Button
                size="sm"
                variant="outline"
                disabled={!settings.access || busy}
                onClick={() => void uploadFiles()}
              >
                <Paperclip />
                上传本地文件
              </Button>
            </div>
          ) : (
            <>
              <div className="codex-files-controls">
                <label className="codex-client-select-wrap">
                  <span>客户</span>
                  <select
                    aria-label="选择文件所属客户"
                    value={browseClientId}
                    onChange={(e) => {
                      const nextId = e.target.value
                      setBrowseClientId(nextId)
                      setBrowseDir('')
                      setBrowseQuery('')
                      void loadBrowseFiles(nextId, '')
                    }}
                  >
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.archived ? '（已归档）' : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="codex-file-search">
                  <Search size={14} />
                  <input
                    value={browseQuery}
                    onChange={(e) => setBrowseQuery(e.target.value)}
                    placeholder="筛选当前目录文件…"
                    aria-label="筛选当前目录文件"
                  />
                  {browseQuery && (
                    <button
                      type="button"
                      onClick={() => setBrowseQuery('')}
                      aria-label="清空筛选"
                    >
                      <X size={13} />
                    </button>
                  )}
                </label>

                <div className="codex-crumbs">
                  <button
                    type="button"
                    className={!browseDir ? 'active' : ''}
                    onClick={() => void loadBrowseFiles(browseClientId, '')}
                  >
                    全部文件
                  </button>
                  {crumbs.map((seg, idx) => {
                    const targetPath = crumbs.slice(0, idx + 1).join('/')
                    return (
                      <span key={targetPath} className="codex-crumb-seg">
                        <ChevronRight size={12} />
                        <button
                          type="button"
                          className={idx === crumbs.length - 1 ? 'active' : ''}
                          onClick={() =>
                            void loadBrowseFiles(browseClientId, targetPath)
                          }
                        >
                          {seg}
                        </button>
                      </span>
                    )
                  })}
                </div>
              </div>

              <div className="codex-files-list scroll">
                {browseDir && (
                  <button
                    type="button"
                    className="codex-file-item is-dir"
                    onClick={() => {
                      const up = browseDir.includes('/')
                        ? browseDir.slice(0, browseDir.lastIndexOf('/'))
                        : ''
                      void loadBrowseFiles(browseClientId, up)
                    }}
                  >
                    <ChevronLeft size={15} />
                    <span className="truncate">返回上一级</span>
                  </button>
                )}
                {browseLoading ? (
                  <p className="muted p-4 text-xs">正在加载文件…</p>
                ) : filteredBrowseItems.length === 0 ? (
                  <p className="muted p-4 text-xs">
                    {browseQuery ? '未找到匹配的文件' : '此文件夹为空'}
                  </p>
                ) : (
                  filteredBrowseItems.map((item) => {
                    if (item.dir) {
                      return (
                        <button
                          key={item.path}
                          type="button"
                          className="codex-file-item is-dir"
                          onClick={() => {
                            setBrowseQuery('')
                            void loadBrowseFiles(browseClientId, item.path)
                          }}
                        >
                          <FileGlyph name={item.name} dir size={16} />
                          <span className="truncate">{item.name}</span>
                          <ChevronRight size={14} className="muted" />
                        </button>
                      )
                    }
                    const selected = isCustomerFileSelected(
                      browseClientId,
                      item.path,
                    )
                    return (
                      <div
                        key={item.path}
                        className={
                          'codex-file-item ' + (selected ? 'is-selected' : '')
                        }
                      >
                        <button
                          type="button"
                          className="codex-file-pick"
                          title={item.path}
                          disabled={!settings.access || busy}
                          onClick={() =>
                            toggleCustomerFile(browseClientId, item.path)
                          }
                        >
                          <span
                            className={
                              'codex-check ' + (selected ? 'checked' : '')
                            }
                          >
                            {selected && <Check size={11} />}
                          </span>
                          <FileGlyph name={item.name} size={16} />
                          <span className="truncate">{item.name}</span>
                        </button>
                        <Icon
                          title="预览文件"
                          onClick={() =>
                            setInspectFile({
                              clientId: browseClientId,
                              tab: { path: item.path },
                            })
                          }
                        >
                          <Eye size={14} />
                        </Icon>
                      </div>
                    )
                  })
                )}
              </div>

              <div className="codex-files-foot">
                <span>
                  {totalSelectedFiles > 0
                    ? `已选择 ${totalSelectedFiles} 个文件发送给 Codex`
                    : '点击文件即可勾选附加到对话'}
                </span>
                {totalSelectedFiles > 0 && (
                  <button
                    type="button"
                    className="text-link text-xs"
                    onClick={() => {
                      setRefs([])
                      setExternalRefs([])
                    }}
                  >
                    清空
                  </button>
                )}
              </div>
            </>
          )}
        </aside>
      )}

      {/* Inline File Preview Modal */}
      {inspectFile && (
        <Modal
          title={
            inspectFile.tab.virtual?.name || basename(inspectFile.tab.path)
          }
          close={() => setInspectFile(null)}
          wide
        >
          <div className="inline-preview">
            <Preview
              tab={inspectFile.tab}
              clientId={inspectFile.clientId}
              active
              readonly
              onToast={toast}
              onSaved={(rel) => {
                changed()
                setInspectFile({
                  clientId: inspectFile.clientId,
                  tab: { path: rel },
                })
                if (showFilesPanel && browseClientId === inspectFile.clientId) {
                  void loadBrowseFiles(browseClientId, browseDir)
                }
              }}
            />
          </div>
        </Modal>
      )}
    </div>
  )
}

import { useState, useRef, useEffect } from 'react'
import {
  Archive,
  Plus,
  Search,
  UsersRound,
  ListFilter,
  Settings,
  ChevronLeft,
  LayoutDashboard,
  Languages,
  FileSearch,
} from 'lucide-react'
import { Button, Field, Footer, Modal, Input, StateDot } from './common'
import { CodexGlyph } from './Chat'
import {
  emptyClient,
  type Client,
  type CodexState,
  type Profile,
} from '../shared/domain'
export function Avatar({
  client,
  large = false,
}: {
  client: Client
  large?: boolean
}) {
  let hash = 0
  for (const c of client.name) hash = (hash * 31 + c.charCodeAt(0)) % 6
  return (
    <span className={'avatar hue' + hash + (large ? ' large' : '')}>
      {[...client.name.trim()][0] || '客'}
    </span>
  )
}
export type AppView = 'home' | 'client' | 'codex' | 'translate' | 'check'

export function Sidebar({
  list,
  select,
  selected,
  create,
  config,
  searchKey,
  activeView,
  openView,
  codexState,
}: {
  list: Client[]
  select: (cid: string) => void
  selected: string
  create: () => void
  config: () => void
  searchKey: number
  activeView: AppView
  openView: (v: Exclude<AppView, 'client'>) => void
  codexState: CodexState | null
}) {
  const [term, search] = useState(''),
    [category, filter] = useState(''),
    [archived, archive] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (searchKey) ref.current?.focus()
  }, [searchKey])
  useEffect(() => {
    const c = list.find((c) => c.id === selected)
    if (c) {
      archive(c.archived)
      filter('')
      search('')
    }
  }, [selected, list.find((c) => c.id === selected)?.archived])
  const inView = list.filter((c) => c.archived === archived)
  const categories = Array.from(
    new Set(inView.map((c) => c.category).filter(Boolean)),
  )
  const visible = inView.filter(
    (c) =>
      (!category || category === c.category) &&
      [c.name, c.phone, c.industry, c.tags, c.address, c.contact, c.category]
        .join(' ')
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  )
  const count = list.filter((c) => c.archived).length
  return (
    <>
      <div className="left-top">
        <div className="primary-nav-stack">
          <button
            type="button"
            className={'primary-nav-btn ' + (activeView === 'home' ? 'active' : '')}
            onClick={() => openView('home')}
          >
            <LayoutDashboard size={17} />
            <strong>工作台主页</strong>
          </button>
          <button
            type="button"
            className={
              'primary-nav-btn codex-nav-btn ' +
              (activeView === 'codex' ? 'active' : '')
            }
            onClick={() => openView('codex')}
          >
            <CodexGlyph size={17} />
            <strong>Codex</strong>
            <StateDot state={codexState} />
            <span className="grow" />
            <small>自由对话</small>
          </button>
          <button
            type="button"
            className={
              'primary-nav-btn ' + (activeView === 'translate' ? 'active' : '')
            }
            onClick={() => openView('translate')}
          >
            <Languages size={17} />
            <strong>翻译</strong>
            <span className="grow" />
            <small>译文归档</small>
          </button>
          <button
            type="button"
            className={
              'primary-nav-btn ' + (activeView === 'check' ? 'active' : '')
            }
            onClick={() => openView('check')}
          >
            <FileSearch size={17} />
            <strong>核对</strong>
            <span className="grow" />
            <small>差异比对</small>
          </button>
        </div>
        <label className="search-box">
          <Search size={15} />
          <input
            ref={ref}
            value={term}
            onChange={(e) => search(e.target.value)}
            placeholder="搜索客户"
            aria-label="搜索客户"
          />
          <kbd>{window.workspace.platform === 'darwin' ? '⌘ K' : 'Ctrl K'}</kbd>
        </label>
        <Button className="create-client" variant="outline" onClick={create}>
          <Plus />
          新建客户
        </Button>
      </div>
      <div className="client-label row">
        <span>{archived ? '已归档客户' : '客户列表'}</span>
        <span>{visible.length}</span>
        <span className="grow" />
        {categories.length > 0 && (
          <label
            className={'filter ' + (category ? 'blue' : '')}
            title="按分类筛选"
          >
            <ListFilter size={15} />
            <select
              aria-label="按分类筛选"
              value={category}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="">全部分类</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {category && (
        <button className="filter-label" onClick={() => filter('')}>
          {category} ×
        </button>
      )}
      <div className="customers scroll">
        {visible.map((c) => (
          <button
            key={c.id}
            title={c.name}
            className={
              'client-row ' +
              (activeView === 'client' && c.id === selected ? 'chosen' : '')
            }
            onClick={() => select(c.id)}
          >
            <Avatar client={c} />
            <span className="truncate">{c.name}</span>
          </button>
        ))}
        {!visible.length && (
          <div className="no-clients">
            <UsersRound size={21} />
            <span>
              {term || category
                ? '未找到匹配的客户'
                : archived
                  ? '暂无归档客户'
                  : '暂无客户'}
            </span>
          </div>
        )}
      </div>
      <div className="left-foot">
        <button
          onClick={() => {
            archive(!archived)
            filter('')
            search('')
          }}
        >
          {archived ? <ChevronLeft /> : <Archive />}
          {archived ? '返回客户列表' : '已归档客户'}
          <span className="grow" />
          {!archived && <small>{count}</small>}
        </button>
        <button onClick={config}>
          <Settings />
          系统设置
        </button>
      </div>
    </>
  )
}
export function NewClient({
  close,
  create,
  categories,
}: {
  close: () => void
  create: (p: Profile) => Promise<void>
  categories: string[]
}) {
  const [p, set] = useState(emptyClient()),
    [busy, loading] = useState(false)
  const field = (
    k: 'name' | 'category' | 'contact' | 'phone',
    label: string,
    placeholder: string,
  ) => (
    <Field label={label}>
      <Input
        autoFocus={k === 'name'}
        required={k === 'name'}
        maxLength={240}
        value={p[k]}
        placeholder={placeholder}
        onChange={(e) => set({ ...p, [k]: e.target.value })}
        list={k === 'category' ? 'categories' : undefined}
      />
    </Field>
  )
  return (
    <Modal title="新建客户" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          loading(true)
          try {
            await create(p)
            close()
          } finally {
            loading(false)
          }
        }}
      >
        <div className="modal-body field-grid">
          {field('name', '客户名称', '公司或个人名称')}
          {field('category', '客户分类', '选择或输入分类')}
          {field('contact', '联系人', '姓名')}
          {field('phone', '联系方式', '电话或邮箱')}
          <datalist id="categories">
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </datalist>
        </div>
        <Footer close={close} submit="创建客户" busy={busy || !p.name.trim()} />
      </form>
    </Modal>
  )
}
export function FirstClient({
  create,
  empty,
}: {
  create: () => void
  empty: boolean
}) {
  return (
    <div className="first-client">
      <svg
        className="desk-art"
        width="162"
        height="124"
        viewBox="0 0 162 124"
        fill="none"
        aria-hidden="true"
      >
        <ellipse cx="80" cy="108" rx="61" ry="5" fill="var(--tint)" />
        <g transform="rotate(-9 74 68)">
          <rect
            x="31"
            y="25"
            width="84"
            height="70"
            rx="9"
            fill="var(--tint)"
            stroke="var(--art-line)"
            strokeWidth="1.6"
          />
          <path d="M32 46h82" stroke="var(--art-line)" strokeWidth="1.6" />
          <path
            d="M42 36h10"
            stroke="var(--primary)"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </g>
        <rect
          x="43"
          y="35"
          width="88"
          height="66"
          rx="9"
          fill="var(--background)"
          stroke="var(--art-line)"
          strokeWidth="1.6"
        />
        <rect x="53" y="49" width="29" height="32" rx="7" fill="var(--tint)" />
        <circle cx="67.5" cy="60" r="5" fill="var(--primary)" opacity=".75" />
        <path d="M58 75c0-10 19-10 19 0" fill="var(--primary)" opacity=".75" />
        <path
          d="M91 55h26M91 65h20M91 75h12"
          stroke="var(--art-line)"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <circle
          cx="122"
          cy="90"
          r="17"
          fill="var(--primary)"
          stroke="var(--background)"
          strokeWidth="3"
        />
        <path
          d="M122 84v12m-6-6h12"
          stroke="white"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
      <h1>{empty ? '创建你的第一位客户' : '选择一位客户'}</h1>
      <p>
        {empty
          ? '在同一个工作区管理客户资料、报价、回款和文件。'
          : '从左侧列表选择客户，或创建新的客户工作区。'}
      </p>
      <Button onClick={create}>
        <Plus />
        新建客户
      </Button>
    </div>
  )
}

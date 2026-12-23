import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Archive,
  ArchiveRestore,
  Building2,
  ChevronRight,
  CheckCheck,
  ContactRound,
  Ellipsis,
  Files as FolderFiles,
  FileText,
  FolderOpen,
  LayoutDashboard,
  Languages,
  FileSearch,
  Minus,
  PanelLeft,
  Square,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'
import logo from '../../assets/mark.svg'
import { api, Button, Context, Icon, StateDot, FileGlyph } from './common'
import { basename, type AiChannel } from '../shared/domain'
import { Avatar, FirstClient, NewClient, Sidebar, type AppView } from './Sidebar'
import Profile from './Profile'
import { Quotes, QuoteEditor, Versions } from './Quotes'
import { Receipts, ReceiptEditor } from './Receipts'
import Files from './Files'
import { Preview } from './Preview'
import Chat, { CodexGlyph } from './Chat'
import Dashboard from './Dashboard'
import Settings from './Settings'
import { useWorkspace } from './useWorkspace'
import './style.css'

const mac = window.workspace.platform === 'darwin'
const pages = [
  ['profile', '客户资料', ContactRound],
  ['quotes', '报价记录', FileText],
  ['receipts', '回款记录', Wallet],
  ['files', '客户文件', FolderFiles],
] as const

function App() {
  const w = useWorkspace()
  const [left, l] = useState(Number(localStorage.getItem('left')) || 234)
  const [lc, hideLeft] = useState(localStorage.getItem('lc') === '1')
  const [view, setView] = useState<AppView>('home')
  const [dashTick, setDashTick] = useState(0)
  const [modal, display] = useState<'new' | 'settings' | 'menu' | ''>('')
  const [searchKey, search] = useState(0)
  const [vw, width] = useState(window.innerWidth)
  const acc = w.account,
    client = acc?.client
  const config = () => display('settings'),
    close = () => display(''),
    create = () => display('new')
  const showAI = () => setView('codex')
  const openHome = () => {
    setView('home')
    setDashTick((t) => t + 1)
  }
  const openView = (next: Exclude<AppView, 'client'>) => {
    if (next === 'home') openHome()
    else setView(next)
  }
  const isAiView = view === 'codex' || view === 'translate' || view === 'check'
  const openClientPage = async (cid: string, targetPage?: import('./common').Page) => {
    if (cid !== w.cid) await w.select(cid)
    if (targetPage) w.go(targetPage)
    setView('client')
  }
  const openClientQuickAction = async (
    kind: 'quote' | 'receipt',
    targetCid?: string,
    planId?: string,
  ) => {
    const chosenCid =
      targetCid ||
      w.cid ||
      w.clients.find((c) => !c.archived)?.id ||
      w.clients[0]?.id
    if (!chosenCid) {
      create()
      return
    }
    if (chosenCid !== w.cid) await w.select(chosenCid)
    w.go(kind === 'quote' ? 'quotes' : 'receipts')
    setView('client')
    if (kind === 'quote') w.editor({ kind: 'quote' })
    else w.editor({ kind: 'receipt', plan: planId })
  }
  const openClientFileFromHome = async (targetCid: string, relPath: string) => {
    if (targetCid !== w.cid) await w.select(targetCid)
    w.open(relPath)
    setView('client')
  }
  const sendFileToCodexFromHome = async (targetCid: string, relPath: string) => {
    if (!w.settings?.access) return w.toast('请先在设置中开启文件引用')
    if (targetCid !== w.cid) await w.select(targetCid)
    w.setRefs([...new Set([...w.refs, relPath])])
    setView('codex')
  }
  const clientPage = w.active ? 'files' : w.page
  const attach = (items: string[]) => {
    if (!w.settings?.access) return w.toast('请先在设置中开启文件引用')
    if (items.some((x) => w.dirtyPaths.includes(x)))
      return w.toast('请先保存要引用的文件')
    w.setRefs([...new Set([...w.refs, ...items])])
    setView('codex')
  }
  const attachable =
    w.tabs.find(
      (t) =>
        t.path === w.active && !t.virtual && !w.dirtyPaths.includes(t.path),
    )?.path || ''
  useEffect(() => {
    document
      .querySelector('.open-tabs .current')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [w.active])
  const actualLeft = lc ? 0 : Math.min(left, vw - 504)
  useEffect(() => {
    for (const [key, n] of Object.entries({
      left,
      lc: Number(lc),
    }))
      localStorage.setItem(key, String(n))
  }, [left, lc])
  useEffect(() => {
    const resize = () => width(window.innerWidth)
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || modal || w.editing) return
      switch (e.key.toLowerCase()) {
        case 'k':
          hideLeft(false)
          search((k) => k + 1)
          break
        case 'n':
          create()
          break
        case 'w':
          if (w.active) w.close(w.active)
          break
        case ',':
          config()
          break
        case 'b':
          hideLeft((v) => !v)
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('resize', resize)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', key)
    }
  })
  function drag() {
    return (
      <div
        className="divider left"
        role="separator"
        aria-orientation="vertical"
        title="拖动调整宽度，双击恢复"
        onDoubleClick={() => l(234)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          document.body.style.cursor = 'col-resize'
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          l(Math.min(390, Math.max(190, e.clientX)))
        }}
        onLostPointerCapture={() => (document.body.style.cursor = '')}
      />
    )
  }
  const controls = mac ? null : (
    <div className="win-controls">
      <button title="最小化" onClick={() => api('window', 'minimize')}>
        <Minus />
      </button>
      <button title="最大化或还原" onClick={() => api('window', 'maximize')}>
        <Square />
      </button>
      <button
        title="关闭工作台"
        onClick={async () => {
          await w.flush()
          await api('window', 'close')
        }}
      >
        <X />
      </button>
    </div>
  )
  const area = (
    <>
      <aside className="left-pane pane" hidden={lc}>
        <div className="topbar brand">
          <img src={logo} alt="" />
          <strong>Workspace</strong>
          <span className="grow" />
          <Icon title="折叠客户栏" onClick={() => hideLeft(true)}>
            <PanelLeft />
          </Icon>
        </div>
        <Sidebar
          list={w.clients}
          selected={w.cid}
          select={async (cid) => {
            await w.select(cid)
            setView('client')
          }}
          create={create}
          config={config}
          searchKey={searchKey}
          activeView={view}
          openView={openView}
          codexState={w.state}
        />
        {drag()}
      </aside>
      <main className="pane">
        <div className="topbar center-bar">
          {lc && (
            <Icon title="展开客户栏" onClick={() => hideLeft(false)}>
              <PanelLeft />
            </Icon>
          )}
          {view === 'home' ? (
            <>
              <LayoutDashboard size={15} />
              <strong>工作台主页</strong>
              <span className="grow" />
              <Button
                size="sm"
                variant="outline"
                onClick={() => setView('codex')}
              >
                <CodexGlyph size={15} />
                打开 Codex
                <StateDot state={w.state} />
              </Button>
              {controls}
            </>
          ) : isAiView ? (
            <>
              {view === 'translate' ? (
                <Languages size={16} />
              ) : view === 'check' ? (
                <FileSearch size={16} />
              ) : (
                <CodexGlyph size={17} />
              )}
              <strong>
                {view === 'translate'
                  ? '翻译'
                  : view === 'check'
                    ? '核对'
                    : 'Codex'}
              </strong>
              <StateDot state={w.state} />
              <span className="grow" />
              <Button size="sm" variant="outline" onClick={openHome}>
                <LayoutDashboard />
                工作台主页
              </Button>
              {client && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setView('client')}
                >
                  <Building2 />
                  返回客户工作区
                </Button>
              )}
              {controls}
            </>
          ) : (
            <>
              <Building2 size={15} />
              <span>客户工作区</span>
              {client && (
                <>
                  <ChevronRight size={14} />
                  <strong className="truncate">{client.name}</strong>
                </>
              )}
              <span className="grow" />
              {client && (
                <button className="saved" onClick={w.flush}>
                  <CheckCheck size={14} />
                  {w.saved}
                </button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setView('codex')}
              >
                <CodexGlyph size={15} />
                打开 Codex
                <StateDot state={w.state} />
              </Button>
              {controls}
            </>
          )}
        </div>
        {view === 'home' ? (
          <Dashboard
            clients={w.clients}
            refreshTick={dashTick + w.filesTick}
            onCreateClient={create}
            onOpenCodex={() => setView('codex')}
            onOpenClient={(cid, p) => void openClientPage(cid, p)}
            onQuickAction={(kind, cid, planId) =>
              void openClientQuickAction(kind, cid, planId)
            }
            onOpenFile={(cid, rel) => void openClientFileFromHome(cid, rel)}
            onSendFileToCodex={(cid, rel) =>
              void sendFileToCodexFromHome(cid, rel)
            }
            toast={w.toast}
          />
        ) : isAiView && w.settings ? (
          <Chat
            key={`${view}-${w.cid || 'standalone'}`}
            channel={view as AiChannel}
            clients={w.clients}
            activeClientId={w.cid}
            settings={w.settings}
            applySettings={w.apply}
            state={w.state}
            refs={w.refs}
            setRefs={w.setRefs}
            markBusy={w.markBusy}
            showSettings={config}
            toast={w.toast}
            flush={w.flush}
            changed={() => w.changed()}
          />
        ) : (
          <>
            {w.tabs.length > 0 && (
          <div className="open-tabs">
            <button
              className={!w.active ? 'current' : ''}
              onClick={() => w.go(w.page)}
            >
              <Building2 />
              {client?.name}
            </button>
            {w.tabs.map((t) => (
              <div
                className={'open-tab ' + (w.active === t.path ? 'current' : '')}
                key={t.path}
              >
                <button onClick={() => w.open(t.path)}>
                  <FileGlyph name={t.path} size={14} />
                  <span className="truncate">
                    {basename(t.path)}
                    {w.dirtyPaths.includes(t.path) ? ' •' : ''}
                  </span>
                </button>
                <button
                  aria-label={'关闭 ' + basename(t.path)}
                  onClick={() => w.close(t.path)}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
        )}
        {!w.ready ? (
          <div className="first-client muted">正在打开工作台…</div>
        ) : !client || !acc ? (
          <FirstClient create={create} empty={w.clients.length === 0} />
        ) : (
          <>
            <div
              key={client.id}
              className="workarea scroll"
              hidden={!!w.active}
            >
              <div className="client-heading">
                <Avatar client={client} large />
                <div className="grow min-w-0">
                  <h1 className="truncate" title={client.name}>
                    {client.name || '未命名客户'}
                  </h1>
                  <div className="tags">
                    {client.archived && <span className="tag">已归档</span>}
                    {client.code && <span className="tag">{client.code}</span>}
                    {client.category && (
                      <span className="tag brand-tag">{client.category}</span>
                    )}
                    {client.tags
                      .split(/[,，、]/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .map((t, i) => (
                        <span className="tag" key={i}>
                          {t}
                        </span>
                      ))}
                    {!client.category &&
                      !client.archived &&
                      !client.tags &&
                      !client.code && (
                        <span>{client.industry || '客户工作区'}</span>
                      )}
                  </div>
                </div>
                <div className="row gap-1">
                  <Icon
                    title="打开客户目录"
                    onClick={() => api('reveal', client.id, '', true)}
                  >
                    <FolderOpen />
                  </Icon>
                  <Icon title="客户操作" onClick={() => display('menu')}>
                    <Ellipsis />
                  </Icon>
                </div>
                {modal === 'menu' && (
                  <>
                    <div className="click-out" onClick={close} />
                    <div className="popup client-menu">
                      <button
                        onClick={() => {
                          close()
                          void w.archive()
                        }}
                      >
                        {client.archived ? <ArchiveRestore /> : <Archive />}
                        {client.archived ? '恢复客户' : '归档客户'}
                      </button>
                      <button
                        className="red"
                        onClick={() => {
                          close()
                          void w.remove()
                        }}
                      >
                        <Trash2 />
                        删除客户
                      </button>
                    </div>
                  </>
                )}
              </div>
              <nav className="modules">
                {pages.map(([key, label, Glyph]) => (
                  <button
                    key={key}
                    onClick={async () => {
                      await w.flush()
                      w.go(key)
                    }}
                    className={clientPage === key ? 'active' : ''}
                  >
                    <Glyph />
                    {label}
                    {key === 'quotes' && acc.quotes.length > 0 && (
                      <small>{acc.quotes.length}</small>
                    )}
                    {key === 'receipts' && acc.receipts.length > 0 && (
                      <small>{acc.receipts.length}</small>
                    )}
                  </button>
                ))}
              </nav>
              {w.page === 'profile' ? (
                <Profile />
              ) : w.page === 'quotes' ? (
                <Quotes />
              ) : w.page === 'receipts' ? (
                <Receipts />
              ) : (
                <Files dir={w.dir} setDir={w.setDir} />
              )}
            </div>
            {w.tabs.map((t) => (
              <Preview key={t.path} tab={t} active={t.path === w.active} />
            ))}
          </>
        )}
          </>
        )}
      </main>
    </>
  )
  return (
    <div
      className={'app ' + (mac ? 'mac ' : '') + (lc ? 'left-closed' : '')}
      style={{
        gridTemplateColumns: actualLeft + 'px minmax(0,1fr)',
      }}
    >
      <Context.Provider
        value={
          acc && w.settings
            ? {
                account: acc,
                refresh: w.refresh,
                saveProfile: w.saveProfile,
                flush: w.flush,
                toast: w.toast,
                open: w.open,
                filesTick: w.filesTick,
                changed: w.changed,
                editor: w.editor,
                go: w.go,
                settings: w.settings,
                applySettings: w.apply,
                preview: attachable,
                dirty: w.dirty,
                dirtyPaths: w.dirtyPaths,
                notifySaved: w.notifySaved,
                attach,
                showAI,
              }
            : null
        }
      >
        {area}
        {w.editing?.kind === 'quote' && <QuoteEditor {...w.editing} />}
        {w.editing?.kind === 'receipt' && <ReceiptEditor {...w.editing} />}
        {w.editing?.kind === 'versions' && <Versions quote={w.editing.quote} />}
      </Context.Provider>
      {modal === 'new' && (
        <NewClient
          create={async (p) => {
            await w.create(p)
            setView('client')
          }}
          close={close}
          categories={[
            ...new Set(w.clients.map((c) => c.category).filter(Boolean)),
          ]}
        />
      )}
      {modal === 'settings' && w.settings && (
        <Settings
          close={close}
          settings={w.settings}
          apply={w.apply}
          state={w.state}
          retest={w.retest}
          flush={w.flush}
        />
      )}
      {w.notice && (
        <button className="toast" role="status" onClick={() => w.notify('')}>
          {w.notice}
          <X size={14} />
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)

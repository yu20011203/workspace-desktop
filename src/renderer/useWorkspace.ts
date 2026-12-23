import { useEffect, useRef, useState } from 'react'
import {
  api,
  showError,
  type DataTab,
  type Editor,
  type Page,
  type Virtual,
} from './common'
import {
  isSub,
  type Client,
  type Account,
  type CodexState,
  type Settings,
  type Profile,
} from '../shared/domain'
export function useWorkspace() {
  const [clients, list] = useState<Client[]>([]),
    [account, set] = useState<Account>(),
    [ready, loaded] = useState(false)
  const [settings, apply] = useState<Settings>(),
    [state, status] = useState<CodexState | null>(null)
  const [page, tab] = useState<Page>('profile'),
    [editing, editor] = useState<Editor | null>(null)
  const [tabs, showTabs] = useState<DataTab[]>([]),
    [active, activate] = useState(''),
    [dir, setDir] = useState('')
  const [filesTick, tick] = useState(0),
    [dirtyPaths, flag] = useState<string[]>([])
  const [saved, message] = useState('已自动保存'),
    [notice, notify] = useState('')
  const [refs, setRefs] = useState<string[]>([]),
    [aiBusy, markBusy] = useState(false)
  const pending = useRef<Client | undefined>(undefined),
    inFlight = useRef<Promise<void> | null>(null)
  const delay = useRef<number>(0),
    timeout = useRef<number>(0),
    current = useRef('')
  const cid = account?.client.id || ''
  function toast(text: string) {
    notify(text)
    clearTimeout(timeout.current)
    timeout.current = window.setTimeout(() => notify(''), 4200)
  }
  function retest() {
    status(null)
    api('status')
      .then(status)
      .catch((e) => status({ ok: false, label: showError(e), path: '' }))
  }
  async function refresh() {
    const key = current.current
    const [c, a] = await Promise.all([
      api('clients'),
      key ? api('account', key) : undefined,
    ])
    if (key !== current.current) return
    list(c)
    if (a) set({ ...a, client: pending.current || a.client })
  }
  async function flush() {
    clearTimeout(delay.current)
    if (inFlight.current) await inFlight.current
    const next = pending.current
    if (!next) return
    if (!next.name.trim()) {
      message('请填写客户名称')
      throw Error('客户名称不能为空')
    }
    const run = async () => {
      try {
        const saved = await api('client', next, next.id)
        list((xs) => xs.map((c) => (c.id === saved.id ? saved : c)))
        if (pending.current === next) {
          pending.current = undefined
          message('已自动保存')
        }
      } catch (e) {
        message('未保存 · 点击重试')
        throw e
      }
    }
    inFlight.current = run()
    try {
      await inFlight.current
    } finally {
      inFlight.current = null
    }
  }
  function saveProfile(p: Profile) {
    if (!account) return
    const edited = { ...account.client, ...p }
    pending.current = edited
    message('正在保存…')
    set({ ...account, client: edited })
    clearTimeout(delay.current)
    delay.current = window.setTimeout(() => {
      void flush().catch((e) => toast(showError(e)))
    }, 480)
  }
  function dirty(path: string, v: boolean) {
    flag((paths) =>
      v
        ? paths.includes(path)
          ? paths
          : [...paths, path]
        : paths.filter((p) => p !== path),
    )
  }
  useEffect(() => {
    void api('protect', !!dirtyPaths.length || !!pending.current)
  }, [dirtyPaths, saved])
  async function canLeave() {
    await flush()
    if (
      dirtyPaths.length &&
      !window.confirm('有未保存的文本文件。要放弃编辑并切换客户吗？')
    )
      return false
    if (aiBusy) {
      if (!window.confirm('切换客户将停止本次 AI 任务，是否继续？'))
        return false
      await api('stop')
      markBusy(false)
    }
    return true
  }
  async function load(cid: string) {
    current.current = cid
    const acc = cid ? await api('account', cid) : undefined
    if (current.current !== cid) return
    set(acc)
    tab('profile')
    editor(null)
    showTabs([])
    flag([])
    activate('')
    setDir('')
    setRefs([])
    message('已自动保存')
    localStorage.setItem('selected', cid)
    await api('watch', cid)
  }
  async function select(id: string) {
    if (id !== cid && (await canLeave())) await load(id)
  }
  async function create(p: Profile) {
    if (!(await canLeave())) return
    const c = await api('client', p)
    list(await api('clients'))
    await load(c.id)
    toast('已创建客户工作区')
  }
  async function remove() {
    await flush()
    if (await api('removeClient', cid)) {
      const c = await api('clients')
      list(c)
      await load(c.find((x) => !x.archived)?.id || '')
      toast('客户已删除')
    }
  }
  async function archive() {
    if (!account) return
    await flush()
    await api('archive', cid, !account.client.archived)
    await refresh()
    toast(account.client.archived ? '已恢复客户' : '已归档，可从左下角查看')
  }
  useEffect(() => {
    const fail = (e: PromiseRejectionEvent) => {
      e.preventDefault()
      toast(showError(e.reason))
    }
    window.addEventListener('unhandledrejection', fail)
    void (async () => {
      apply(await api('settings'))
      retest()
      const all = await api('clients')
      list(all)
      await load(
        all.find((c) => c.id === localStorage.getItem('selected'))?.id ||
          all.find((c) => !c.archived)?.id ||
          '',
      )
      loaded(true)
    })()
    const off = window.workspace.onFiles((id) => {
      if (id === current.current) tick((t) => t + 1)
    })
    return () => {
      off()
      window.removeEventListener('unhandledrejection', fail)
    }
  }, [])
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)')
    const theme = () =>
      document.documentElement.classList.toggle(
        'dark',
        settings?.theme === 'dark' ||
          (settings?.theme === 'system' && system.matches),
      )
    theme()
    system.addEventListener('change', theme)
    return () => system.removeEventListener('change', theme)
  }, [settings])
  function open(path: string, virtual?: Virtual) {
    showTabs((xs) => {
      const visible = xs.filter(
        (t) =>
          !(
            active === t.path &&
            t.virtual &&
            path === '客户资料/' + t.virtual.name
          ),
      )
      return visible.some((t) => t.path === path)
        ? visible
        : [...visible, { path, virtual }]
    })
    activate(path)
  }
  function close(path: string) {
    if (
      dirtyPaths.includes(path) &&
      !window.confirm('放弃此文件的未保存更改？')
    )
      return
    dirty(path, false)
    const next = tabs.filter((t) => t.path !== path)
    showTabs(next)
    if (active === path) activate(next.at(-1)?.path || '')
  }
  function go(p: Page) {
    activate('')
    tab(p)
  }
  function changed(from?: string, to?: string) {
    tick((t) => t + 1)
    if (!from) return
    const change = (path: string) =>
      isSub(path, from) ? (to ? to + path.slice(from.length) : '') : path
    showTabs((ts) =>
      ts.map((t) => ({ ...t, path: change(t.path) })).filter((t) => t.path),
    )
    flag((xs) => xs.map(change).filter(Boolean))
    setRefs((xs) => xs.map(change).filter(Boolean))
    activate(change(active))
    void refresh()
  }
  function notifySaved(path: string) {
    changed()
    toast('已保存到 ' + path)
  }
  return {
    clients,
    account,
    settings,
    apply,
    state,
    retest,
    ready,
    page,
    go,
    editing,
    editor,
    tabs,
    active,
    dir,
    setDir,
    filesTick,
    saved,
    notice,
    notify,
    refs,
    setRefs,
    aiBusy,
    markBusy,
    dirtyPaths,
    cid,
    toast,
    refresh,
    flush,
    saveProfile,
    dirty,
    select,
    create,
    remove,
    archive,
    open,
    close,
    changed,
    notifySaved,
  }
}

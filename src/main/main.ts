import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  ipcMain,
  nativeTheme,
  shell,
  session,
  type IpcMainInvokeEvent,
} from 'electron'
import path from 'node:path'
import * as fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { z, ZodError } from 'zod'
import { Store } from './store'
import { Files, inspect, safeName } from './files'
import { StandaloneCodex } from './standalone'
import { Assistant, locateCodex, probe } from './codex'
import { codexThreadRef, STANDALONE_CID, id } from '../shared/domain'
import { recover, restore, snapshot, migrate } from './backup'
import { inspectClientSheet } from './xlsx-media'
import {
  basename,
  parent,
  suffix,
  today,
  ledger,
  profileSchema,
  receiptSchema,
  quoteSchema,
  reasoningLevels,
  type Currency,
  type DashboardCurrencyMetric,
  type DashboardData,
  type DashboardPipelineItem,
  type DashboardQuoteAlert,
  type DashboardReceivableAlert,
  type DashboardRecentClient,
  type DashboardRecentFile,
  type Settings,
} from '../shared/domain'
import type { Actions } from '../shared/bridge'
import WordExtractor from 'word-extractor'

const testDir = !app.isPackaged && process.env.WORKSPACE_TEST_DIR
if (testDir) app.setPath('userData', path.join(testDir, 'preferences'))
else
  app.setPath(
    'userData',
    path.join(app.getPath('appData'), 'Workspace Desktop'),
  )
const entry = path.join(__dirname, 'ui', 'index.html')
const locationFile = path.join(app.getPath('userData'), 'location.json')
const defaultRoot = testDir
  ? path.join(testDir, 'data')
  : path.join(app.getPath('home'), 'Workspace')
let win: BrowserWindow
let store: Store, files: Files, ai: Assistant, standalone: StandaloneCodex
const aiBusy = () => !!ai?.task
let opts: Settings
let watcher: fs.FSWatcher | undefined,
  dirty = false,
  changing = false
let timer: NodeJS.Timeout | undefined

function readJSON(file: string) {
  if (!fs.existsSync(file)) return {}
  inspect(file)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}
function writeJSON(file: string, obj: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + Date.now() + '.tmp'
  fs.writeFileSync(temp, JSON.stringify(obj, null, 2), { flag: 'wx' })
  fs.renameSync(temp, file)
}
function saveOptions() {
  const { theme, access, root, codex, aiModel = '', aiEffort = 'low' } = opts
  writeJSON(locationFile, { root, codex })
  writeJSON(path.join(root, 'settings', 'preferences.json'), {
    theme,
    access,
    aiModel,
    aiEffort,
  })
  nativeTheme.themeSource = theme
  return opts
}
function setup(root: string, manual: string) {
  if (!path.isAbsolute(root)) throw Error('数据路径无效')
  fs.mkdirSync(root, { recursive: true })
  inspect(root)
  recover(root)
  for (const part of [
    'database',
    'clients',
    'settings',
    'backups',
    'database/workspace.db',
  ]) {
    const p = path.join(root, part)
    if (fs.existsSync(p)) inspect(p)
  }
  const pref = readJSON(path.join(root, 'settings', 'preferences.json'))
  opts = {
    root,
    codex: manual,
    theme: z
      .enum(['system', 'dark', 'light'])
      .catch('system')
      .parse(pref.theme),
    access: pref.access !== false,
    aiModel: typeof pref.aiModel === 'string' ? pref.aiModel.slice(0, 120) : '',
    aiEffort: z.enum(reasoningLevels).catch('low').parse(pref.aiEffort),
  }
  store = new Store(root)
  files = new Files(store)
  standalone = new StandaloneCodex(root)
  const emit: ConstructorParameters<typeof Assistant>[2] = (e) => {
    if (win && !win.isDestroyed()) win.webContents.send('workspace:ai', e)
  }
  ai = new Assistant(store, files, emit, standalone)
  saveOptions()
}
function watch(cid: string) {
  watcher?.close()
  clearTimeout(timer)
  if (!cid) return
  const change = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (!win.isDestroyed()) win.webContents.send('workspace:files', cid)
    }, 220)
  }
  watcher = fs.watch(files.root(cid), { recursive: true }, change)
  watcher.on('error', () => {
    watcher?.close()
    change()
  })
}
function confirm(message: string, detail: string, button = '确认') {
  return (
    dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: 'Workspace',
      message,
      detail,
      buttons: ['取消', button],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    }) === 1
  )
}
function requireIdle() {
  if (dirty || aiBusy()) throw Error('请先保存文件并结束当前 AI 任务')
}
function diffDays(fromIso: string, toIso: string) {
  const a = Date.parse(fromIso + 'T00:00:00Z')
  const b = Date.parse(toIso + 'T00:00:00Z')
  if (Number.isNaN(a) || Number.isNaN(b)) return 0
  return Math.round((b - a) / 86400000)
}
function buildDashboard(): DashboardData {
  const now = Date.now()
  const todayStr = today()
  const allClients = store.list()
  const activeClients = allClients.filter((c) => !c.archived)
  const byCurrency: Record<string, DashboardCurrencyMetric> = {}
  const ensureCur = (cur: string) =>
    (byCurrency[cur] ||= {
      activeQuote: 0,
      deal: 0,
      due: 0,
      paid: 0,
      left: 0,
      overdue: 0,
    })

  let activeQuoteCount = 0
  let dealQuoteCount = 0
  const overdue: DashboardReceivableAlert[] = []
  const upcoming: DashboardReceivableAlert[] = []
  const staleQuotes: DashboardQuoteAlert[] = []
  const draftQuotes: DashboardQuoteAlert[] = []
  const pipeline: DashboardPipelineItem[] = []
  const recentClients: DashboardRecentClient[] = []
  const recentFiles: DashboardRecentFile[] = []

  for (const client of activeClients) {
    const acc = store.account(client.id)
    const led = ledger(acc.quotes, acc.receipts, todayStr)
    const pendingLeft: Record<string, number> = {}
    for (const [cur, m] of Object.entries(led.byCurrency)) {
      const bucket = ensureCur(cur)
      bucket.deal += m.deal
      bucket.due += m.due
      bucket.paid += m.paid
      bucket.left += m.left
      bucket.overdue += m.overdue
      if (m.left > 0) pendingLeft[cur] = (pendingLeft[cur] || 0) + m.left
    }

    const paidByQuote = new Map<string, number>()
    for (const r of acc.receipts) {
      paidByQuote.set(r.quoteId, (paidByQuote.get(r.quoteId) || 0) + r.amount)
    }

    let clientActiveQuotes = 0
    for (const q of acc.quotes) {
      const cur = (q.currency || 'CNY') as Currency
      const isActiveStage =
        q.status === '草稿' || q.status === '已发送' || q.status === '洽谈中'
      if (isActiveStage) {
        activeQuoteCount++
        clientActiveQuotes++
        ensureCur(cur).activeQuote += q.amount
      }
      if (q.status === '已成交') dealQuoteCount++

      const idleDays = Math.floor((now - q.updated) / 86400000)
      if ((q.status === '已发送' || q.status === '洽谈中') && idleDays >= 7) {
        staleQuotes.push({
          clientId: client.id,
          clientName: client.name,
          quoteId: q.id,
          quoteNumber: q.number,
          project: q.project,
          status: q.status,
          currency: cur,
          amount: q.amount,
          updated: q.updated,
          idleDays,
        })
      }
      if (q.status === '草稿') {
        draftQuotes.push({
          clientId: client.id,
          clientName: client.name,
          quoteId: q.id,
          quoteNumber: q.number,
          project: q.project,
          status: q.status,
          currency: cur,
          amount: q.amount,
          updated: q.updated,
          idleDays,
        })
      }
      if (q.status !== '未成交') {
        const paid = paidByQuote.get(q.id) || 0
        const dueTotal = q.status === '已成交' ? q.deal : q.amount
        const left = Math.max(0, dueTotal - paid)
        const progress =
          q.status === '已成交' && dueTotal > 0
            ? Math.min(100, Math.round((100 * paid) / dueTotal))
            : 0
        pipeline.push({
          clientId: client.id,
          clientName: client.name,
          quoteId: q.id,
          quoteNumber: q.number,
          project: q.project,
          status: q.status,
          currency: cur,
          amount: q.amount,
          deal: q.deal,
          paid,
          left,
          progress,
          date: q.date,
          updated: q.updated,
        })
      }
    }

    for (const inst of led.installments) {
      if (inst.left <= 0 || !inst.due) continue
      const daysUntil = diffDays(todayStr, inst.due)
      const item: DashboardReceivableAlert = {
        clientId: client.id,
        clientName: client.name,
        quoteId: inst.quote.id,
        quoteNumber: inst.quote.number,
        project: inst.quote.project,
        planId: inst.id,
        title: inst.title || '',
        piNumber: inst.piNumber || '',
        currency: inst.currency,
        left: inst.left,
        due: inst.due,
        daysDiff: daysUntil,
      }
      if (inst.overdue) overdue.push(item)
      else if (daysUntil >= 0 && daysUntil <= 7) upcoming.push(item)
    }

    recentClients.push({
      id: client.id,
      name: client.name,
      code: client.code || '',
      category: client.category || '',
      updated: client.updated,
      activeQuotes: clientActiveQuotes,
      pendingLeft,
    })

    // Collect recent files across client folders (depth <= 2 for speed)
    const walkFiles = (dir: string, depth: number) => {
      if (depth > 2) return
      try {
        for (const entry of files.list(client.id, dir)) {
          if (entry.dir) walkFiles(entry.path, depth + 1)
          else {
            recentFiles.push({
              clientId: client.id,
              clientName: client.name,
              path: entry.path,
              name: entry.name,
              size: entry.size,
              modified: entry.modified,
            })
          }
        }
      } catch {}
    }
    walkFiles('', 0)
  }

  overdue.sort((a, b) => a.daysDiff - b.daysDiff || b.left - a.left)
  upcoming.sort((a, b) => a.daysDiff - b.daysDiff || b.left - a.left)
  staleQuotes.sort((a, b) => b.idleDays - a.idleDays)
  draftQuotes.sort((a, b) => b.updated - a.updated)
  pipeline.sort((a, b) => b.updated - a.updated)
  recentClients.sort((a, b) => b.updated - a.updated)
  recentFiles.sort((a, b) => b.modified - a.modified)

  return {
    today: todayStr,
    summary: {
      totalClients: activeClients.length,
      activeQuoteCount,
      dealQuoteCount,
      byCurrency,
    },
    overdue: overdue.slice(0, 12),
    upcoming: upcoming.slice(0, 10),
    staleQuotes: staleQuotes.slice(0, 10),
    draftQuotes: draftQuotes.slice(0, 8),
    pipeline: pipeline.slice(0, 15),
    recentClients: recentClients.slice(0, 6),
    recentFiles: recentFiles.slice(0, 8),
  }
}
function changeDirectory(restoreBackup: boolean) {
  requireIdle()
  const dest = dialog.showOpenDialogSync(win, {
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: restoreBackup ? path.join(opts.root, 'backups') : undefined,
    title: restoreBackup
      ? '选择完整备份目录'
      : '选择空目录以复制数据，或打开已有工作台',
  })?.[0]
  if (!dest) return ''
  const exists = fs.existsSync(path.join(dest, 'database', 'workspace.db'))
  if (!restoreBackup && fs.existsSync(path.join(dest, 'workspace-backup.json')))
    throw Error('这是备份目录，请使用「恢复备份」')
  const message = restoreBackup
    ? '用备份恢复全部客户数据？'
    : exists
      ? '切换到已有的工作台？'
      : '将当前客户数据复制到新目录？'
  if (
    !confirm(
      message,
      dest +
        '\n' +
        (restoreBackup ? '当前数据会先完整备份。' : '原目录将保留。') +
        '完成后工作台会重新加载。',
      '继续',
    )
  )
    return ''
  changing = true
  const last = opts
  watch('')
  try {
    if (restoreBackup) {
      const safety = restore(store, dest)
      setup(last.root, last.codex)
      dialog.showMessageBoxSync(win, {
        type: 'info',
        message: '已恢复全部数据',
        detail: '恢复前的数据已保存在\n' + safety,
      })
    } else {
      const root = migrate(store, dest)
      const previous = store
      setup(root, last.codex)
      previous.close()
    }
    win.reload()
    return dest
  } catch (e) {
    if (!store.db.isOpen) setup(last.root, last.codex)
    throw e
  } finally {
    changing = false
  }
}

const actions: {
  [K in keyof Actions]: (
    ...args: Parameters<Actions[K]>
  ) => ReturnType<Actions[K]> | Promise<ReturnType<Actions[K]>>
} = {
  settings: () => opts,
  preferences: (theme, access) => {
    opts.theme = z.enum(['system', 'light', 'dark']).parse(theme)
    opts.access = z.boolean().parse(access)
    return saveOptions()
  },
  aiConfig: (aiModel, aiEffort) => {
    opts.aiModel = z.string().trim().max(120).parse(aiModel)
    opts.aiEffort = z.enum(reasoningLevels).parse(aiEffort)
    return saveOptions()
  },
  chooseCodex: (auto) => {
    if (aiBusy()) throw Error('请先停止 AI 任务')
    const target = auto
      ? ''
      : dialog.showOpenDialogSync(win, {
          properties: ['openFile'],
          title: '选择 Codex CLI（codex.exe 或 codex）',
          filters:
            process.platform === 'win32'
              ? [{ name: 'Codex', extensions: ['exe', 'cmd'] }]
              : undefined,
        })?.[0]
    if (target === undefined) return opts
    if (target && !locateCodex(target))
      throw Error('请选择有效的 Codex CLI 可执行文件')
    opts.codex = target
    return saveOptions()
  },
  status: () => probe(opts.codex),
  root: () => changeDirectory(false),
  restore: () => changeDirectory(true),
  backup: () => {
    requireIdle()
    return snapshot(store)
  },
  clients: () => store.list(),
  dashboard: () => buildDashboard(),
  account: (cid) => store.account(cid),
  client: (data, cid) => {
    const body = profileSchema.parse(data)
    if (cid) files.validateRefs(cid, body.files)
    else body.files = []
    const c = store.saveClient(body, cid)
    if (!cid)
      try {
        files.root(c.id)
      } catch (e) {
        store.removeClient(c.id)
        throw e
      }
    return c
  },
  archive: (cid, v) => store.archive(cid, z.boolean().parse(v)),
  removeClient: async (cid) => {
    requireIdle()
    const c = store.require(cid)
    if (
      !confirm(
        '删除「' + c.name + '」？',
        '将删除客户、全部业务记录和对话。客户文件夹会移入系统回收站。建议先备份。',
        '删除客户',
      )
    )
      return false
    const dir = files.root(cid)
    watch('')
    try {
      await shell.trashItem(dir)
      ai.removeSession(cid)
      store.removeClient(cid)
      return true
    } catch (e) {
      watch(cid)
      throw e
    }
  },
  saveQuote: (cid, q, qid, base) => {
    const parsed = quoteSchema.parse(q)
    if (!qid && !parsed.salesperson) throw Error('请填写业务员姓名')
    files.validateRefs(cid, parsed.files)
    return store.saveQuote(cid, parsed, qid, base)
  },
  versions: (cid, qid) => store.versions(cid, qid),
  deleteQuote: (cid, qid) => {
    if (
      !confirm(
        '删除报价及其全部版本？',
        '此操作无法撤销，附件将保留在客户目录。',
        '删除报价',
      )
    )
      return false
    store.deleteQuote(cid, qid)
    return true
  },
  saveReceipt: (cid, r, rid) => {
    const parsed = receiptSchema.parse(r)
    if (!rid && !parsed.salesperson) throw Error('请填写业务员姓名')
    files.validateRefs(cid, parsed.files)
    return store.saveReceipt(cid, parsed, rid)
  },
  deleteReceipt: (cid, rid) => {
    if (
      !confirm(
        '删除此笔回款？',
        '剩余应收将重新计算，凭证文件会保留。',
        '删除回款',
      )
    )
      return false
    store.deleteReceipt(cid, rid)
    return true
  },
  list: (cid, dir) => files.list(cid, dir),
  folders: (cid) => files.folders(cid),
  read: (cid, rel) =>
    cid === STANDALONE_CID ? standalone.read(rel) : files.read(cid, rel),
  legacyWord: async (cid, rel) => {
    if (suffix(rel) !== 'doc') throw Error('请选择 DOC 文件')
    const fileData =
      cid === STANDALONE_CID
        ? standalone.read(rel, 30000000)
        : files.read(cid, rel, 30000000)
    return (
      await new WordExtractor().extract(Buffer.from(fileData.data))
    ).getBody()
  },
  import: (cid, dir) => {
    const paths = dialog.showOpenDialogSync(win, {
      properties: ['openFile', 'multiSelections'],
      title: '上传文件 · 交由 Codex 读取与处理',
    })
    if (!paths) return []
    return cid === STANDALONE_CID
      ? standalone.importFiles(dir, paths)
      : files.import(cid, dir, paths)
  },
  uploadBytes: (cid, dir, name, bytes) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > 100 * 1024 * 1024)
      throw Error('上传文件为空或超过 100 MB')
    if (cid === STANDALONE_CID) {
      const targetDir = standalone.ensureDir(dir || '客户资料')
      const clean = safeName(name.trim() || '上传文件')
      const dest = standalone.unique(targetDir, clean)
      return standalone.create(targetDir, basename(dest), bytes)
    }
    const targetDir = files.ensureDir(cid, dir || '客户资料')
    const clean = safeName(name.trim() || '上传文件')
    const dest = files.unique(cid, targetDir, clean)
    return files.create(cid, targetDir, basename(dest), bytes)
  },
  download: (cid, rel) => {
    const source =
      cid === STANDALONE_CID
        ? standalone.resolve(rel)
        : files.resolve(cid, rel)
    if (!inspect(source).isFile()) throw Error('请选择普通文件进行另存为')
    const ext = suffix(rel)
    const savePath = dialog.showSaveDialogSync(win, {
      title: '另存为',
      defaultPath: basename(rel),
      ...(ext
        ? {
            filters: [
              { name: ext.toUpperCase(), extensions: [ext] },
              { name: '所有文件', extensions: ['*'] },
            ],
          }
        : {}),
    })
    if (!savePath) return false
    fs.copyFileSync(source, savePath)
    return true
  },
  copyFileToClient: (fromCid, fromRel, toCid, toDir) => {
    const source =
      fromCid === STANDALONE_CID
        ? standalone.resolve(fromRel)
        : files.resolve(fromCid, fromRel)
    if (!inspect(source).isFile()) throw Error('请选择普通文件')
    const targetDir = files.ensureDir(toCid, toDir || '客户资料')
    const dest = files.unique(toCid, targetDir, basename(fromRel))
    return files.create(toCid, targetDir, basename(dest), fs.readFileSync(source))
  },
  create: (cid, dir, name, folder) => {
    if (!folder && !['md', 'txt', 'markdown'].includes(suffix(name)))
      throw Error('新文件请使用 .md 或 .txt 扩展名')
    return files.create(cid, dir, name, folder ? undefined : '')
  },
  createProjectDirs: (cid, projectName) =>
    files.createProjectDirs(cid, projectName),
  scanDuplicates: (cid) => files.scanDuplicates(cid),
  cleanDuplicates: async (cid, rels) => {
    const targets = z.array(z.string().min(1).max(2048)).max(500).parse(rels)
    if (!targets.length) return 0
    if (
      !confirm(
        `清理所选 ${targets.length} 个重复文件？`,
        '所选重复副本将移入系统回收站，每组至少保留一份原件。',
        '移入回收站',
      )
    )
      return 0
    let removed = 0
    for (const rel of targets) {
      await files.remove(cid, rel, (target) => shell.trashItem(target))
      removed++
    }
    return removed
  },
  inspectSheet: (cid, rel, saveImagesDir) =>
    inspectClientSheet(files, cid, rel, saveImagesDir),
  output: (cid, name, bytes) => {
    if (
      !['md', 'docx', 'xlsx', 'txt', 'csv'].includes(suffix(safeName(name))) ||
      !(bytes instanceof Uint8Array) ||
      bytes.byteLength > 50000000
    )
      throw Error('不支持该生成文件')
    const dest = files.unique(cid, '客户资料', name)
    return files.create(cid, '客户资料', basename(dest), bytes)
  },
  saveFileToDir: (cid, dir, name, bytes) => {
    if (
      !['md', 'docx', 'xlsx', 'txt', 'csv'].includes(suffix(safeName(name))) ||
      !(bytes instanceof Uint8Array) ||
      bytes.byteLength > 50000000
    )
      throw Error('不支持该生成文件')
    const targetDir = files.ensureDir(cid, dir || '客户资料')
    const dest = files.unique(cid, targetDir, name)
    return files.create(cid, targetDir, basename(dest), bytes)
  },
  saveText: (cid, rel, text, stamp, duplicate) => {
    if (typeof text !== 'string' || text.length > 20000000)
      throw Error('文本内容过大')
    if (duplicate) {
      const copy = files.unique(cid, parent(rel), '副本 - ' + basename(rel))
      if (!['md', 'markdown', 'txt'].includes(suffix(copy)))
        throw Error('文件类型无效')
      files.create(cid, parent(rel), basename(copy), text)
      return { path: copy, stamp: files.read(cid, copy).stamp }
    }
    if (
      !confirm(
        '保存并覆盖原文件？',
        rel + '\n仅当文件未被外部修改时才会写入。',
        '保存',
      )
    )
      return null
    return { path: rel, stamp: files.saveText(cid, rel, text, stamp) }
  },
  move: (cid, rel, dir, name, copy) => files.move(cid, rel, dir, name, copy),
  trash: async (cid, rel) => {
    if (
      !confirm(
        '将所选项目移入回收站？',
        rel + '\n关联记录中的文件引用也会移除。',
        '移入回收站',
      )
    )
      return false
    await files.remove(cid, rel, (target) => shell.trashItem(target))
    return true
  },
  reveal: async (cid, rel, open) => {
    const target =
      cid === STANDALONE_CID
        ? standalone.resolve(rel)
        : files.resolve(cid, rel)
    if (!open && rel) {
      shell.showItemInFolder(target)
      return
    }
    if (
      inspect(target).isFile() &&
      ![
        'doc',
        'docx',
        'xls',
        'xlsx',
        'ppt',
        'pptx',
        'pdf',
        'md',
        'txt',
        'csv',
        'jpg',
        'jpeg',
        'gif',
        'bmp',
        'webp',
        'png',
        'avif',
        'rtf',
        'ods',
        'odt',
      ].includes(suffix(rel))
    )
      throw Error('该类型请在所在文件夹中自行打开')
    const err = await shell.openPath(target)
    if (err) throw Error(err)
  },
  watch,
  chats: (cid, channel) => {
    const list =
      cid === STANDALONE_CID ? standalone.chats() : store.chats(cid)
    if (!channel) return list
    return list.filter((c) => standalone.getChannel(c.id) === channel)
  },
  newChat: (cid, channel = 'codex') => {
    const chatId =
      cid === STANDALONE_CID ? standalone.newChat() : store.newChat(cid)
    standalone.setChannel(chatId, channel)
    return chatId
  },
  messages: (cid, key) =>
    cid === STANDALONE_CID ? standalone.messages(key) : store.messages(cid, key),
  deleteChat: (cid, key) => {
    if (ai.task?.chat === key) throw Error('请先停止当前任务')
    if (
      !confirm('删除这段对话？', '已保存到客户目录的文件会保留。', '删除对话')
    )
      return false
    ai.removeSession(cid, key)
    standalone.removeChannel(key)
    if (cid === STANDALONE_CID) standalone.deleteChat(key)
    else store.deleteChat(cid, key)
    return true
  },
  send: (cid, data) => {
    if (aiBusy()) throw Error('请等待当前任务结束')
    ai.send(cid, data, opts.codex, opts.access, {
      model: opts.aiModel,
      effort: opts.aiEffort,
    })
  },
  openCodexThread: async (cid, chatId, threadId) => {
    const key = id.parse(threadId)
    const list =
      cid === STANDALONE_CID
        ? standalone.messages(chatId)
        : store.messages(cid, chatId)
    if (
      !list.some(
        (message) =>
          message.role === 'assistant' &&
          message.refs.includes(codexThreadRef + key),
      )
    )
      throw Error('当前对话没有关联此 Codex 会话')
    await shell.openExternal('codex://threads/' + key)
  },
  stop: () => ai.stop(),
  window: (op) => {
    if (op === 'close') win.close()
    else if (op === 'minimize') win.minimize()
    else if (op === 'maximize')
      win.isMaximized() ? win.unmaximize() : win.maximize()
  },
  protect: (value) => {
    dirty = z.boolean().parse(value)
  },
}
function guard(e: IpcMainInvokeEvent) {
  if (
    e.sender !== win.webContents ||
    e.senderFrame !== win.webContents.mainFrame ||
    e.senderFrame?.url !== pathToFileURL(entry).href ||
    changing
  )
    throw Error('无效的窗口请求')
}
ipcMain.handle('workspace:action', async (e, method, args) => {
  guard(e)
  if (
    typeof method !== 'string' ||
    !Object.hasOwn(actions, method) ||
    !Array.isArray(args)
  )
    throw Error('无效操作')
  try {
    return await Reflect.apply(
      actions[method as keyof Actions],
      undefined,
      args,
    )
  } catch (ex) {
    if (ex instanceof ZodError)
      throw Error('请核对填写内容，日期、金额或必填字段无效')
    throw ex
  }
})
ipcMain.handle('workspace:drop', (e, cid, dir, paths) => {
  guard(e)
  const list = z.array(z.string().min(1)).max(200).parse(paths)
  if (cid === STANDALONE_CID) return standalone.importFiles(dir, list)
  return files.import(cid, dir, list)
})
function createWindow() {
  const mac = process.platform === 'darwin'
  win = new BrowserWindow({
    title: 'Workspace',
    width: 1512,
    height: 966,
    minWidth: 1060,
    minHeight: 680,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1C1B19' : '#FAF9F5',
    frame: mac,
    titleBarStyle: 'hidden',
    trafficLightPosition: mac ? { x: 16, y: 14 } : undefined,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('close', (e) => {
    if (
      (dirty || aiBusy()) &&
      !confirm(
        '要关闭工作台吗？',
        '未保存的编辑将丢失，运行中的 AI 任务会停止。',
        '关闭',
      )
    ) {
      e.preventDefault()
      return
    }
    ai.shutdown()
    dirty = false
    watch('')
  })
  win.once('ready-to-show', () => {
    win.show()
  })
  void win.loadFile(entry)
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  app
    .whenReady()
    .then(() => {
      Menu.setApplicationMenu(
        process.platform === 'darwin'
          ? Menu.buildFromTemplate([
              { role: 'appMenu' },
              { role: 'editMenu' },
              { role: 'windowMenu' },
            ])
          : null,
      )
      session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) =>
        cb(false),
      )
      session.defaultSession.setPermissionCheckHandler(() => false)
      const cfg = readJSON(locationFile)
      setup(cfg.root || defaultRoot, cfg.codex || '')
      createWindow()
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    })
    .catch((e) => {
      dialog.showErrorBox('无法启动 Workspace', String(e))
      app.quit()
    })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('will-quit', () => {
    watcher?.close()
    if (store?.db.isOpen) store.close()
  })
}

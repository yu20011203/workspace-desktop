import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash } from 'node:crypto'
import readline from 'node:readline'
import * as fs from 'node:fs'
import path from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { z } from 'zod'
import type { Store } from './store'
import { inspect, safeName, type Files } from './files'
import { StandaloneCodex } from './standalone'
import { desktopFileTools, saveDesktopFile, toolText } from './desktopFileTools'
import {
  type AiChannel,
  type CodexState,
  type AiEvent,
  type AiInput,
  type ModelOption,
  type ReasoningLevel,
  aiChannels,
  reasoningLevels,
  codexThreadRef,
  STANDALONE_CID,
  basename,
  id,
  suffix,
} from '../shared/domain'

const windows = process.platform === 'win32'
const visionExts = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])
const ignoredDirs = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
])
const contextFilename = '客户上下文.json'
const outputFolder = '客户资料'
const maxFileBytes = 100 * 1024 * 1024
const maxTurnBytes = 250 * 1024 * 1024
const maxOutputFiles = 30
const taskTimeoutMs = 15 * 60 * 1000

const workspaceSaveTool = desktopFileTools.find(
  (tool) => tool.name === 'workspace_save',
)!

export function locateCodex(manual = '') {
  const osBin = windows ? 'codex.exe' : 'codex'
  const dirs = [
    ...(process.env.PATH || '').split(path.delimiter),
    path.join(homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/Applications/Codex.app/Contents/Resources',
  ]
  const npm = path.join(process.env.APPDATA || homedir(), 'npm')
  if (windows) dirs.unshift(npm)
  const candidates = manual
    ? [manual]
    : dirs.filter((d) => path.isAbsolute(d)).map((d) => path.join(d, osBin))
  for (const file of candidates) {
    if (!path.isAbsolute(file)) continue
    if (windows) {
      const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
      const vendor = path.join(
        path.dirname(file),
        'node_modules',
        '@openai',
        'codex',
        'node_modules',
        '@openai',
        'codex-win32-' + arch,
        'vendor',
        arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc',
      )
      if (!manual || /\.(cmd|ps1)$/i.test(file))
        for (const sub of ['bin', 'codex']) {
          const p = path.join(vendor, sub, 'codex.exe')
          if (fs.existsSync(p)) return p
        }
      if (path.basename(file).toLowerCase() !== 'codex.exe') continue
    } else if (path.basename(file) !== 'codex') continue
    try {
      if (fs.statSync(file).isFile()) return file
    } catch {}
  }
  return ''
}

function isInsideDir(base: string, candidate?: string | null) {
  if (!candidate) return true
  const resolvedBase = path.resolve(base)
  const resolvedTarget = path.resolve(base, candidate)
  const rel = path.relative(resolvedBase, resolvedTarget)
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel))
}

type Pending = { ok: (v: any) => void; fail: (e: Error) => void }

export class RPC {
  private p: ChildProcessWithoutNullStreams
  private seq = 1
  private pending = new Map<number, Pending>()
  private closed = false
  notice: (method: string, params: any) => void = () => {}
  toolCall?: (params: any) => Promise<unknown>
  onExit: (msg: string) => void = () => {}

  constructor(
    bin: string,
    readonly cwd: string,
  ) {
    const args = [
      'app-server',
      '--listen',
      'stdio://',
      '-c',
      'features.in_app_browser=false',
    ]
    const env = { ...process.env }
    for (const k of Object.keys(env))
      if (
        (k.startsWith('CODEX_') &&
          !['CODEX_HOME', 'CODEX_API_KEY'].includes(k)) ||
        k.startsWith('ELECTRON_')
      )
        delete env[k]
    this.p = spawn(bin, args, {
      cwd,
      env,
      stdio: 'pipe',
      windowsHide: true,
      shell: false,
    })
    this.p.stderr.resume()
    this.p.stdin.on('error', () => this.fail('Codex 通信中断'))
    this.p.on('error', () => this.fail('启动 Codex 失败，请检查程序路径和版本'))
    this.p.on('exit', () => this.fail('Codex 已退出，请检查版本及本地配置'))
    readline.createInterface({ input: this.p.stdout }).on('line', (line) => {
      let m: any
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (m.method && m.id != null) {
        this.handleServerRequest(m.id, m.method, m.params)
        return
      }
      if (m.method) {
        this.notice(m.method, m.params)
        return
      }
      const h = this.pending.get(m.id)
      if (!h) return
      this.pending.delete(m.id)
      if (m.error)
        h.fail(
          new Error(
            String(m.error.message || 'App Server 请求失败').slice(0, 400),
          ),
        )
      else h.ok(m.result)
    })
  }

  private handleServerRequest(reqId: unknown, method: string, params: any) {
    if (method === 'item/tool/call' && this.toolCall) {
      void this.toolCall(params).then(
        (result) => this.write({ id: reqId, result }),
        (error) =>
          this.write({
            id: reqId,
            result: {
              success: false,
              contentItems: [
                {
                  type: 'inputText',
                  text: String(
                    error instanceof Error ? error.message : error,
                  ).slice(0, 400),
                },
              ],
            },
          }),
      )
      return
    }
    if (
      method === 'item/commandExecution/requestApproval' ||
      method === 'execCommandApproval'
    ) {
      const allowed =
        !params?.networkApprovalContext && isInsideDir(this.cwd, params?.cwd)
      this.write({
        id: reqId,
        result: { decision: allowed ? 'accept' : 'decline' },
      })
      return
    }
    if (
      method === 'item/fileChange/requestApproval' ||
      method === 'applyPatchApproval'
    ) {
      this.write({ id: reqId, result: { decision: 'accept' } })
      return
    }
    if (method === 'item/tool/requestUserInput') {
      this.write({ id: reqId, result: { answers: {} } })
      return
    }
    this.write({
      id: reqId,
      error: {
        code: -32601,
        message: 'Unsupported interactive request: ' + method,
      },
    })
  }

  private write(x: unknown) {
    if (!this.closed) this.p.stdin.write(JSON.stringify(x) + '\n')
  }

  private fail(reason: string) {
    if (this.closed) return
    this.closed = true
    for (const h of this.pending.values()) h.fail(Error(reason))
    this.pending.clear()
    this.onExit(reason)
  }

  close() {
    this.onExit = () => {}
    this.p.stdin.end()
    this.fail('对话已关闭')
    const p = this.p
    setTimeout(() => {
      if (p.exitCode === null) p.kill()
    }, 1800).unref()
  }

  request(method: string, params: unknown, ms = 30000): Promise<any> {
    if (this.closed) return Promise.reject(Error('Codex 已断开'))
    const reqId = this.seq++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId)
        reject(Error('Codex 连接超时：' + method))
      }, ms)
      this.pending.set(reqId, {
        ok: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        fail: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      this.write({ method, id: reqId, params })
    })
  }

  async initialize() {
    await this.request('initialize', {
      clientInfo: {
        name: 'workspace_desktop',
        title: 'Workspace',
        version: '1.1.0',
      },
      capabilities: { experimentalApi: true },
    })
    this.write({ method: 'initialized', params: {} })
    const status = await this.request('account/read', { refreshToken: false })
    if (!status.account && status.requiresOpenaiAuth !== false)
      throw Error('Codex 未登录，请先在本机登录 Codex')
    const { config } = await this.request('config/read', {})
    return { config, account: status.account?.type || '本机服务' }
  }
}

export function buildDeveloperInstructions(channel: AiChannel = 'codex') {
  const base = [
    '你正在当前对话的独立工作目录中运行。用户上传或引用的所有文件都直接放在当前工作目录下。',
    '你可以像原生 Codex 一样自由读取、分析、运行本地脚本/命令处理数据、修改文件或在当前目录中创建新文件；若需快速生成带公式的多表 Excel (.xlsx)、Word (.docx)、CSV、Markdown 或 TXT，也可直接调用 workspace_save 工具写入当前工作目录。',
    '当前工作目录中任何新建或修改的文件都会在回复完成后自动回传并保存到客户的「客户资料」目录中供预览和下载，请使用清晰易懂的文件名。',
    '默认使用清晰自然的中文 Markdown 回复（除非用户要求其他语言）。仅当用户明确要求把提取结果预填到工作台报价或回款表单时，才额外附带 ```workspace JSON 代码块。',
  ]
  if (channel === 'translate') {
    base.push(
      '当前位于「翻译」板块：请专注于准确、自然地翻译用户提供的文件、表格、图片或文字。若用户提供了文档或表格文件（如 Excel、Word、PDF、CSV、TXT），请优先在当前工作目录直接生成保留结构与排版的译文文件，方便用户直接预览与下载。',
    )
  } else if (channel === 'check') {
    base.push(
      '当前位于「核对」板块：请专注于严谨核对与比对用户提供的多份文件、表格、图片或单据，清晰列出所有差异、遗漏、数量/单价/规格/材质不一致之处；如需输出核对结果表或批注文件，请在当前工作目录直接生成文件回传。',
    )
  }
  return base.join('\n')
}

function releaseTempDir(cwd: string, retries = 6) {
  try {
    fs.rmSync(cwd, { recursive: true, force: true })
  } catch (e) {
    if (
      retries > 0 &&
      ['EBUSY', 'EPERM', 'EACCES'].includes(
        (e as NodeJS.ErrnoException).code || '',
      )
    )
      setTimeout(() => releaseTempDir(cwd, retries - 1), 500).unref()
  }
}

export async function probe(manual: string): Promise<CodexState> {
  const bin = locateCodex(manual)
  if (!bin)
    return {
      ok: false,
      path: '',
      label: manual ? '找不到指定的 Codex 程序' : '未检测到 Codex',
    }
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'workspace-status-'))
  const rpc = new RPC(bin, dir)
  try {
    const { account, config } = await rpc.initialize()
    let models: ModelOption[] = []
    let defaultModel = typeof config?.model === 'string' ? config.model : ''
    try {
      const listRes = await rpc.request(
        'model/list',
        { includeHidden: false },
        6000,
      )
      if (Array.isArray(listRes?.data)) {
        models = listRes.data
          .filter((m: any) => !m.hidden && (m.model || m.id))
          .map((m: any) => ({
            id: String(m.model || m.id),
            label: String(m.displayName || m.model || m.id),
            defaultEffort: m.defaultReasoningEffort
              ? String(m.defaultReasoningEffort)
              : undefined,
            efforts: Array.isArray(m.supportedReasoningEfforts)
              ? m.supportedReasoningEfforts
                  .map((e: any) => String(e?.reasoningEffort || e?.effort || e))
                  .filter(Boolean)
              : undefined,
          }))
        const def = listRes.data.find((m: any) => m.isDefault)
        if (def && !defaultModel) defaultModel = String(def.model || def.id)
      }
    } catch {
      // Fallback gracefully on older CLI builds
    }
    return {
      ok: true,
      path: bin,
      label:
        '已连接 · ' +
        (account === 'chatgpt' ? 'ChatGPT' : account) +
        (defaultModel ? ` (${defaultModel})` : ''),
      models,
      defaultModel,
    }
  } catch (e) {
    return { ok: false, path: bin, label: (e as Error).message }
  } finally {
    rpc.close()
    releaseTempDir(dir)
  }
}

export const inputSchema = z.object({
  chatId: id,
  channel: z.enum(aiChannels).optional(),
  text: z.string().trim().min(1, '请输入消息内容').max(60000),
  refs: z.array(z.string().max(2048)).max(30),
  externalRefs: z
    .array(
      z.object({
        clientId: id,
        path: z.string().max(2048),
      }),
    )
    .max(30)
    .optional(),
  scopes: z.array(z.enum(['profile', 'quotes', 'receipts'])).max(3),
  model: z.string().trim().max(120).optional(),
  effort: z.enum(reasoningLevels).optional(),
  extracts: z
    .array(
      z.object({
        path: z.string(),
        text: z.string().max(350000),
        images: z
          .array(
            z
              .string()
              .regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/)
              .max(4000000),
          )
          .max(24),
      }),
    )
    .max(30)
    .default([]),
})

const labels = {
  profile: '客户资料',
  quotes: '报价及历史版本',
  receipts: '回款及应收',
}

export function authorizedContext(
  store: Store,
  cid: string,
  input: Pick<AiInput, 'scopes' | 'refs'>,
  access: boolean,
) {
  const data = inputSchema.pick({ scopes: true, refs: true }).parse(input)
  const context: Record<string, unknown> = {}
  if (data.refs.length && !access) throw Error('文件授权已关闭')
  const account = store.account(cid)
  for (const s of data.scopes) {
    if (s === 'profile') {
      const { files: _, ...c } = account.client
      context[labels[s]] = c
    }
    if (s === 'quotes')
      context[labels[s]] = account.quotes.map((q) =>
        store.versions(cid, q.id).map(({ files, ...v }) => v),
      )
    if (s === 'receipts')
      context[labels[s]] = {
        receipts: account.receipts.map(({ files, ...r }) => r),
        deals: account.quotes
          .filter((q) => q.status === '已成交')
          .map(
            ({
              id: qid,
              number,
              project,
              currency,
              clientPoNumber,
              piNumber,
              deal,
              plans,
            }) => ({
              id: qid,
              number,
              project,
              currency: currency || 'CNY',
              clientPoNumber,
              piNumber,
              deal,
              plans,
            }),
          ),
      }
  }
  return {
    context,
    tags: [...data.scopes.map((x) => labels[x]), ...data.refs],
  }
}

export function prepare(
  store: Store,
  files: Files,
  cid: string,
  input: AiInput,
  access: boolean,
) {
  const data = inputSchema.parse(input)
  // Verify chat belongs to cid
  store.messages(cid, data.chatId)
  const { context, tags } = authorizedContext(store, cid, data, access)
  files.validateRefs(cid, data.refs)
  const attachments = data.refs.map((rel) => {
    const extract = data.extracts?.find((e) => e.path === rel)
    return {
      path: rel,
      name: basename(rel),
      ...(extract?.text ? { text: extract.text } : {}),
      images: extract?.images || [],
    }
  })
  return {
    context,
    attachments,
    tags,
    parsed: data,
  }
}

function hashFile(filePath: string) {
  const h = createHash('sha256')
  const buf = Buffer.allocUnsafe(256 * 1024)
  const fd = fs.openSync(filePath, 'r')
  try {
    let n = 0
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0)
      h.update(buf.subarray(0, n))
  } finally {
    fs.closeSync(fd)
  }
  return h.digest('hex')
}

function shouldIgnoreWorkspaceEntry(name: string) {
  return (
    !name ||
    name === contextFilename ||
    name.startsWith('~$') ||
    name.startsWith('.') ||
    /\.(tmp|pyc|swp)$/i.test(name)
  )
}

function snapshotWorkspace(rootDir: string) {
  const map = new Map<string, { hash: string; abs: string; mtimeMs: number }>()
  const walk = (dir: string, relPrefix: string, depth: number) => {
    if (depth > 3 || !fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (shouldIgnoreWorkspaceEntry(entry.name)) continue
      const abs = path.join(dir, entry.name)
      const rel = relPrefix ? relPrefix + '/' + entry.name : entry.name
      try {
        const stat = inspect(abs)
        if (stat.isDirectory()) {
          if (!ignoredDirs.has(entry.name)) walk(abs, rel, depth + 1)
        } else if (stat.isFile() && stat.size <= maxFileBytes) {
          map.set(rel, { hash: hashFile(abs), abs, mtimeMs: stat.mtimeMs })
        }
      } catch {
        // Ignore transient or special files
      }
    }
  }
  walk(rootDir, '', 0)
  return map
}

type SessionMeta = {
  threadId?: string
}

type Task = {
  cid: string
  chat: string
  dir: string
  beforeSnapshot: Map<string, { hash: string; abs: string; mtimeMs: number }>
  rpc?: RPC
  threadId?: string
  turnId?: string
  parts: Map<string, string>
  status?: string
  timer?: NodeJS.Timeout
  stopped?: boolean
}

export class Assistant {
  task?: Task
  readonly standalone: StandaloneCodex

  constructor(
    public store: Store,
    public files: Files,
    private emit: (event: AiEvent) => void,
    standalone?: StandaloneCodex,
  ) {
    this.standalone = standalone || new StandaloneCodex(store.root)
  }

  private safeCidDir(cid: string) {
    return cid === STANDALONE_CID ? STANDALONE_CID : id.parse(cid)
  }

  sessionDir(cid: string, chatId: string) {
    return path.join(
      this.store.root,
      'sessions',
      this.safeCidDir(cid),
      id.parse(chatId),
    )
  }

  private sessionMetaFile(cid: string, chatId: string) {
    return path.join(
      this.store.root,
      'sessions',
      this.safeCidDir(cid),
      id.parse(chatId) + '.json',
    )
  }

  private chatMessages(cid: string, chatId: string) {
    return cid === STANDALONE_CID
      ? this.standalone.messages(chatId)
      : this.store.messages(cid, chatId)
  }

  private appendMessage(
    cid: string,
    chatId: string,
    role: 'user' | 'assistant',
    text: string,
    refs: string[] = [],
  ) {
    if (cid === STANDALONE_CID) this.standalone.append(chatId, role, text, refs)
    else this.store.append(cid, chatId, role, text, refs)
  }

  private readSessionMeta(cid: string, chatId: string): SessionMeta {
    const file = this.sessionMetaFile(cid, chatId)
    try {
      if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {}
    const history = this.chatMessages(cid, chatId)
    for (let i = history.length - 1; i >= 0; i--) {
      const ref = history[i].refs.find((r) => r.startsWith(codexThreadRef))
      if (ref) return { threadId: ref.slice(codexThreadRef.length) }
    }
    return {}
  }

  private writeSessionMeta(cid: string, chatId: string, meta: SessionMeta) {
    const file = this.sessionMetaFile(cid, chatId)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(meta, null, 2))
  }

  removeSession(cid: string, chatId?: string) {
    const target = chatId
      ? this.sessionDir(cid, chatId)
      : path.join(this.store.root, 'sessions', this.safeCidDir(cid))
    releaseTempDir(target)
    if (chatId) releaseTempDir(this.sessionMetaFile(cid, chatId))
  }

  send(
    cid: string,
    input: AiInput,
    manual: string,
    access: boolean,
    defaults?: {
      model?: string
      effort?: ReasoningLevel
    },
  ) {
    if (this.task) throw Error('请等待当前任务结束')
    const bin = locateCodex(manual)
    if (!bin) throw Error('请先配置或安装本机 Codex CLI')

    const parsed = inputSchema.parse(input)
    const isStandalone = cid === STANDALONE_CID
    const externalRefs = parsed.externalRefs || []

    if ((parsed.refs.length || externalRefs.length) && !access)
      throw Error('文件授权已关闭')

    let context: Record<string, unknown> = {}
    let tags: string[] = []
    if (isStandalone) {
      this.standalone.messages(parsed.chatId)
      this.standalone.validateRefs(parsed.refs)
      tags = [...parsed.refs]
    } else {
      const prep = prepare(this.store, this.files, cid, parsed, access)
      context = prep.context
      tags = [...prep.tags]
    }

    const stagedSources: Array<{
      sourcePath: string
      name: string
      images: string[]
    }> = []

    for (const rel of parsed.refs) {
      const extract = parsed.extracts?.find((e) => e.path === rel)
      stagedSources.push({
        sourcePath: isStandalone
          ? this.standalone.resolve(rel)
          : this.files.resolve(cid, rel),
        name: basename(rel),
        images: extract?.images || [],
      })
    }

    for (const extRef of externalRefs) {
      this.files.validateRefs(extRef.clientId, [extRef.path])
      const extClient = this.store.require(extRef.clientId)
      const key = `${extRef.clientId}:${extRef.path}`
      const extract = parsed.extracts?.find(
        (e) => e.path === key || e.path === extRef.path,
      )
      stagedSources.push({
        sourcePath: this.files.resolve(extRef.clientId, extRef.path),
        name: basename(extRef.path),
        images: extract?.images || [],
      })
      tags.push(`[${extClient.name}] ${basename(extRef.path)}`)
    }

    const dir = this.sessionDir(cid, parsed.chatId)
    fs.mkdirSync(dir, { recursive: true })

    let totalBytes = 0
    const usedNames = new Set<string>()
    const stagedFiles: string[] = []
    const localImages: Array<{ type: 'localImage'; path: string }> = []
    const extraImages: Array<{ type: 'image'; url: string }> = []

    for (const item of stagedSources) {
      const stat = inspect(item.sourcePath)
      if (!stat.isFile() || stat.size > maxFileBytes)
        throw Error('文件过大（单文件上限 100 MB）：' + item.name)
      totalBytes += stat.size
      if (totalBytes > maxTurnBytes)
        throw Error('本轮上传文件合计超过 250 MB，请分批处理')

      const base = safeName(item.name)
      const extObj = path.parse(base)
      let targetName = base
      for (let idx = 2; usedNames.has(targetName.toLowerCase()); idx++) {
        targetName = `${extObj.name}_${idx}${extObj.ext}`
      }
      usedNames.add(targetName.toLowerCase())
      const destPath = path.join(dir, targetName)
      fs.copyFileSync(item.sourcePath, destPath)
      stagedFiles.push(targetName)

      const ext = suffix(targetName)
      if (visionExts.has(ext) && stat.size <= 20 * 1024 * 1024) {
        localImages.push({ type: 'localImage', path: destPath })
      } else if (item.images.length > 0) {
        for (const url of item.images.slice(0, 16)) {
          extraImages.push({ type: 'image', url })
        }
      }
    }

    if (Object.keys(context).length > 0) {
      fs.writeFileSync(
        path.join(dir, contextFilename),
        JSON.stringify(context, null, 2),
      )
    }

    const beforeSnapshot = snapshotWorkspace(dir)
    const model = (parsed.model ?? defaults?.model ?? '').trim() || undefined
    const effort = parsed.effort ?? defaults?.effort ?? undefined

    const promptParts: string[] = [parsed.text]
    if (stagedFiles.length > 0) {
      promptParts.push(
        `\n[已上传并放入当前工作目录的文件：${stagedFiles.join('、')}]`,
      )
    }
    if (Object.keys(context).length > 0) {
      promptParts.push(
        `[已附上客户业务记录：见当前工作目录 ${contextFilename}（金额字段单位为整数分）]`,
      )
    }

    const userInputs: any[] = [
      {
        type: 'text',
        text: promptParts.join('\n'),
        text_elements: [],
      },
      ...localImages,
      ...extraImages,
    ]

    const task: Task = {
      cid,
      chat: parsed.chatId,
      dir,
      beforeSnapshot,
      parts: new Map(),
    }
    this.appendMessage(cid, task.chat, 'user', parsed.text, tags)
    this.task = task
    task.timer = setTimeout(
      () => void this.stop('任务超时，已停止生成'),
      taskTimeoutMs,
    )
    void this.run(task, bin, userInputs, {
      model,
      effort,
      channel: parsed.channel || 'codex',
    })
  }

  private async run(
    task: Task,
    bin: string,
    userInputs: any[],
    opts: { model?: string; effort?: ReasoningLevel; channel: AiChannel },
  ) {
    try {
      const rpc = new RPC(bin, task.dir)
      if (this.task !== task) {
        rpc.close()
        return
      }
      task.rpc = rpc
      await rpc.initialize()
      if (this.task !== task) return

      rpc.toolCall = async (params) => {
        if (this.task !== task || params?.threadId !== task.threadId)
          return toolText('该工具请求不属于当前会话。', false)
        if (params.tool === 'workspace_save') {
          let args = params.arguments
          if (args && typeof args === 'object' && typeof args.name === 'string') {
            try {
              const clean = safeName(args.name)
              const parsed = path.parse(clean)
              let candidate = clean
              for (
                let i = 2;
                fs.existsSync(path.join(task.dir, candidate));
                i++
              ) {
                candidate = `${parsed.name} (${i})${parsed.ext}`
              }
              args = { ...args, name: candidate }
            } catch {}
          }
          return saveDesktopFile(task.dir, args, () => this.task === task)
        }
        return toolText('不支持此工具。', false)
      }

      const priorMeta = this.readSessionMeta(task.cid, task.chat)
      let threadId: string | undefined
      let isFirstTurn = true

      if (priorMeta.threadId) {
        try {
          const resumed = await rpc.request('thread/resume', {
            threadId: priorMeta.threadId,
            cwd: task.dir,
            sandbox: 'workspace-write',
            approvalPolicy: 'never',
            excludeTurns: true,
            ...(opts.model ? { model: opts.model } : {}),
          })
          if (resumed?.thread?.id) {
            threadId = id.parse(resumed.thread.id)
            isFirstTurn = false
          }
        } catch {
          threadId = undefined
        }
      }

      if (!threadId) {
        const started = await rpc.request('thread/start', {
          cwd: task.dir,
          ephemeral: false,
          sandbox: 'workspace-write',
          approvalPolicy: 'never',
          dynamicTools: [workspaceSaveTool],
          developerInstructions: buildDeveloperInstructions(opts.channel),
          ...(opts.model ? { model: opts.model } : {}),
        })
        threadId = id.parse(started.thread.id)
        this.writeSessionMeta(task.cid, task.chat, { threadId })
      }

      if (this.task !== task) return
      task.threadId = threadId
      const activeThreadId = threadId

      rpc.onExit = (reason) => this.finish(task, reason, false)
      rpc.notice = (method, params) => {
        if (this.task !== task || params?.threadId !== activeThreadId) return
        if (method === 'item/started') {
          const t = params.item?.type
          if (t === 'commandExecution') task.status = 'Codex 正在执行命令处理文件…'
          else if (t === 'fileChange' || t === 'dynamicToolCall')
            task.status = 'Codex 正在生成或更新文件…'
          else if (t === 'imageView') task.status = 'Codex 正在查看图片…'
          else return
        } else if (method === 'item/agentMessage/delta') {
          task.status = 'Codex 正在回复…'
          task.parts.set(
            params.itemId,
            (task.parts.get(params.itemId) || '') + params.delta,
          )
        } else if (
          method === 'item/completed' &&
          params.item?.type === 'agentMessage'
        ) {
          task.parts.set(params.item.id, params.item.text)
        } else if (method === 'turn/completed') {
          const ok = params.turn?.status === 'completed'
          this.finish(
            task,
            ok ? '' : params.turn?.error?.message || '已停止生成',
            ok,
          )
          return
        } else {
          return
        }
        this.emit({
          clientId: task.cid,
          chatId: task.chat,
          text: [...task.parts.values()].join('\n\n'),
          status: task.status,
          done: false,
        })
      }

      const turn = await rpc.request('turn/start', {
        threadId: activeThreadId,
        cwd: task.dir,
        approvalPolicy: 'never',
        sandboxPolicy: {
          type: 'workspaceWrite',
          writableRoots: [task.dir],
          networkAccess: false,
          excludeTmpdirEnvVar: false,
          excludeSlashTmp: false,
        },
        input: userInputs,
        ...(opts.model ? { model: opts.model } : {}),
        ...(opts.effort ? { effort: opts.effort } : {}),
      })
      if (this.task !== task) return
      task.turnId = turn.turn?.id

      if (isFirstTurn) {
        const titleLine =
          this.chatMessages(task.cid, task.chat)[0]
            ?.text.trim()
            .split('\n')[0]
            .slice(0, 48) || '对话'
        void rpc
          .request('thread/name/set', {
            threadId: activeThreadId,
            name: 'Workspace · ' + titleLine,
          })
          .catch(() => {})
      }
    } catch (e) {
      this.finish(
        task,
        e instanceof Error ? e.message : String(e),
        false,
      )
    }
  }

  private collectOutputs(task: Task) {
    const afterSnapshot = snapshotWorkspace(task.dir)
    const changed: Array<{ name: string; abs: string; mtimeMs: number }> = []
    for (const [rel, info] of afterSnapshot.entries()) {
      const prev = task.beforeSnapshot.get(rel)
      if (!prev || prev.hash !== info.hash) {
        changed.push({
          name: path.basename(info.abs),
          abs: info.abs,
          mtimeMs: info.mtimeMs,
        })
      }
    }
    changed.sort((a, b) => a.mtimeMs - b.mtimeMs)

    const saved: string[] = []
    let total = 0
    for (const item of changed) {
      if (saved.length >= maxOutputFiles) break
      try {
        const cleanName = safeName(item.name)
        const stat = inspect(item.abs)
        if (!stat.isFile() || stat.size > maxFileBytes) continue
        if (total + stat.size > maxTurnBytes) break
        const bytes = fs.readFileSync(item.abs)
        if (task.cid === STANDALONE_CID) {
          const uniqueRel = this.standalone.unique(outputFolder, cleanName)
          const created = this.standalone.create(
            outputFolder,
            basename(uniqueRel),
            bytes,
          )
          saved.push(created)
        } else {
          const uniqueRel = this.files.unique(task.cid, outputFolder, cleanName)
          const created = this.files.create(
            task.cid,
            outputFolder,
            basename(uniqueRel),
            bytes,
          )
          saved.push(created)
        }
        total += stat.size
      } catch {
        // Skip files with invalid names or read races
      }
    }
    return saved
  }

  async stop(notice = '已停止生成') {
    const t = this.task
    if (!t) return
    t.stopped = true
    if (t.rpc && t.turnId && t.threadId) {
      try {
        await t.rpc.request(
          'turn/interrupt',
          { threadId: t.threadId, turnId: t.turnId },
          2000,
        )
      } catch {}
    }
    this.finish(t, notice, false)
  }

  shutdown() {
    if (this.task) this.finish(this.task, '已停止生成', false)
  }

  private finish(task: Task, msg: string, completed: boolean) {
    if (this.task !== task) return
    this.task = undefined
    clearTimeout(task.timer)
    task.rpc?.close()

    const refs: string[] = task.threadId
      ? [codexThreadRef + task.threadId]
      : []
    if (completed || task.stopped) {
      try {
        const generated = this.collectOutputs(task)
        refs.push(...generated)
      } catch {}
    }

    const text =
      [...task.parts.values(), task.stopped ? msg || '已停止生成' : msg]
        .filter(Boolean)
        .join('\n\n') || 'Codex 未返回可显示的内容。'
    this.appendMessage(task.cid, task.chat, 'assistant', text, refs)
    this.emit({ clientId: task.cid, chatId: task.chat, text, done: true })
  }
}

import * as fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  basename,
  id,
  joinRel,
  short,
  type Chat,
  type FileData,
  type Message,
} from '../shared/domain'
import { inspect, safeName } from './files'

type StoredData = {
  chats: Chat[]
  messages: Record<string, Message[]>
}

const fingerprint = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')

export class StandaloneCodex {
  private readonly baseDir: string
  private readonly filesDir: string
  private readonly dataFile: string
  private readonly channelFile: string

  constructor(root: string) {
    this.baseDir = path.join(root, 'codex')
    this.filesDir = path.join(this.baseDir, 'files')
    this.dataFile = path.join(this.baseDir, 'chats.json')
    this.channelFile = path.join(this.baseDir, 'channels.json')
  }

  private loadChannels(): Record<string, string> {
    try {
      if (fs.existsSync(this.channelFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.channelFile, 'utf8'))
        if (parsed && typeof parsed === 'object') return parsed
      }
    } catch {}
    return {}
  }

  private saveChannels(map: Record<string, string>) {
    fs.mkdirSync(this.baseDir, { recursive: true })
    const tmp = this.channelFile + '.' + Date.now() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2), { flag: 'wx' })
    fs.renameSync(tmp, this.channelFile)
  }

  setChannel(chatId: string, channel = 'codex') {
    const map = this.loadChannels()
    map[chatId] = channel
    this.saveChannels(map)
  }

  getChannel(chatId: string) {
    return this.loadChannels()[chatId] || 'codex'
  }

  removeChannel(chatId: string) {
    const map = this.loadChannels()
    if (chatId in map) {
      delete map[chatId]
      this.saveChannels(map)
    }
  }

  private ensureDirs() {
    fs.mkdirSync(path.join(this.filesDir, '客户资料'), { recursive: true })
  }

  private load(): StoredData {
    try {
      if (fs.existsSync(this.dataFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'))
        if (Array.isArray(parsed.chats) && parsed.messages) return parsed
      }
    } catch {}
    return { chats: [], messages: {} }
  }

  private save(data: StoredData) {
    fs.mkdirSync(this.baseDir, { recursive: true })
    const tmp = this.dataFile + '.' + Date.now() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { flag: 'wx' })
    fs.renameSync(tmp, this.dataFile)
  }

  chats(): Chat[] {
    return this.load().chats.sort((a, b) => b.updated - a.updated)
  }

  newChat(): string {
    const data = this.load()
    const key = randomUUID()
    data.chats.unshift({ id: key, title: '新对话', updated: Date.now() })
    data.messages[key] = []
    this.save(data)
    return key
  }

  deleteChat(chatId: string) {
    const key = id.parse(chatId)
    const data = this.load()
    data.chats = data.chats.filter((c) => c.id !== key)
    delete data.messages[key]
    this.save(data)
  }

  messages(chatId: string): Message[] {
    const key = id.parse(chatId)
    const data = this.load()
    if (!data.chats.some((c) => c.id === key)) throw Error('没有此对话')
    return data.messages[key] || []
  }

  append(
    chatId: string,
    role: Message['role'],
    text: string,
    refs: string[] = [],
  ) {
    const key = id.parse(chatId)
    const data = this.load()
    const chat = data.chats.find((c) => c.id === key)
    if (!chat) throw Error('没有此对话')
    const list = (data.messages[key] ||= [])
    const now = Date.now()
    if (!list.length) {
      chat.title = short.parse(text.trim().slice(0, 28)) || '附件分析'
    }
    chat.updated = now
    list.push({ id: randomUUID(), role, text, refs, created: now })
    this.save(data)
  }

  resolve(rel: string, create = false) {
    this.ensureDirs()
    let absolute = this.filesDir
    if (rel === '') return absolute
    if (typeof rel !== 'string' || rel.length > 2048) throw Error('路径无效')
    const parts = rel.split('/')
    for (const [i, part] of parts.entries()) {
      absolute = path.join(absolute, safeName(part))
      if (create && i === parts.length - 1) {
        if (fs.existsSync(absolute)) throw Error('目标已存在，请使用新名称')
      } else inspect(absolute)
    }
    return absolute
  }

  ensureDir(relDir: string) {
    this.ensureDirs()
    let absolute = this.filesDir
    if (!relDir) return ''
    const cleanParts: string[] = []
    for (const raw of relDir.split('/').filter(Boolean)) {
      const part = safeName(raw)
      cleanParts.push(part)
      absolute = path.join(absolute, part)
      if (!fs.existsSync(absolute)) fs.mkdirSync(absolute)
    }
    return cleanParts.join('/')
  }

  unique(dir: string, name: string) {
    const targetDir = this.ensureDir(dir)
    const dest = this.resolve(targetDir)
    const parsed = path.parse(safeName(name))
    let next = safeName(name)
    for (let i = 2; fs.existsSync(path.join(dest, next)); i++)
      next = parsed.name + ' (' + i + ')' + parsed.ext
    return joinRel(targetDir, safeName(next))
  }

  create(dir: string, name: string, data: Uint8Array | string) {
    const targetDir = this.ensureDir(dir)
    const rel = joinRel(targetDir, safeName(name))
    const file = this.resolve(rel, true)
    fs.writeFileSync(file, data, { flag: 'wx' })
    return rel
  }

  read(rel: string, max = 100 * 1024 * 1024): FileData {
    const target = this.resolve(rel)
    const stat = inspect(target)
    if (!stat.isFile() || stat.size > max)
      throw Error('此文件过大或不是普通文件，请使用系统软件打开')
    const data = fs.readFileSync(target)
    return { data, stamp: fingerprint(data) }
  }

  importFiles(dir: string, sources: string[]) {
    const out: string[] = []
    for (const original of sources) {
      if (!path.isAbsolute(original) || !inspect(original).isFile())
        throw Error('请拖入普通文件')
      const rel = this.unique(dir || '客户资料', path.basename(original))
      fs.copyFileSync(
        original,
        this.resolve(rel, true),
        fs.constants.COPYFILE_EXCL,
      )
      out.push(rel)
    }
    return out
  }

  validateRefs(paths: string[]) {
    for (const rel of paths)
      if (!inspect(this.resolve(rel)).isFile())
        throw Error('附件无效：' + basename(rel))
  }
}

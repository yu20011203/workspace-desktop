import * as fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  categories,
  projectSubfolders,
  id,
  suffix,
  joinRel,
  parent,
  isSub,
  basename,
  type DuplicateGroup,
  type FileItem,
  type FileData,
} from '../shared/domain'
import type { Store } from './store'

export function safeName(name: string) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name !== name.trim() ||
    name.length > 215 ||
    /[\\/:*?"<>|\x00-\x1f]/.test(name) ||
    name.endsWith('.') ||
    /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])($|\.)/i.test(name)
  )
    throw Error('文件名无效，请去掉特殊符号、首尾空格或末尾句点')
  return name
}
export function inspect(absolute: string) {
  const s = fs.lstatSync(absolute)
  if (
    s.isSymbolicLink() ||
    (!s.isFile() && !s.isDirectory()) ||
    (s.isFile() && s.nlink > 1)
  )
    throw Error('拒绝访问链接或特殊文件')
  return s
}
export function assertTree(root: string) {
  const s = inspect(root)
  if (s.isDirectory())
    for (const name of fs.readdirSync(root))
      assertTree(path.join(root, safeName(name)))
}
const fingerprint = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')
export class Files {
  constructor(public store: Store) {}
  root(cid: string) {
    this.store.require(cid)
    const base = path.join(this.store.root, 'clients')
    inspect(base)
    const root = path.join(base, id.parse(cid))
    if (!fs.existsSync(root)) fs.mkdirSync(root)
    inspect(root)
    for (const folder of categories) {
      const abs = path.join(root, folder)
      if (!fs.existsSync(abs)) fs.mkdirSync(abs)
      if (!inspect(abs).isDirectory()) throw Error('系统目录名称被同名文件占用')
    }
    return root
  }
  resolve(cid: string, rel: string, create = false) {
    let absolute = this.root(cid)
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
  ensureDir(cid: string, relDir: string) {
    let absolute = this.root(cid)
    if (!relDir) return ''
    if (typeof relDir !== 'string' || relDir.length > 1024)
      throw Error('目录路径无效')
    const cleanParts: string[] = []
    for (const raw of relDir.split('/').filter(Boolean)) {
      const part = safeName(raw)
      cleanParts.push(part)
      absolute = path.join(absolute, part)
      if (!fs.existsSync(absolute)) fs.mkdirSync(absolute)
      if (!inspect(absolute).isDirectory())
        throw Error('目录名已被同名文件占用：' + part)
    }
    return cleanParts.join('/')
  }
  createProjectDirs(cid: string, projectName: string) {
    const clean = safeName(projectName.trim())
    const baseRel = this.ensureDir(cid, joinRel('项目归档', clean))
    for (const sub of projectSubfolders) {
      this.ensureDir(cid, joinRel(baseRel, sub))
    }
    return baseRel
  }
  scanDuplicates(cid: string): DuplicateGroup[] {
    this.root(cid)
    const referenced = this.store.referencedFiles(cid)
    const bySize = new Map<
      number,
      Array<{ path: string; modified: number }>
    >()
    const walk = (dir: string) => {
      for (const item of this.list(cid, dir)) {
        if (item.dir) walk(item.path)
        else if (item.size > 0 && item.size <= 100 * 1024 * 1024) {
          const arr = bySize.get(item.size) || []
          arr.push({ path: item.path, modified: item.modified })
          bySize.set(item.size, arr)
        }
      }
    }
    walk('')

    const byHash = new Map<string, DuplicateGroup>()
    for (const [size, candidates] of bySize.entries()) {
      if (candidates.length < 2) continue
      for (const c of candidates) {
        try {
          const { stamp } = this.read(cid, c.path)
          const key = `${size}:${stamp}`
          const group = byHash.get(key) || {
            hash: stamp.slice(0, 16),
            size,
            files: [],
          }
          group.files.push({
            path: c.path,
            modified: c.modified,
            referenced: referenced.has(c.path),
          })
          byHash.set(key, group)
        } catch {
          // Skip unreadable files
        }
      }
    }

    return Array.from(byHash.values())
      .filter((g) => g.files.length > 1)
      .map((g) => ({
        ...g,
        files: g.files.sort(
          (a, b) =>
            Number(b.referenced) - Number(a.referenced) ||
            a.modified - b.modified,
        ),
      }))
      .sort(
        (a, b) =>
          b.size * (b.files.length - 1) - a.size * (a.files.length - 1),
      )
  }
  list(cid: string, dir = ''): FileItem[] {
    const root = this.resolve(cid, dir)
    return fs
      .readdirSync(root)
      .flatMap((name) => {
        try {
          safeName(name)
          const s = inspect(path.join(root, name))
          return [
            {
              name,
              path: joinRel(dir, name),
              size: s.size,
              modified: s.mtimeMs,
              dir: s.isDirectory(),
            },
          ]
        } catch {
          return []
        }
      })
      .sort(
        (a, b) =>
          Number(b.dir) - Number(a.dir) ||
          a.name.localeCompare(b.name, 'zh-CN', { numeric: true }),
      )
  }
  folders(cid: string) {
    const out = ['']
    const visit = (dir: string) => {
      for (const f of this.list(cid, dir))
        if (f.dir) {
          out.push(f.path)
          visit(f.path)
        }
    }
    visit('')
    return out
  }
  read(cid: string, rel: string, max = 100 * 1024 * 1024): FileData {
    const target = this.resolve(cid, rel)
    const stat = inspect(target)
    if (!stat.isFile() || stat.size > max)
      throw Error('此文件过大或不是普通文件，请使用系统软件打开')
    const data = fs.readFileSync(target)
    return { data, stamp: fingerprint(data) }
  }
  unique(cid: string, dir: string, name: string) {
    const dest = this.resolve(cid, dir),
      parsed = path.parse(safeName(name))
    let next = name
    for (let i = 2; fs.existsSync(path.join(dest, next)); i++)
      next = parsed.name + ' (' + i + ')' + parsed.ext
    return joinRel(dir, safeName(next))
  }
  create(cid: string, dir: string, name: string, data?: Uint8Array | string) {
    const rel = joinRel(dir, safeName(name)),
      file = this.resolve(cid, rel, true)
    if (data === undefined) fs.mkdirSync(file)
    else fs.writeFileSync(file, data, { flag: 'wx' })
    return rel
  }
  import(cid: string, dir: string, sources: string[]) {
    const out: string[] = []
    for (const original of sources) {
      if (!path.isAbsolute(original) || !inspect(original).isFile())
        throw Error('请拖入普通文件')
      const real = fs.realpathSync.native(original)
      const dataRoot = fs.realpathSync.native(this.store.root)
      const inside = path.relative(dataRoot, real)
      if (!inside.startsWith('..' + path.sep) && !path.isAbsolute(inside)) {
        const local = path.relative(
          fs.realpathSync.native(this.root(cid)),
          real,
        )
        if (local.startsWith('..' + path.sep) || path.isAbsolute(local))
          throw Error('不能从其他客户或数据目录直接导入文件')
      }
      const rel = this.unique(cid, dir, path.basename(original))
      fs.copyFileSync(
        original,
        this.resolve(cid, rel, true),
        fs.constants.COPYFILE_EXCL,
      )
      out.push(rel)
    }
    return out
  }
  move(cid: string, rel: string, dir: string, name: string, copy: boolean) {
    if (
      !rel ||
      (!copy && categories.some((c) => c.toLowerCase() === rel.toLowerCase()))
    )
      throw Error('请保留客户的系统目录')
    const src = this.resolve(cid, rel)
    if (isSub(dir.toLowerCase(), rel.toLowerCase()))
      throw Error('不能放入自身目录')
    const next = copy
      ? this.unique(cid, dir, name)
      : joinRel(dir, safeName(name))
    const dest = this.resolve(cid, next, true)
    assertTree(src)
    if (copy)
      fs.cpSync(src, dest, {
        recursive: true,
        force: false,
        errorOnExist: true,
      })
    else {
      fs.renameSync(src, dest)
      try {
        this.store.relink(cid, rel, next)
      } catch (e) {
        fs.renameSync(dest, src)
        throw e
      }
    }
    return next
  }
  async remove(
    cid: string,
    rel: string,
    trash: (file: string) => Promise<void>,
  ) {
    if (!rel || categories.some((c) => c.toLowerCase() === rel.toLowerCase()))
      throw Error('不能删除客户系统目录')
    const target = this.resolve(cid, rel)
    assertTree(target)
    await trash(target)
    this.store.relink(cid, rel)
  }
  saveText(cid: string, rel: string, text: string, stamp: string) {
    if (
      !['txt', 'md', 'markdown'].includes(suffix(rel)) ||
      text.length > 20_000_000
    )
      throw Error('仅支持编辑 20 MB 以内的 Markdown 和 TXT')
    if (this.read(cid, rel).stamp !== stamp)
      throw Error('文件已被其他程序修改。为保护原件，请另存为新文件')
    const original = this.resolve(cid, rel)
    const tmp = this.resolve(
      cid,
      joinRel(parent(rel), '.' + randomUUID() + '.tmp'),
      true,
    )
    fs.writeFileSync(tmp, text, { flag: 'wx' })
    try {
      fs.renameSync(tmp, original)
    } catch (e) {
      fs.unlinkSync(tmp)
      throw e
    }
    return fingerprint(Buffer.from(text))
  }
  validateRefs(cid: string, paths: string[]) {
    for (const rel of paths)
      if (!inspect(this.resolve(cid, rel)).isFile())
        throw Error('附件无效：' + basename(rel))
  }
}

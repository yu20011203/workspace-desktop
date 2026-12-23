import { DatabaseSync } from 'node:sqlite'
import * as fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Store } from './store'
import { inspect, safeName } from './files'

const parts = ['database', 'clients', 'settings']
const dbfile = (base: string) => path.join(base, 'database', 'workspace.db')
function hash(file: string) {
  const h = createHash('sha256'),
    buf = Buffer.allocUnsafe(1024 * 1024),
    fd = fs.openSync(file, 'r')
  try {
    let n
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0)
      h.update(buf.subarray(0, n))
  } finally {
    fs.closeSync(fd)
  }
  return h.digest('hex')
}
function manifest(root: string) {
  const entries: Array<[string, string]> = []
  function visit(rel: string) {
    const name = path.join(root, rel)
    if (inspect(name).isDirectory()) {
      entries.push([rel, 'dir'])
      for (const sub of fs.readdirSync(name).sort())
        visit(rel + '/' + safeName(sub))
    } else entries.push([rel, hash(name)])
  }
  for (const part of parts) visit(part)
  return JSON.stringify({ format: 'Workspace/1', entries })
}
function checkDb(root: string) {
  const db = new DatabaseSync(dbfile(root), {
    readOnly: true,
    allowExtension: false,
  })
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    if (
      db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get() ||
      db.prepare('PRAGMA user_version').get()?.user_version !== 1
    )
      throw Error('数据库完整性检查未通过')
    for (const table of [
      'clients',
      'quotes',
      'revisions',
      'receipts',
      'chats',
      'messages',
    ])
      if (
        !db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
          )
          .get(table)
      )
        throw Error('备份缺少数据表')
  } finally {
    db.close()
  }
}
function copy(src: string, to: string) {
  if (inspect(src).isDirectory()) {
    fs.mkdirSync(to)
    for (const n of fs.readdirSync(src))
      copy(path.join(src, safeName(n)), path.join(to, n))
  } else fs.copyFileSync(src, to, fs.constants.COPYFILE_EXCL)
}
export function snapshot(store: Store, target?: string) {
  const folder =
    target ||
    path.join(
      store.root,
      'backups',
      'Workspace-' +
        new Date().toISOString().replace(/[:.]/g, '-') +
        '-' +
        randomUUID().slice(0, 5),
    )
  fs.mkdirSync(folder, { recursive: true })
  if (fs.readdirSync(folder).length) throw Error('目标目录必须为空')
  fs.mkdirSync(path.join(folder, 'database'))
  store.run('VACUUM INTO ?', dbfile(folder))
  for (const part of parts.slice(1))
    copy(path.join(store.root, part), path.join(folder, part))
  checkDb(folder)
  fs.writeFileSync(
    path.join(folder, 'workspace-backup.json'),
    manifest(folder),
    { flag: 'wx' },
  )
  return folder
}
export function verifyBackup(root: string) {
  inspect(root)
  const file = path.join(root, 'workspace-backup.json')
  if (!fs.existsSync(file) || !inspect(file).isFile())
    throw Error('请选择包含 workspace-backup.json 的完整备份文件夹')
  const expected = fs.readFileSync(file, 'utf8')
  if (manifest(root) !== expected)
    throw Error('备份文件有缺失或更改，已停止恢复')
  checkDb(root)
  return expected
}
// Store a recovery marker before replacing any directory. On the next launch,
// an interrupted restore always rolls back to the complete original set.
export function recover(root: string) {
  const marker = path.join(root, '.restore-pending')
  if (!fs.existsSync(marker)) return
  const key = safeName(fs.readFileSync(marker, 'utf8'))
  if (!/^\.restore-[a-f0-9-]{36}$/.test(key)) throw Error('恢复标记无效')
  const stage = path.join(root, key)
  for (const part of parts) {
    const prev = path.join(stage, 'old-' + part),
      cur = path.join(root, part)
    if (fs.existsSync(prev)) {
      if (fs.existsSync(cur))
        fs.renameSync(cur, path.join(stage, 'incomplete-' + part))
      fs.renameSync(prev, cur)
    }
  }
  fs.unlinkSync(marker)
}
export function restore(store: Store, source: string) {
  const expected = verifyBackup(source)
  const root = store.root,
    key = '.restore-' + randomUUID(),
    stage = path.join(root, key)
  fs.mkdirSync(stage)
  for (const part of parts)
    copy(path.join(source, part), path.join(stage, part))
  if (manifest(stage) !== expected) throw Error('复制校验失败，已停止恢复')
  const safety = snapshot(store)
  const marker = path.join(root, '.restore-pending')
  fs.writeFileSync(marker, key, { flag: 'wx' })
  store.close()
  try {
    for (const part of parts) {
      fs.renameSync(path.join(root, part), path.join(stage, 'old-' + part))
      fs.renameSync(path.join(stage, part), path.join(root, part))
    }
    checkDb(root)
    fs.unlinkSync(marker)
  } catch (e) {
    recover(root)
    throw e
  }
  // The previous data also exists in the verified safety snapshot.
  try {
    fs.rmSync(stage, { recursive: true, force: true })
  } catch {}
  return safety
}
export function migrate(store: Store, target: string) {
  const from = fs.realpathSync.native(store.root)
  const to = fs.realpathSync.native(target)
  for (const [a, b] of [
    [from, to],
    [to, from],
  ]) {
    const rel = path.relative(a, b)
    if (
      !path.isAbsolute(rel) &&
      rel !== '..' &&
      !rel.startsWith('..' + path.sep)
    )
      throw Error('请选择与当前数据目录互不包含的文件夹')
  }
  if (fs.existsSync(dbfile(to))) {
    checkDb(to)
    return to
  }
  snapshot(store, to)
  fs.unlinkSync(path.join(to, 'workspace-backup.json'))
  return to
}

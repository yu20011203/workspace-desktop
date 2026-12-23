import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as XLSX from '@e965/xlsx'
import { saveDesktopFile } from '../src/main/desktopFileTools'
import { Store } from '../src/main/store'
import { Files } from '../src/main/files'
import { Assistant } from '../src/main/codex'
import { StandaloneCodex } from '../src/main/standalone'
import { emptyClient } from '../src/shared/domain'

test('Codex 回传只在任务输出目录创建文件，且公式仅引用本工作簿', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Workspace-Codex-tests-'))
  t.after(() => {
    for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name))
    fs.rmdirSync(dir)
  })
  const workbook = {
    name: '演示.xlsx',
    sheets: [
      { name: '明细', rows: [['金额'], [2], [3]] },
      { name: '汇总', rows: [['应收', { formula: "=SUM('明细'!A2:A3)" }]] },
    ],
  }
  assert.equal((await saveDesktopFile(dir, workbook, () => true)).success, true)
  const saved = XLSX.read(fs.readFileSync(path.join(dir, workbook.name)), { type: 'buffer', cellFormula: true })
  assert.deepEqual(saved.SheetNames, ['明细', '汇总'])
  assert.equal(saved.Sheets['汇总'].B1.f, "SUM('明细'!A2:A3)")
  await assert.rejects(saveDesktopFile(dir, workbook, () => true), { code: 'EEXIST' })
  await assert.rejects(saveDesktopFile(dir, { name: '../source.txt', content: 'bad' }, () => true))
  await assert.rejects(saveDesktopFile(dir, { name: 'late.txt', content: 'late' }, () => false))
  await assert.rejects(saveDesktopFile(dir, {
    name: 'link.xlsx',
    sheets: [{ name: '数据', rows: [[{ formula: '=SUM([outside.xlsx]明细!A2:A3)' }]] }],
  }, () => true))
  assert.deepEqual(fs.readdirSync(dir), [workbook.name])
})

test('每个对话拥有独立工作目录，自动回传新建与修改后的任意文件并支持清理会话目录', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Workspace-Session-'))
  const store = new Store(root)
  const files = new Files(store)
  const assistant = new Assistant(store, files, () => {})
  t.after(() => {
    if (store.db.isOpen) store.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const cid = store.saveClient(emptyClient('测试客户')).id
  const chatId = store.newChat(cid)
  const sessionDir = assistant.sessionDir(cid, chatId)
  fs.mkdirSync(sessionDir, { recursive: true })
  fs.writeFileSync(path.join(sessionDir, '原始数据.csv'), 'a,b\n1,2\n')

  // Simulate pre-turn snapshot, then Codex modifying existing file & creating new arbitrary file (.json)
  const collect = (assistant as any).collectOutputs.bind(assistant)
  const origHash = createHash('sha256').update('a,b\n1,2\n').digest('hex')
  const beforeSnapshot = new Map([
    [
      '原始数据.csv',
      {
        hash: origHash,
        abs: path.join(sessionDir, '原始数据.csv'),
        mtimeMs: Date.now() - 1000,
      },
    ],
  ])

  fs.writeFileSync(path.join(sessionDir, '原始数据.csv'), 'a,b,sum\n1,2,3\n')
  fs.writeFileSync(path.join(sessionDir, '分析结果.json'), '{"ok":true}')

  const saved: string[] = collect({
    cid,
    chat: chatId,
    dir: sessionDir,
    beforeSnapshot,
    parts: new Map(),
  })
  assert.equal(saved.length, 2)
  assert.ok(saved.some((p) => p === '客户资料/原始数据.csv'))
  assert.ok(saved.some((p) => p === '客户资料/分析结果.json'))
  assert.equal(
    Buffer.from(files.read(cid, '客户资料/原始数据.csv').data).toString(),
    'a,b,sum\n1,2,3\n',
  )

  assistant.removeSession(cid, chatId)
  assert.equal(fs.existsSync(sessionDir), false)
})

test('无客户时独立 Codex 会话可正常创建对话、存取上传文件与跨客户文件校验', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Workspace-Standalone-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const sc = new StandaloneCodex(root)
  const chatId = sc.newChat()
  sc.append(chatId, 'user', '测试独立对话', [])
  assert.equal(sc.chats().length, 1)
  assert.equal(sc.messages(chatId).length, 1)
  const saved = sc.create('客户资料', '需求.txt', 'hello codex')
  assert.equal(Buffer.from(sc.read(saved).data).toString(), 'hello codex')
  assert.throws(() => sc.resolve('../database/workspace.db'))
  sc.deleteChat(chatId)
  assert.equal(sc.chats().length, 0)
})

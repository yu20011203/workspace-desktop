// These fixtures exercise confirmation and file generation without calling a model.
import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import * as XLSX from '@e965/xlsx'
import { Store } from '../src/main/store.ts'
import { Files } from '../src/main/files.ts'
import { emptyClient } from '../src/shared/domain.ts'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Workspace-Flows-'))
const data = path.join(root, 'data')
const db = new Store(data),
  files = new Files(db)
const a = db.saveClient(emptyClient('联调甲方'))
const b = db.saveClient(emptyClient('联调乙方'))
const d = files.root(a.id)
const chat = db.newChat(a.id)
if (fs.existsSync('.dev/legacy/sample.doc'))
  files.create(
    a.id,
    '客户资料',
    '早期.doc',
    fs.readFileSync('.dev/legacy/sample.doc'),
  )
const spec = (o) =>
  String.fromCharCode(96).repeat(3) +
  'workspace\n' +
  JSON.stringify(o) +
  '\n' +
  String.fromCharCode(96).repeat(3)
for (const i of [1, 2]) {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ['产品', '数量'],
      ['示例' + i, i],
    ]),
    '清单',
  )
  files.create(
    a.id,
    '客户资料',
    '来源' + i + '.xlsx',
    XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }),
  )
}
db.append(a.id, chat, 'user', '请创建测试文件和提取记录', [
  '客户资料/来源1.xlsx',
  '客户资料/来源2.xlsx',
])
db.append(
  a.id,
  chat,
  'assistant',
  [
    '|项目|金额|\n|---|---|\n|测试|2.50|',
    spec({ kind: 'file', name: '测试.md', content: 'Workspace OK' }),
    spec({
      kind: 'file',
      name: '测试.docx',
      content: '测试报价单\n光学镜头 2 个',
    }),
    spec({ kind: 'file', name: '合并.xlsx', merge: true }),
    spec({
      kind: 'quote',
      number: 'QA-001',
      project: '光学镜头',
      amountYuan: '125.85',
      details: '验收试用',
    }),
    spec({
      kind: 'receipt',
      number: 'QA-001',
      amountYuan: '50.29',
      method: '银行转账',
    }),
  ].join('\n\n'),
)
db.close()
const env = { ...process.env, WORKSPACE_TEST_DIR: root }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: ['.'], env, timeout: 25000 })
const p = await app.firstWindow({ timeout: 15000 })
const errors = []
let passed = false
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
p.on('console', (m) => {
  if (m.type() === 'error') console.log('console', m.text().slice(0, 300))
})
p.setDefaultTimeout(8000)
const el = (s) => p.locator(s)
const btn = (name) => p.getByRole('button', { name, exact: true }).first()
const click = async (n) => btn(n).click()
const run = (op, ...args) =>
  p.evaluate(([op, args]) => window.workspace.invoke(op, ...args), [op, args])
const dialog = async (value = 1, paths = []) =>
  app.evaluate(
    ({ dialog }, [ret, selected]) => {
      dialog.showMessageBoxSync = () => ret
      dialog.showOpenDialogSync = () => selected
    },
    [value, paths],
  )
const openArtifact = async (word) =>
  el('.artifact').filter({ hasText: word }).first().click()
const shot = async (name) => {
  await p.waitForTimeout(120)
  await p.screenshot({ path: '.dev/' + name + '.png' })
}
const doc = () => el('.preview:not([hidden])')
const ready = async () => {
  await el('.client-row').first().waitFor()
  await el('.client-row').filter({ hasText: '联调甲方' }).click()
  await el('.codex-nav-btn').click()
  await el('.artifact').first().waitFor()
}
try {
  await ready()
  if (fs.existsSync('.dev/legacy/sample.doc')) {
    assert.match(
      await run('legacyWord', a.id, '客户资料/早期.doc'),
      /Workspace Legacy/,
    )
    console.log('PASS legacy Word reader in Electron')
  }
  assert.equal(await el('.message .prose table').count(), 1)
  await openArtifact('测试.md')
  await doc().getByText('Workspace OK').waitFor()
  assert.equal(fs.existsSync(path.join(d, '客户资料', '测试.md')), false)
  await click('保存到客户目录')
  await el('.preview:not([hidden]) .file-toolbar')
    .getByText('客户资料/测试.md')
    .waitFor()
  assert.equal(
    fs.readFileSync(path.join(d, '客户资料', '测试.md'), 'utf8'),
    'Workspace OK',
  )
  await click('关闭')
  await openArtifact('测试.md')
  await click('保存到客户目录')
  await doc().getByText('客户资料/测试 (2).md').waitFor()
  await click('关闭')
  await openArtifact('测试.docx')
  await doc().getByText('光学镜头 2 个').waitFor()
  await click('保存到客户目录')
  await click('关闭')
  await openArtifact('合并.xlsx')
  await doc().getByText('示例2').waitFor()
  await shot('generated')
  await click('保存到客户目录')
  await doc().getByText('客户资料/合并.xlsx').waitFor()
  await click('关闭')
  const wb = XLSX.read(fs.readFileSync(path.join(d, '客户资料', '合并.xlsx')))
  assert.equal(wb.Sheets['数据'].A3.v, '示例2')
  assert.equal(wb.Sheets['数据'].B3.v, 2)
  console.log(
    'PASS Markdown, DOCX, merged XLSX, preview, explicit file save and unique filenames',
  )
  const account = () => run('account', a.id)
  await openArtifact('核对并录入报价')
  assert.equal((await account()).quotes.length, 0)
  await click('取消')
  assert.equal((await account()).quotes.length, 0)
  await openArtifact('核对并录入报价')
  await p.getByLabel('业务员姓名', { exact: true }).fill('演示业务员')
  await p.getByLabel('报价状态', { exact: true }).selectOption('已成交')
  await click('确认保存报价')
  await el('.modal').waitFor({ state: 'detached' })
  assert.equal((await account()).quotes[0].amount, 12585)
  await openArtifact('核对并录入回款')
  assert.equal(
    await p.getByLabel('业务员姓名', { exact: true }).inputValue(),
    '演示业务员',
  )
  await shot('proposal')
  assert.equal((await account()).receipts.length, 0)
  await click('确认保存回款')
  await el('.modal').waitFor({ state: 'detached' })
  assert.equal((await account()).receipts[0].amount, 5029)
  console.log(
    'PASS no quote or payment created before explicit user confirmation',
  )
  await click('新建对话')
  await el('.ai-welcome').waitFor()
  await el('.codex-threads .history-title').filter({ hasText: '请创建测试文件' }).click()
  await el('.artifact').first().waitFor()
  await el('.client-row').filter({ hasText: '联调乙方' }).click()
  await el('.codex-nav-btn').click()
  await el('.ai-welcome').waitFor()
  assert.equal((await run('chats', b.id)).length, 0)
  await ready()
  const from = path.join(root, 'drag.txt')
  fs.writeFileSync(from, '本地拖入')
  await p.evaluate(() => {
    const file = document.createElement('input')
    file.type = 'file'
    file.id = 'drag-file'
    document.body.appendChild(file)
  })
  await el('#drag-file').setInputFiles(from)
  await p.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(document.getElementById('drag-file').files[0])
    document
      .querySelector('.chat')
      .dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }))
  })
  await el('.chips').getByText('drag.txt').waitFor()
  assert.equal(
    fs.readFileSync(path.join(d, '客户资料', 'drag.txt'), 'utf8'),
    '本地拖入',
  )
  const read = () => run('read', a.id, '客户资料/drag.txt')
  await dialog(0)
  assert.equal(
    await run(
      'saveText',
      a.id,
      '客户资料/drag.txt',
      '覆盖',
      (await read()).stamp,
      false,
    ),
    null,
  )
  assert.equal(
    fs.readFileSync(path.join(d, '客户资料', 'drag.txt'), 'utf8'),
    '本地拖入',
  )
  assert.equal(await run('trash', a.id, '客户资料/drag.txt'), false)
  await dialog()
  const backup = await run('backup')
  await run('client', { ...a, name: '待还原' }, a.id)
  await dialog(1, [backup])
  await run('restore').catch(() => {})
  await p.waitForTimeout(500)
  assert.equal((await account()).client.name, '联调甲方')
  const dest = path.join(root, 'migrated')
  fs.mkdirSync(dest)
  await dialog(1, [dest])
  await run('root').catch(() => {})
  await p.waitForTimeout(500)
  assert.equal((await run('settings')).root, dest)
  assert.equal((await account()).receipts[0].amount, 5029)
  assert.ok(
    fs.existsSync(path.join(dest, 'clients', a.id, '客户资料', '合并.xlsx')),
  )
  console.log(
    'PASS drag via File, canceled overwrite/delete, chat isolation, complete restore and migration',
  )
  assert.equal(errors.length, 0)
  passed = true
} catch (e) {
  await shot('problem').catch(() => {})
  console.log('test data', root, (await el('body').innerText()).slice(-750))
  throw e
} finally {
  await app.close()
  if (passed)
    fs.rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    })
}

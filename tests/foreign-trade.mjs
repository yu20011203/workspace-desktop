import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Workspace-FT-'))
const env = { ...process.env, WORKSPACE_TEST_DIR: root }
delete env.ELECTRON_RUN_AS_NODE

const app = await electron.launch({ args: ['.'], env, timeout: 25000 })
const p = await app.firstWindow({ timeout: 18000 })
const failures = []
let passed = false

p.on('pageerror', (e) => {
  console.error('pageerror:', e.message)
  failures.push(e.message)
})
p.setDefaultTimeout(9000)
await app.evaluate(({ dialog }) => {
  dialog.showMessageBoxSync = () => 1
})

const btn = (name, scope = p) =>
  scope.getByRole('button', { name, exact: true }).first()

try {
  await p
    .locator('.first-client,.client-heading')
    .first()
    .waitFor({ timeout: 20000 })
  // 1. Create foreign-trade hotel customer & set short code DEMOH
  await btn('新建客户').click()
  const dlg = p.getByRole('dialog').last()
  await dlg
    .getByLabel('客户名称', { exact: true })
    .fill('Demo Hospitality Group')
  await dlg.getByLabel('客户分类', { exact: true }).fill('酒店老客户')
  await btn('创建客户', dlg).click()
  await p
    .locator('.client-heading h1')
    .getByText('Demo Hospitality Group')
    .waitFor()
  await p.getByLabel('客户简称编码', { exact: true }).fill('DEMOH')
  await p.getByText('已自动保存').waitFor()

  const clients = await p.evaluate(() => window.workspace.invoke('clients'))
  const cid = clients[0].id
  const clientDir = path.join(root, 'data', 'clients', cid, '客户资料')

  // 2. Test File Manager upgrades: Project folders & Duplicate Scanner (verify temporary link manager removed)
  await p.locator('.modules').getByText('客户文件').click()
  assert.equal(await p.getByText('网盘临时链接').count(), 0)
  await btn('新建项目分层目录').click()
  const projModal = p.getByRole('dialog').last()
  await projModal.locator('input').first().fill('Sample Island Resort')
  await btn('创建项目目录', projModal).click()
  await p.getByText('01-客户原始资料(BOQ与CutSheet)').waitFor()
  console.log('PASS project standard internal/external directory hierarchy')

  fs.writeFileSync(path.join(clientDir, 'DupCopy.txt'), ' exact-same-bytes ')
  fs.writeFileSync(
    path.join(root, 'data', 'clients', cid, '报价记录', 'DupCopy2.txt'),
    ' exact-same-bytes ',
  )
  await btn('重复文件查重').click()
  const dupDlg = p.getByRole('dialog').last()
  await dupDlg.getByText('保留原件', { exact: true }).waitFor()
  await btn('关闭', dupDlg).click()
  console.log('PASS SHA-256 duplicate detection')

  assert.equal(
    await p.locator('.modules').getByText('智能译表与核对').count(),
    0,
  )
  await p.locator('.modules').getByText('报价记录').click()
  await btn('新增报价').click()
  const quoteModal = p.getByRole('dialog').last()
  const autoNo = await quoteModal
    .getByLabel('报价编号', { exact: true })
    .inputValue()
  assert.match(autoNo, /^DEMOH\d{4}-001$/)
  await quoteModal
    .getByLabel('项目名称', { exact: true })
    .fill('Sample Island Resort')
  await quoteModal.getByLabel('报价币种', { exact: true }).selectOption('USD')
  await quoteModal.getByLabel('业务员姓名', { exact: true }).fill('演示业务员')
  await btn('保存报价', quoteModal).click()
  await p.locator('.business td.amount').filter({ hasText: 'USD · 待补金额' }).waitFor()
  const read = () =>
    p.evaluate((id) => window.workspace.invoke('account', id), cid)
  const draft = (await read()).quotes[0]
  assert.deepEqual(
    [draft.number, draft.currency, draft.salesperson, draft.amount],
    [autoNo, 'USD', '演示业务员', 0],
  )
  console.log('PASS foreign currency draft, smart numbering and removed module')

  // 5. Test standalone Codex, Translate & Check views, customer file picker & effort switcher
  await p.locator('.codex-nav-btn').click()
  await p.locator('.codex-files-panel').getByText('客户资料').waitFor()
  await p.getByLabel('AI 额度与推理档位').selectOption('medium')
  await p.locator('.primary-nav-btn').filter({ hasText: '翻译' }).click()
  await p.getByText('文件与文本翻译').waitFor()
  await p.locator('.primary-nav-btn').filter({ hasText: '核对' }).click()
  await p.getByText('文件与数据核对').waitFor()
  assert.equal(
    (await p.evaluate(() => window.workspace.invoke('settings'))).aiEffort,
    'medium',
  )
  assert.equal(await p.getByTitle('家具外贸词库与公司抬头').count(), 0)
  console.log(
    'PASS Codex effort quota switcher & clean removal of Knowledge/Header templates',
  )

  assert.equal(failures.length, 0)
  passed = true
} finally {
  await app.close()
  if (passed) {
    fs.rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    })
  }
}

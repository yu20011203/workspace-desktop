import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Document, Paragraph, Packer } from 'docx'
import * as XLSX from '@e965/xlsx'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Workspace-QA-'))
const env = { ...process.env, WORKSPACE_TEST_DIR: root }
delete env.ELECTRON_RUN_AS_NODE
fs.mkdirSync('.dev', { recursive: true })
const failures = []
let app,
  p,
  passed = false
const screenshot = async (name) => {
  await p.waitForTimeout(180)
  await p.screenshot({ path: '.dev/' + name + '.png' })
}
const button = (name, scope = p) =>
  scope.getByRole('button', { name, exact: true }).first()
const cls = (s) => p.locator(s)
const input = (s, scope = p) => scope.getByLabel(s, { exact: true }).first()
const run = async (name, ...args) =>
  p.evaluate(
    ([name, args]) => window.workspace.invoke(name, ...args),
    [name, args],
  )
const modal = () => p.getByRole('dialog').last()
const text = (s, scope = p) => scope.getByText(s, { exact: true }).first()
const click = async (name) => button(name).click()
const go = async (title) => {
  if (!(await cls('.modules').isVisible()))
    await cls('.open-tabs>button').click()
  await cls('.modules').getByText(title).first().click()
}
const file = async (name) => {
  await go('客户文件')
  await button(name, cls('.file-list')).click()
}
const boot = async () => {
  app = await electron.launch({ args: ['.'], env, timeout: 25000 })
  p = await app.firstWindow({ timeout: 18000 })
  p.setDefaultTimeout(7000)
  p.on('pageerror', (e) => {
    console.error('page error', e.message)
    failures.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') console.error('console', m.text().slice(0, 300))
  })
  p.on('dialog', (d) => d.accept())
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  await cls('.dashboard,.first-client,.client-heading').first().waitFor()
}
async function newClient(name) {
  await click('新建客户')
  await input('客户名称', modal()).fill(name)
  await input('客户分类', modal()).fill('重点客户')
  await input('联系人', modal()).fill('周女士')
  await button('创建客户', modal()).click()
  await cls('.client-heading h1').getByText(name).waitFor()
}
async function fixtures(dir) {
  const write = (f, data) => fs.writeFileSync(path.join(dir, f), data)
  write(
    '方案.docx',
    await Packer.toBuffer(
      new Document({
        sections: [{ children: [new Paragraph('完整文档测试')] }],
      }),
    ),
  )
  const wb = XLSX.utils.book_new()
  for (const tab of ['清单', '汇总'])
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['项目', '价格'],
        ['零件' + tab, 123.45],
      ]),
      tab,
    )
  write('报价.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
  write('清单.csv', '序号,名称\n1,配件')
  write('文字.txt', '第一版')
  write('确认.md', '# 标题\n\n|数量|价格|\n|---|---|\n|1|20|')
  write('图片.png', fs.readFileSync('dist/icon.png'))
  const pdf = await app.evaluate(async ({ BrowserWindow }) =>
    (
      await BrowserWindow.getAllWindows()[0].webContents.printToPDF({
        printBackground: true,
      })
    ).toString('base64'),
  )
  write('样本.pdf', Buffer.from(pdf, 'base64'))
}
console.log('Temporary store:', root)
try {
  await boot()
  assert.equal(await p.evaluate(() => typeof window.require), 'undefined')
  assert.ok((await run('clients')).length === 0)
  await screenshot('empty')
  await newClient('青禾智能设备有限公司')
  await input('所属行业').fill('智能制造')
  await input('联系方式').fill('138 0000 0000')
  await input('客户背景').fill('计划为新车间采购一批检测设备，分期验收。')
  await input('自定义标签').fill('工业设备，长期合作')
  await input('备注').fill('测试客户，仅用于本机验收。')
  await input('公司地址').fill('示例市 · 创新产业园')
  await text('已自动保存').waitFor()
  const c = (await run('clients'))[0]
  assert.equal(c.phone, '138 0000 0000')
  const dir = path.join(root, 'data', 'clients', c.id)
  await screenshot('profile')
  console.log('PASS profile and autosave')
  await go('报价记录')
  assert.equal(await cls('.modules').getByText('智能译表与核对').count(), 0)
  await click('新增报价')
  await input('项目名称', modal()).fill('光学检测设备')
  await input('报价编号', modal()).fill('Q-2026-007')
  await input('业务员姓名', modal()).fill('林业务')
  await button('添加工厂', modal()).click()
  await modal().getByLabel('工厂名称').fill('东莞木作厂')
  await modal().getByLabel('成本金额（元）').fill('80000')
  await input('备注', modal()).fill('预留定制颜色')
  await click('保存报价')
  await cls('.modal').waitFor({ state: 'detached' })
  const drafts = (await run('account', c.id)).quotes
  assert.equal(drafts.length, 1)
  assert.equal(drafts[0].salesperson, '林业务')
  assert.equal(drafts[0].notes, '预留定制颜色')
  assert.equal(drafts[0].status, '草稿')
  assert.equal(drafts[0].amount, 0)
  assert.equal(drafts[0].factoryCosts?.length, 1)
  assert.equal(drafts[0].factoryCosts?.[0].factory, '东莞木作厂')
  assert.equal(drafts[0].factoryCosts?.[0].costCny, 8000000)
  await click('编辑报价')
  await input('报价金额（元）', modal()).fill('160000.29')
  await input('报价状态', modal()).selectOption('已成交')
  await input('确认成交金额（元）', modal()).fill('152000.29')
  await input('确认应收（元）', modal()).fill('92000.29')
  await input('预计回款日期', modal()).fill('2020-01-01')
  await click('添加分期')
  await modal().getByLabel('预计回款日期').nth(1).fill('2099-02-01')
  await screenshot('deal')
  await click('保存新版本')
  await click('编辑报价')
  await input('报价金额（元）', modal()).fill('158000.29')
  await click('保存新版本')
  await click('版本历史与对比')
  await text('¥160,000.29', modal()).waitFor()
  await screenshot('versions')
  await button('关闭', modal()).click()
  await go('回款记录')
  for (const amount of ['12000.20', '5000.09']) {
    await click('登记回款')
    assert.equal(await input('业务员姓名', modal()).inputValue(), '林业务')
    await input('业务员姓名', modal()).fill('周业务')
    await input('实际回款金额（元）', modal()).fill(amount)
    await click('保存回款')
    await cls('.modal').waitFor({ state: 'detached' })
  }
  assert.ok(
    (await run('account', c.id)).receipts.every(
      (receipt) => receipt.salesperson === '周业务',
    ),
  )
  assert.deepEqual(await cls('.metrics strong').allTextContents(), [
    '¥152,000.29',
    '¥17,000.29',
    '¥135,000.00',
    '¥75,000.00',
  ])
  await screenshot('receipts')
  console.log('PASS quotes, versions, plans, multiple payments and exact cents')
  await go('客户文件')
  await fixtures(dir)
  await text('方案.docx').waitFor()
  await screenshot('files')
  await file('方案.docx')
  await text('完整文档测试').waitFor()
  await file('报价.xlsx')
  await click('汇总')
  await text('零件汇总').waitFor()
  await screenshot('excel')
  await file('清单.csv')
  await text('配件').waitFor()
  await file('图片.png')
  await cls('.image-wrap img').waitFor()
  await file('样本.pdf')
  await cls('.pdf-paper canvas[width]').waitFor()
  await p.waitForTimeout(650)
  assert.ok(
    await cls('.pdf-paper canvas').evaluate(
      (c) =>
        c.width > 100 &&
        c
          .getContext('2d')
          .getImageData(0, 0, c.width, c.height)
          .data.some((n, i) => i % 4 !== 3 && n > 0),
    ),
  )
  await screenshot('pdf')
  await file('确认.md')
  await cls('.preview:not([hidden]) .prose table').waitFor()
  await click('编辑')
  await input('文本编辑区').fill('# 已修改')
  await click('保存文件')
  await p.waitForTimeout(220)
  assert.equal(fs.readFileSync(path.join(dir, '确认.md'), 'utf8'), '# 已修改')
  await file('文字.txt')
  await cls('.preview:not([hidden]) textarea').waitFor()
  fs.writeFileSync(path.join(dir, '文字.txt'), '外部变动')
  await p.waitForFunction(
    () =>
      document.querySelector('.preview:not([hidden]) textarea')?.value ===
      '外部变动',
  )
  await click('引用到 Codex')
  await cls('.chips').getByText('文字.txt').waitFor()
  await cls('.codex-files-panel').getByText('客户资料').waitFor()
  await click('返回客户工作区')
  console.log(
    'PASS DOCX, XLSX, CSV, image, PDF, Markdown, TXT, watcher and standalone Codex file picker',
  )
  await newClient('测试客户乙')
  assert.equal(await cls('.chips').count(), 0)
  await click('客户操作')
  await click('归档客户')
  await text('已归档', cls('.tags')).waitFor()
  await click('客户操作')
  await click('恢复客户')
  await cls('.client-row').getByText('青禾智能设备有限公司').click()
  await input('所属行业').waitFor()
  await click('系统设置')
  await click('深色')
  await click('立即备份')
  await modal().getByText('备份完成', { exact: false }).waitFor()
  await screenshot('settings')
  await button('关闭', modal()).click()
  await screenshot('dark')
  await click('折叠客户栏')
  await click('展开客户栏')
  await click('打开 Codex')
  await cls('.codex-studio').waitFor()
  await click('返回客户工作区')
  const d = await cls('.divider.left').boundingBox()
  await p.mouse.move(d.x + 3, d.y + 100)
  await p.mouse.down()
  await p.mouse.move(d.x + 42, d.y + 100)
  await p.mouse.up()
  assert.ok((await cls('.left-pane').boundingBox()).width > 255)
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1060, 710),
  )
  await screenshot('narrow')
  console.log(
    'PASS customer isolation, archive, dark mode, backup and sidebars',
  )
  await app.close()
  app = null
  await boot()
  await cls('.dash-kpis').waitFor()
  await cls('.client-row').getByText('青禾智能设备有限公司').click()
  assert.equal(await input('所属行业').inputValue(), '智能制造')
  assert.equal((await run('account', c.id)).receipts.length, 2)
  assert.equal((await run('settings')).theme, 'dark')
  console.log('PASS dashboard home & restart persistence')
  assert.equal(failures.length, 0)
  passed = true
} catch (e) {
  if (p && !p.isClosed()) {
    await screenshot('failure').catch(() => {})
    console.error((await cls('body').innerText()).slice(-1200))
  }
  throw e
} finally {
  if (app) await app.close()
  if (passed)
    fs.rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    })
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  emptyClient,
  ledger,
  cents,
  yuan,
  formatMoney,
  calcForeignUnitPrice,
  calcQuoteFinancials,
  buildSmartQuoteNumber,
  projectSubfolders,
  type QuoteData,
} from '../src/shared/domain'
import {
  extractMaterialDictionary,
  parseBoqMatrix,
  diffBoqVersions,
  verifyPoAgainstQuote,
  auditTableConsistency,
} from '../src/shared/reconcile'
import { Store } from '../src/main/store'
import { Files } from '../src/main/files'
import { restore, verifyBackup, snapshot, migrate } from '../src/main/backup'
import { prepare, probe, buildDeveloperInstructions } from '../src/main/codex'
test('未授权资料和其他客户不会进入 AI 上下文，禁用或缺失 Codex 时本地记录正常', async (t) => {
  const { db, files, a, b, q, root } = fixture(t)
  db.saveClient({ ...emptyClient('当前客户'), phone: '仅在选中资料后可见' }, a)
  db.saveClient({ ...emptyClient('隔离客户'), phone: '绝不应进入上下文' }, b)
  const chatId = db.newChat(a)
  const base = { text: '整理信息', scopes: [], refs: [], extracts: [], chatId }
  const key = db.saveQuote(a, { ...q, project: '仅在选中报价后可见' })
  const plain = JSON.stringify(prepare(db, files, a, base, false))
  assert.doesNotMatch(plain, /当前客户|仅在选中|绝不应进入/)
  const profile = JSON.stringify(
    prepare(db, files, a, { ...base, scopes: ['profile'] }, true),
  )
  assert.match(profile, /仅在选中资料/)
  assert.doesNotMatch(profile, /仅在选中报价|绝不应进入/)
  assert.throws(() => prepare(db, files, b, base, true))
  const p = files.create(a, '客户资料', 'test.txt', '报告')
  const withFile = {
    ...base,
    refs: [p],
    extracts: [{ path: p, text: '已授权传递', images: [] }],
  }
  assert.throws(() => prepare(db, files, a, withFile, false))
  assert.match(
    JSON.stringify(prepare(db, files, a, withFile, true)),
    /已授权传递/,
  )
  assert.throws(() =>
    prepare(
      db,
      files,
      a,
      { ...base, refs: ['../../database/workspace.db'] },
      true,
    ),
  )
  const missing = await probe(join(root, 'missing', 'codex.exe'))
  assert.equal(missing.ok, false)
  assert.equal(db.versions(a, key)[0].amount, 200000)
  assert.equal(Buffer.from(files.read(a, p).data).toString(), '报告')
})

function fixture(t: import('node:test').TestContext) {
  const root = fs.mkdtempSync(join(tmpdir(), '工作台测试-'))
  const db = new Store(root)
  const files = new Files(db)
  const a = db.saveClient(emptyClient('甲方')),
    b = db.saveClient(emptyClient('乙方'))
  const q: QuoteData = {
    number: 'Q1',
    date: '2026-12-01',
    project: '测试',
    details: '',
    amount: 200000,
    status: '已成交',
    deal: 130000,
    notes: '',
    files: [],
    plans: [
      { id: randomUUID(), amount: 45000, due: '2026-12-22' },
      { id: randomUUID(), amount: 55000, due: '2026-12-23' },
    ],
  }
  t.after(() => {
    if (db.db.isOpen) db.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { root, db, files, a: a.id, b: b.id, q }
}
test('金额按分解析，不经过浮点乘法', () => {
  assert.equal(cents('0.29') + cents('0.01'), 30)
  assert.equal(cents('19,001.9'), 1900190)
  assert.equal(yuan(123456789), '¥1,234,567.89')
  for (const s of [
    '1.005',
    '-2.3',
    '12e4',
    '',
    'Infinity',
    '2,7',
    '1 2.35',
    '￥,12',
  ])
    assert.throws(() => cents(s))
})
test('版本不可重复统计，实收限当前客户期次，逾期不含今天', (t) => {
  const { db, a, b, q } = fixture(t)
  const key = db.saveQuote(a, q)
  db.saveQuote(a, { ...q, amount: 230000 }, key, 1)
  const other = db.saveQuote(a, { ...q, number: 'Q2', status: '已发送' })
  assert.equal(db.versions(a, key)[1].amount, 200000)
  assert.throws(() => db.saveQuote(a, q, key, 1))
  assert.throws(() => db.saveQuote(b, q, key, 2))
  assert.throws(() => db.saveQuote(a, q))
  const r = {
    quoteId: key,
    planId: q.plans[0].id,
    amount: 10001,
    date: '2026-12-21',
    method: '银行转账',
    notes: '',
    files: [],
  }
  assert.throws(() => db.saveReceipt(b, r))
  assert.throws(() => db.saveReceipt(a, { ...r, quoteId: other }))
  const first = db.saveReceipt(a, r)
  db.saveReceipt(a, { ...r, amount: 9999 })
  const acc = db.account(a),
    m = ledger(acc.quotes, acc.receipts, '2026-12-23')
  assert.deepEqual(
    [m.deal, m.due, m.paid, m.left, m.overdue, m.progress],
    [130000, 100000, 20000, 80000, 25000, 20],
  )
  assert.throws(() => db.saveReceipt(a, { ...r, amount: 25001 }))
  assert.throws(() => db.deleteQuote(a, key))
  assert.throws(() => db.saveQuote(a, { ...q, status: '草稿' }, key, 2))
  db.saveReceipt(a, { ...r, amount: 35001 }, first)
  assert.throws(() => db.saveReceipt(a, r))
  db.deleteReceipt(a, first)
  assert.equal(db.account(a).receipts.length, 1)
  db.removeClient(a)
  assert.equal(db.list().length, 1)
})
test('重命名、移动、重名复制、越界访问、外部修改保护和对话隔离', (t) => {
  const { db, files, a, b, q } = fixture(t)
  const rel = files.create(a, '报价记录', '原始.md', 'abc')
  const key = db.saveQuote(a, { ...q, files: [rel] })
  db.saveClient(emptyClient('新客户名'), a)
  const moved = files.move(a, rel, '客户资料', '移动.md', false)
  assert.equal(db.versions(a, key)[0].files[0], moved)
  assert.equal(
    files.move(a, moved, '客户资料', '移动.md', true),
    '客户资料/移动 (2).md',
  )
  const stamp = files.read(a, moved).stamp
  files.saveText(a, moved, 'test', stamp)
  assert.throws(() => files.saveText(a, moved, 'bad', stamp))
  assert.equal(Buffer.from(files.read(a, moved).data).toString(), 'test')
  for (const p of [
    '../' + b + '/x',
    'C:/test',
    '报价记录/../../database',
    '客户资料/aux.txt',
    '../x',
    '客户资料/f:alternate',
    '客户资料/..\\xx',
  ])
    assert.throws(() => files.resolve(a, p, true))
  assert.throws(() => files.import(b, '客户资料', [files.resolve(a, moved)]))
  assert.throws(() => files.read(b, moved))
  const chat = db.newChat(a)
  db.append(a, chat, 'user', '私有的内容')
  assert.throws(() => db.messages(b, chat))
  assert.equal(db.chats(b).length, 0)
})
test('备份还原数据库、会话、子目录与附件，拒绝损坏的备份', (t) => {
  const { root, db, a, files, q } = fixture(t)
  files.create(a, '客户资料', '空目录')
  const p = files.create(a, '客户资料', '说明.txt', '原档')
  const key = db.saveQuote(a, q)
  const c = db.newChat(a)
  db.append(a, c, 'user', 'hello')
  const backup = snapshot(db)
  db.deleteQuote(a, key)
  files.saveText(a, p, '已更改', files.read(a, p).stamp)
  const safety = restore(db, backup)
  verifyBackup(safety)
  const db2 = new Store(root)
  try {
    assert.equal(db2.account(a).quotes.length, 1)
    assert.equal(db2.messages(a, c)[0].text, 'hello')
    assert.equal(fs.readFileSync(new Files(db2).resolve(a, p), 'utf8'), '原档')
    assert.ok(fs.existsSync(join(root, 'clients', a, '客户资料', '空目录')))
    fs.appendFileSync(join(backup, 'clients', a, p), '!')
    assert.throws(() => restore(db2, backup))
    assert.equal(db2.list().length, 2)
    assert.throws(() => migrate(db2, join(root, 'backups')))
  } finally {
    db2.close()
  }
})

test('多币种公式折算、客户编号生成、多PI回款、项目目录去重与BOQ对码防错核对', (t) => {
  const { db, files, a } = fixture(t)
  db.saveClient({ ...emptyClient('Demo Hospitality'), code: 'DEMOH' }, a)

  // 1. Smart quote number & multi-currency formula (RMB 3900 / 6.5 / 0.6 = USD 1000.00)
  const unitUsd = calcForeignUnitPrice(390000, 'USD', 6.5, 0.6)
  assert.equal(unitUsd, 100000)
  assert.equal(formatMoney(unitUsd, 'USD'), '$1,000.00')
  const qNo = buildSmartQuoteNumber(
    db.account(a).client,
    [],
    '2026-12-22',
  )
  assert.equal(qNo, 'DEMOH1222-001')

  // 2. BOQ + CutSheet code matching
  const dict = extractMaterialDictionary([
    {
      name: 'CutSheet.pdf',
      text: 'W-04: Cherry Wood Open Pore Matte Lacquer\nFB-329: Fire Retardant Linen Fabric',
    },
  ])
  assert.ok(dict.has('W-04'))
  assert.ok(dict.has('FB-329'))

  const { items: boqV1 } = parseBoqMatrix(
    [
      ['Area', 'Item Code', 'Product Name', 'Specification', 'Material', 'Qty', 'Unit Price'],
      ['1-2BR Villa', 'S-1200', 'Dining Chair', 'W550*D580*H820mm', 'W-04, FB-329', 10, 180],
      ['President Suite', 'S-1200', 'Dining Chair', 'W550*D580*H820mm', 'W-04, FB-329', 4, 210],
    ],
    { cutSheetDict: dict },
  )
  assert.equal(boqV1.length, 2)
  assert.match(boqV1[0].specZh || '', /Cherry Wood/)
  assert.match(boqV1[0].specZh || '', /W550\*D580\*H820mm/)

  // 3. Same-item-different-price detection across hotel room areas
  const issues = auditTableConsistency(boqV1)
  assert.ok(issues.some((i) => i.kind === 'same_item_diff_price'))

  // Fix price anomaly & check gross margin calculation
  boqV1[1].unitPrice = 18000
  boqV1[0].costCny = 70200
  boqV1[1].costCny = 70200
  const fin = calcQuoteFinancials(boqV1, 'USD', 6.5)
  assert.equal(fin.totalQuote, 252000)
  assert.equal(fin.marginPct, 40)

  // 4. Version Diff + automatic old price migration when new BOQ leaves price blank
  const { items: boqV2 } = parseBoqMatrix([
    ['Area', 'Item Code', 'Product Name', 'Specification', 'Material', 'Qty', 'Unit Price'],
    ['1-2BR Villa', 'S-1200', 'Dining Chair', 'W550*D580*H820mm', 'W-04, FB-328', 12, ''],
    ['Lobby', 'T-300', 'Side Table', 'D500*H520mm', 'ST-01', 2, ''],
  ])
  const diff = diffBoqVersions(boqV1, boqV2)
  assert.equal(diff.stats.modified, 1)
  assert.equal(diff.stats.added, 1)
  assert.equal(diff.stats.removed, 1)
  assert.equal(diff.migratedItems[0].unitPrice, 18000)
  assert.equal(diff.migratedItems[0].costCny, 70200)

  // 5. Client PO vs Quote check
  const { items: poItems } = parseBoqMatrix([
    ['Code', 'Product', 'Qty', 'Unit Price'],
    ['S-1200', 'Dining Chair', 14, 180],
  ])
  const poCheck = verifyPoAgainstQuote(
    [{ ...boqV1[0], qty: 14 }],
    poItems,
  )
  assert.equal(poCheck.mismatchCount, 0)
  assert.equal(poCheck.matchedCount, 1)

  // 6. Save USD Quote & Multi-PI Receipt + Project Folders & Duplicate Scan
  const planId = randomUUID()
  const qid = db.saveQuote(a, {
    number: qNo,
    date: '2026-12-22',
    project: 'Sample Island Resort',
    details: 'FF&E Custom Furniture',
    currency: 'USD',
    exchangeRate: 6.5,
    marginFactor: 0.6,
    clientPoNumber: 'PO-RW-88',
    piNumber: 'PI-DEMOH1222-001',
    amount: 252000,
    status: '已成交',
    deal: 252000,
    notes: '',
    files: [],
    items: boqV1,
    plans: [
      {
        id: planId,
        amount: 252000,
        due: '2026-12-30',
        title: '100% T/T',
        piNumber: 'PI-DEMOH1222-001',
      },
    ],
  })
  db.saveReceipt(a, {
    quoteId: qid,
    planId,
    amount: 126000,
    date: '2026-12-22',
    paidDate: '2026-12-21',
    piNumber: 'PI-DEMOH1222-001',
    poNumber: 'PO-RW-88',
    bankAccount: 'HSBC USD 801',
    method: 'T/T 银行电汇',
    notes: '50% Deposit',
    files: [],
  })
  const acc = db.account(a)
  const m = ledger(acc.quotes, acc.receipts, '2026-12-22')
  assert.equal(m.byCurrency.USD?.paid, 126000)
  assert.equal(m.byCurrency.USD?.left, 126000)

  const projDir = files.createProjectDirs(a, 'Sample Island Resort')
  assert.equal(projDir, '项目归档/Sample Island Resort')
  for (const sub of projectSubfolders) {
    assert.ok(fs.existsSync(files.resolve(a, projDir + '/' + sub)))
  }
  files.create(a, '客户资料', '重复A.txt', 'SAME_CONTENT_123')
  files.create(a, projDir, '重复B.txt', 'SAME_CONTENT_123')
  const dups = files.scanDuplicates(a)
  assert.equal(dups.length, 1)
  assert.equal(dups[0].files.length, 2)

  // 7. Developer instructions use clean unified Codex workspace prompt
  const inst = buildDeveloperInstructions()
  assert.match(inst, /独立工作目录/)
  assert.doesNotMatch(inst, /通用外贸助手|译表专家|审单核对专家/)
})

import { z } from 'zod'

export const categories = [
  '客户资料',
  '报价记录',
  '回款记录',
] as const

export const projectSubfolders = [
  '01-客户原始资料(BOQ与CutSheet)',
  '02-内部询价与成本核算(内部留存档)',
  '03-对外报价与PI(对客输出档)',
  '04-客户PO与核对记录',
  '05-图纸与材质确认归档',
] as const

export const stages = ['草稿', '已发送', '洽谈中', '已成交', '未成交'] as const

export const currencies = ['CNY', 'USD', 'EUR', 'GBP', 'QAR', 'HKD'] as const
export type Currency = (typeof currencies)[number]

export const currencyInfo: Record<
  Currency,
  { symbol: string; name: string; defaultRate: number }
> = {
  CNY: { symbol: '¥', name: '人民币 CNY', defaultRate: 1 },
  USD: { symbol: '$', name: '美元 USD', defaultRate: 6.5 },
  EUR: { symbol: '€', name: '欧元 EUR', defaultRate: 7.2 },
  GBP: { symbol: '£', name: '英镑 GBP', defaultRate: 8.5 },
  QAR: { symbol: 'QAR ', name: '卡塔尔币 QAR', defaultRate: 1.85 },
  HKD: { symbol: 'HK$', name: '港币 HKD', defaultRate: 0.92 },
}

export const reasoningLevels = ['low', 'medium', 'high'] as const
export type ReasoningLevel = (typeof reasoningLevels)[number]

export const id = z.uuid()
export const short = z.string().trim().max(240)
const required = short.min(1, '请填写必填字段')
const long = z.string().max(80000)
const paths = z.array(z.string().max(2048)).max(500)
const money = z.number().int().min(0).max(99999999999999)
const date = z.iso.date({ error: '请填写有效日期' })

export const profileSchema = z.object({
  name: required,
  code: short.optional(),
  industry: short,
  category: short,
  contact: short,
  phone: short,
  address: short,
  background: long,
  tags: short,
  notes: long,
  files: paths,
  projects: z.array(short).max(100).optional(),
})

export const boqItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  area: short.optional(),
  code: short.optional(),
  nameEn: short.optional(),
  nameZh: short.optional(),
  materialCode: short.optional(),
  specEn: z.string().max(4000).optional(),
  specZh: z.string().max(4000).optional(),
  qty: z.number().min(0).max(1000000),
  unit: short.optional(),
  costCny: money.optional(),
  unitPrice: money,
  manualPrice: z.boolean().optional(),
  imagePath: z.string().max(2048).optional(),
  factory: short.optional(),
  highlight: short.optional(),
  notes: short.optional(),
})
export type BoqItem = z.infer<typeof boqItemSchema>

export const factoryCostSchema = z.object({
  id: z.string().trim().min(1).max(80),
  factory: short,
  scope: short.optional(),
  costCny: money,
  notes: short.optional(),
})
export type FactoryCost = z.infer<typeof factoryCostSchema>

export const planSchema = z.object({
  id,
  amount: money.positive(),
  due: z.union([date, z.literal('')]),
  title: short.optional(),
  piNumber: short.optional(),
})

export const quoteSchema = z.object({
  number: required,
  date,
  project: required,
  salesperson: short.optional(),
  details: long.default(''),
  amount: money,
  status: z.enum(stages),
  deal: money,
  notes: long,
  files: paths,
  plans: z.array(planSchema).max(120),
  currency: z.enum(currencies).optional(),
  exchangeRate: z.number().positive().max(10000).optional(),
  marginFactor: z.number().gt(0.05).max(1).optional(),
  clientPoNumber: short.optional(),
  piNumber: short.optional(),
  tradeTerms: short.optional(),
  paymentTerms: z.string().max(4000).optional(),
  items: z.array(boqItemSchema).max(2000).optional(),
  factoryCosts: z.array(factoryCostSchema).max(100).optional(),
})

export const receiptSchema = z.object({
  quoteId: id,
  planId: id,
  amount: money.positive(),
  date,
  paidDate: z.union([date, z.literal('')]).optional(),
  method: required,
  salesperson: short.optional(),
  piNumber: short.optional(),
  poNumber: short.optional(),
  bankAccount: short.optional(),
  notes: long,
  files: paths,
})

export type Profile = z.infer<typeof profileSchema>
export type Client = Profile & {
  id: string
  archived: boolean
  updated: number
}
export type QuoteData = z.infer<typeof quoteSchema>
export type Quote = QuoteData & { id: string; version: number; updated: number }
export type ReceiptData = z.infer<typeof receiptSchema>
export type Receipt = ReceiptData & { id: string }
export type Account = { client: Client; quotes: Quote[]; receipts: Receipt[] }
export type Chat = { id: string; title: string; updated: number }
export type Message = {
  id: string
  role: 'user' | 'assistant'
  text: string
  refs: string[]
  created: number
}
export type FileItem = {
  name: string
  path: string
  dir: boolean
  size: number
  modified: number
}
export type FileData = { data: Uint8Array; stamp: string }
export type ModelOption = {
  id: string
  label: string
  defaultEffort?: string
  efforts?: string[]
}
export type Settings = {
  root: string
  codex: string
  theme: 'light' | 'dark' | 'system'
  access: boolean
  aiModel?: string
  aiEffort?: ReasoningLevel
}
export type CodexState = {
  ok: boolean
  path: string
  label: string
  models?: ModelOption[]
  defaultModel?: string
}
export const STANDALONE_CID = 'standalone'
export const aiChannels = ['codex', 'translate', 'check'] as const
export type AiChannel = (typeof aiChannels)[number]
export type Scope = 'profile' | 'quotes' | 'receipts'
export type ExternalFileRef = { clientId: string; path: string }
export type AiInput = {
  chatId: string
  channel?: AiChannel
  text: string
  refs: string[]
  externalRefs?: ExternalFileRef[]
  scopes: Scope[]
  extracts: { path: string; text: string; images: string[] }[]
  model?: string
  effort?: ReasoningLevel
}
export type AiEvent = {
  clientId: string
  chatId: string
  text: string
  status?: string
  done: boolean
}
export const codexThreadRef = 'codex-thread:'
export type DuplicateGroup = {
  hash: string
  size: number
  files: Array<{
    path: string
    modified: number
    referenced: boolean
  }>
}
export type DashboardCurrencyMetric = {
  activeQuote: number
  deal: number
  due: number
  paid: number
  left: number
  overdue: number
}
export type DashboardReceivableAlert = {
  clientId: string
  clientName: string
  quoteId: string
  quoteNumber: string
  project: string
  planId: string
  title: string
  piNumber: string
  currency: Currency
  left: number
  due: string
  daysDiff: number
}
export type DashboardQuoteAlert = {
  clientId: string
  clientName: string
  quoteId: string
  quoteNumber: string
  project: string
  status: Quote['status']
  currency: Currency
  amount: number
  updated: number
  idleDays: number
}
export type DashboardPipelineItem = {
  clientId: string
  clientName: string
  quoteId: string
  quoteNumber: string
  project: string
  status: Quote['status']
  currency: Currency
  amount: number
  deal: number
  paid: number
  left: number
  progress: number
  date: string
  updated: number
}
export type DashboardRecentClient = {
  id: string
  name: string
  code: string
  category: string
  updated: number
  activeQuotes: number
  pendingLeft: Record<string, number>
}
export type DashboardRecentFile = {
  clientId: string
  clientName: string
  path: string
  name: string
  size: number
  modified: number
}
export type DashboardData = {
  today: string
  summary: {
    totalClients: number
    activeQuoteCount: number
    dealQuoteCount: number
    byCurrency: Record<string, DashboardCurrencyMetric>
  }
  overdue: DashboardReceivableAlert[]
  upcoming: DashboardReceivableAlert[]
  staleQuotes: DashboardQuoteAlert[]
  draftQuotes: DashboardQuoteAlert[]
  pipeline: DashboardPipelineItem[]
  recentClients: DashboardRecentClient[]
  recentFiles: DashboardRecentFile[]
}
export type CellHighlightColor = 'blue' | 'red' | 'green' | 'yellow' | 'gray'
export type EmbeddedSheetImage = {
  sheet: string
  row: number
  col: number
  ext: string
  savedPath?: string
  dataUrl?: string
}
export type SheetInspection = {
  highlights: Record<
    string,
    Array<{ row: number; color: CellHighlightColor; cells: string[] }>
  >
  images: EmbeddedSheetImage[]
}

export const emptyClient = (name = '', category = ''): Profile => ({
  name,
  code: '',
  category,
  industry: '',
  contact: '',
  phone: '',
  address: '',
  background: '',
  tags: '',
  notes: '',
  files: [],
  projects: [],
})

export const today = () => {
  const d = new Date()
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}

export function cents(raw: string) {
  const clean = raw
    .trim()
    .replace(/^(?:[￥¥$€£]|HK\$|QAR|USD|EUR|CNY|GBP)\s*/i, '')
    .replace(/，/g, ',')
  if (clean.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(clean))
    throw Error('请检查金额中的千位分隔符')
  const s = clean.replace(/,/g, '')
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s))
    throw Error('金额请填写非负数字，最多保留两位小数')
  const [a, b = ''] = s.split('.')
  return Number(a) * 100 + Number(b.padEnd(2, '0'))
}

export const decimal = (n: number) =>
  String(Math.floor(Math.abs(n) / 100)) +
  '.' +
  String(Math.abs(n) % 100).padStart(2, '0')

export const formatMoney = (n: number, currency: Currency = 'CNY') => {
  const sign = n < 0 ? '-' : ''
  const sym = currencyInfo[currency]?.symbol ?? '¥'
  return sign + sym + decimal(n).replace(/\B(?=(\d{3})+\.)/g, ',')
}

export const yuan = (n: number) => formatMoney(n, 'CNY')

export function sum(ns: number[]) {
  return ns.reduce((s, n) => {
    if (!Number.isSafeInteger(s + n)) throw Error('金额合计超过安全上限')
    return s + n
  }, 0)
}

export function calcForeignUnitPrice(
  costCnyCents: number,
  currency: Currency,
  exchangeRate: number,
  marginFactor: number,
) {
  if (!costCnyCents || costCnyCents <= 0) return 0
  const rate = currency === 'CNY' ? 1 : exchangeRate > 0 ? exchangeRate : 6.5
  const factor = marginFactor > 0.05 && marginFactor <= 1 ? marginFactor : 0.6
  return Math.round(costCnyCents / (rate * factor))
}

export function calcQuoteFinancials(
  items: BoqItem[],
  currency: Currency = 'CNY',
  exchangeRate = 6.5,
) {
  const totalQuote = sum(
    items.map((item) => Math.round((item.unitPrice || 0) * (item.qty || 0))),
  )
  const totalCostCny = sum(
    items.map((item) => Math.round((item.costCny || 0) * (item.qty || 0))),
  )
  const rate = currency === 'CNY' ? 1 : exchangeRate > 0 ? exchangeRate : 6.5
  const revenueCny =
    currency === 'CNY' ? totalQuote : Math.round(totalQuote * rate)
  const profitCny = revenueCny - totalCostCny
  const marginPct =
    revenueCny > 0 && totalCostCny > 0
      ? Math.round((profitCny / revenueCny) * 1000) / 10
      : null
  return { totalQuote, totalCostCny, revenueCny, profitCny, marginPct }
}

export function deriveClientCode(client: { name: string; code?: string }) {
  const explicit = (client.code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\u4E00-\u9FA5_-]/g, '')
  if (explicit) return explicit.slice(0, 12)
  const ascii = client.name.match(/[A-Za-z][A-Za-z0-9]{1,11}/)?.[0]
  if (ascii) return ascii.toUpperCase()
  const clean = client.name.trim().replace(/\s+/g, '').slice(0, 4)
  return clean || 'KH'
}

export function buildSmartQuoteNumber(
  client: { name: string; code?: string },
  quotes: Array<{ date: string; number: string }>,
  date = today(),
) {
  const prefix = deriveClientCode(client)
  const year = date.slice(0, 4)
  const mmdd = date.slice(5, 7) + date.slice(8, 10)
  const existingSet = new Set(quotes.map((q) => q.number.toUpperCase()))
  let seq = quotes.filter((q) => q.date.startsWith(year)).length + 1
  let candidate = `${prefix}${mmdd}-${String(seq).padStart(3, '0')}`
  while (existingSet.has(candidate.toUpperCase())) {
    seq++
    candidate = `${prefix}${mmdd}-${String(seq).padStart(3, '0')}`
  }
  return candidate
}

export function ledger(quotes: Quote[], receipts: Receipt[], asOf = today()) {
  const deals = quotes.filter((q) => q.status === '已成交')
  const installments = deals.flatMap((q) =>
    q.plans.map((p, index) => {
      const paid = sum(
        receipts
          .filter((r) => r.quoteId === q.id && r.planId === p.id)
          .map((r) => r.amount),
      )
      const left = p.amount - paid
      const currency: Currency = q.currency || 'CNY'
      return {
        ...p,
        index,
        quote: q,
        currency,
        paid,
        left,
        overdue: Boolean(p.due && p.due < asOf && left > 0),
      }
    }),
  )
  const deal = sum(deals.map((q) => q.deal)),
    due = sum(installments.map((p) => p.amount)),
    paid = sum(installments.map((p) => p.paid))
  const usedCurrencies = Array.from(
    new Set(deals.map((q) => q.currency || 'CNY')),
  ) as Currency[]
  const byCurrency = Object.fromEntries(
    usedCurrencies.map((cur) => {
      const curDeals = deals.filter((q) => (q.currency || 'CNY') === cur)
      const curInst = installments.filter((p) => p.currency === cur)
      const cDeal = sum(curDeals.map((q) => q.deal))
      const cDue = sum(curInst.map((p) => p.amount))
      const cPaid = sum(curInst.map((p) => p.paid))
      return [
        cur,
        {
          currency: cur,
          deal: cDeal,
          due: cDue,
          paid: cPaid,
          left: cDue - cPaid,
          progress: cDue ? Math.round((10000 * cPaid) / cDue) / 100 : 0,
          overdue: sum(curInst.filter((p) => p.overdue).map((p) => p.left)),
        },
      ]
    }),
  ) as Partial<
    Record<
      Currency,
      {
        currency: Currency
        deal: number
        due: number
        paid: number
        left: number
        progress: number
        overdue: number
      }
    >
  >
  return {
    deal,
    due,
    paid,
    left: due - paid,
    progress: due ? Math.round((10000 * paid) / due) / 100 : 0,
    overdue: sum(installments.filter((p) => p.overdue).map((p) => p.left)),
    installments,
    currencies: usedCurrencies,
    byCurrency,
  }
}

export const basename = (p: string) => p.split('/').pop() || ''
export const suffix = (p: string) => basename(p).split('.').pop()!.toLowerCase()
export const parent = (p: string) =>
  p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
export const joinRel = (dir: string, name: string) =>
  dir ? dir + '/' + name : name
export const imageExt = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif']
export const sheetExt = ['xlsx', 'xls', 'xlsm', 'ods']
export const textExt = ['md', 'markdown', 'txt', 'csv']
export const isSub = (p: string, base: string) =>
  p === base || p.startsWith(base + '/')

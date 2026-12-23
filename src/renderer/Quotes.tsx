import { useEffect, useState } from 'react'
import {
  FileCheck2,
  Plus,
  History,
  Pencil,
  Trash2,
  Paperclip,
  ArrowRight,
  Minus,
  Search,
  Sparkles,
  Factory,
} from 'lucide-react'
import {
  api,
  Button,
  Icon,
  Modal,
  Field,
  Input,
  Footer,
  Badge,
  Empty,
  Attachments,
  useDesk,
  timeLabel,
  showError,
} from './common'
import {
  cents,
  today,
  decimal,
  formatMoney,
  currencies,
  currencyInfo,
  stages,
  sum,
  buildSmartQuoteNumber,
  type Currency,
  type FactoryCost,
  type Quote,
  type QuoteData,
} from '../shared/domain'
import type { Proposal } from './lib/generated'

function statusClass(status: string) {
  return status === '已成交'
    ? 'success'
    : status === '洽谈中'
      ? 'amber'
      : status === '已发送'
        ? 'sent'
        : ''
}

function factoryTotalCny(costs?: FactoryCost[]) {
  return sum((costs || []).map((c) => c.costCny))
}

function calcQuoteProfit(
  revenueCents: number,
  cur: Currency,
  rate: number,
  totalCostCny: number,
) {
  if (revenueCents <= 0 || totalCostCny <= 0) return null
  const revenueCny =
    cur === 'CNY' ? revenueCents : Math.round(revenueCents * rate)
  if (revenueCny <= 0) return null
  const profitCny = revenueCny - totalCostCny
  const marginPct = Math.round((profitCny / revenueCny) * 1000) / 10
  return { revenueCny, profitCny, marginPct }
}

export function Quotes() {
  const {
    account: { client, quotes },
    editor,
    refresh,
  } = useDesk()
  const [query, setQuery] = useState('')
  const [curFilter, setCurFilter] = useState<string>('')

  const add = () => editor({ kind: 'quote' })

  const filtered = quotes.filter((q) => {
    if (curFilter && (q.currency || 'CNY') !== curFilter) return false
    const term = query.trim().toLowerCase()
    if (!term) return true
    const factoryText = (q.factoryCosts || [])
      .map((f) => `${f.factory} ${f.scope || ''} ${f.notes || ''}`)
      .join(' ')
    const hay = [
      q.project,
      q.number,
      q.salesperson || '',
      q.date,
      q.status,
      decimal(q.amount),
      formatMoney(q.amount, q.currency || 'CNY'),
      q.notes,
      factoryText,
    ]
      .join(' ')
      .toLowerCase()
    return hay.includes(term)
  })

  return (
    <section className="records">
      <div className="line-head wrap">
        <h3>
          全部报价 <small>{quotes.length}</small>
        </h3>
        <div className="row gap-2 wrap">
          {quotes.length > 0 && (
            <>
              <label className="inline-search">
                <Search size={14} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜编号 / 项目 / 业务员 / 工厂"
                  aria-label="搜索报价记录"
                />
              </label>
              <select
                aria-label="按币种筛选报价"
                className="compact-select"
                value={curFilter}
                onChange={(e) => setCurFilter(e.target.value)}
              >
                <option value="">全部币种</option>
                {currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </>
          )}
          <Button size="sm" onClick={add}>
            <Plus />
            新增报价
          </Button>
        </div>
      </div>
      {!quotes.length ? (
        <Empty
          title="还没有报价记录"
          icon={<FileCheck2 />}
          body="支持多币种报价、多家工厂人民币成本核算与实时毛利测算，自动保留报价历史版本。"
        />
      ) : (
        <div className="table-wrap">
          <table className="business">
            <thead>
              <tr>
                <th>报价项目 / 编号</th>
                <th>报价日期</th>
                <th className="amount">报价 / 成交</th>
                <th>状态</th>
                <th className="actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((q) => {
                const cur = (q.currency || 'CNY') as Currency
                const rate = q.exchangeRate || currencyInfo[cur].defaultRate
                const fCosts = q.factoryCosts || []
                const totalCost = factoryTotalCny(fCosts)
                const baseRevenue = q.status === '已成交' ? q.deal : q.amount
                const profit = calcQuoteProfit(
                  baseRevenue,
                  cur,
                  rate,
                  totalCost,
                )
                return (
                  <tr key={q.id}>
                    <td>
                      <button
                        className="table-title"
                        onClick={() => editor({ kind: 'quote', quote: q })}
                      >
                        {q.project}
                      </button>
                      <small className="row gap-2 wrap">
                        <span>
                          {q.number} · V{q.version}
                        </span>
                        {q.salesperson && <span>业务员 {q.salesperson}</span>}
                        {fCosts.length > 0 && (
                          <span>
                            {fCosts.length} 家工厂 · 成本{' '}
                            {formatMoney(totalCost, 'CNY')}
                          </span>
                        )}
                        {q.files.length > 0 && <Paperclip size={12} />}
                      </small>
                    </td>
                    <td>{q.date}</td>
                    <td className="amount">
                      {q.status === '草稿' && q.amount === 0
                        ? `${cur} · 待补金额`
                        : formatMoney(q.amount, cur)}
                      <small>
                        {q.status === '已成交'
                          ? `${formatMoney(q.deal, cur)}${profit ? ` · 毛利 ${profit.marginPct}%` : ''}`
                          : profit
                            ? `预估毛利 ${profit.marginPct}%`
                            : '—'}
                      </small>
                    </td>
                    <td>
                      <Badge
                        variant="secondary"
                        className={statusClass(q.status)}
                      >
                        {q.status}
                      </Badge>
                    </td>
                    <td>
                      <div className="row justify-end">
                        <Icon
                          title="版本历史与对比"
                          onClick={() => editor({ kind: 'versions', quote: q })}
                        >
                          <History />
                        </Icon>
                        <Icon
                          title="编辑报价"
                          onClick={() => editor({ kind: 'quote', quote: q })}
                        >
                          <Pencil />
                        </Icon>
                        <Icon
                          title="删除报价"
                          onClick={async () => {
                            if (await api('deleteQuote', client.id, q.id))
                              await refresh()
                          }}
                        >
                          <Trash2 />
                        </Icon>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

const defaultPlan = (amount = '', title = '') => ({
  id: crypto.randomUUID() as string,
  amount,
  due: '',
  title,
})

type FactoryDraft = {
  id: string
  factory: string
  scope: string
  costCny: string
}

const newFactoryRow = (): FactoryDraft => ({
  id: 'fc-' + Math.random().toString(36).slice(2, 9),
  factory: '',
  scope: '',
  costCny: '',
})

const tryMoney = (x: string) => {
  try {
    return x.trim() ? cents(x) : 0
  } catch {
    return 0
  }
}

export function QuoteEditor({
  quote: q,
  offer,
  initialProject,
  initialCurrency,
}: {
  quote?: Quote
  offer?: Proposal
  initialProject?: string
  initialCurrency?: Currency
}) {
  const { account, refresh, editor, toast } = useDesk()
  const initCur: Currency =
    q?.currency || initialCurrency || offer?.currency || 'CNY'
  const initRate =
    q?.exchangeRate || offer?.exchangeRate || currencyInfo[initCur].defaultRate

  const [autoNumber, setAutoNumber] = useState(!q && !offer?.number)

  const [fields, set] = useState({
    project: q?.project || initialProject || offer?.project || '',
    number:
      q?.number ||
      offer?.number ||
      buildSmartQuoteNumber(account.client, account.quotes, today()),
    salesperson: q?.salesperson || '',
    date: q?.date || offer?.date || today(),
    status: (q?.status || '草稿') as QuoteData['status'],
    currency: initCur,
    exchangeRate: String(initRate),
    paymentTerms: q?.paymentTerms || '',
    amount: q ? (q.amount > 0 ? decimal(q.amount) : '') : offer?.amountYuan || '',
    deal: q?.deal ? decimal(q.deal) : '',
    notes: q?.notes || offer?.notes || '',
    files: q?.files || ([] as string[]),
  })

  const [factoryCosts, setFactoryCosts] = useState<FactoryDraft[]>(() =>
    q?.factoryCosts?.length
      ? q.factoryCosts.map((f) => ({
          id: f.id,
          factory: f.factory,
          scope: f.scope || '',
          costCny: f.costCny > 0 ? decimal(f.costCny) : '',
        }))
      : [],
  )

  const [plans, change] = useState(() => {
    if (q?.plans?.length)
      return q.plans.map((p) => ({
        id: p.id,
        amount: decimal(p.amount),
        due: p.due,
        title: p.title || '',
      }))
    return [defaultPlan()]
  })

  const [busy, setBusy] = useState(false)
  const close = () => editor(null)

  const cur = fields.currency
  const rateNum = Number(fields.exchangeRate) || currencyInfo[cur].defaultRate
  const unitSuffix = cur === 'CNY' ? '元' : cur

  const paidByPlan = new Map<string, number>()
  if (q) {
    for (const r of account.receipts.filter((x) => x.quoteId === q.id)) {
      paidByPlan.set(r.planId, (paidByPlan.get(r.planId) || 0) + r.amount)
    }
  }

  function applyDepositPreset(ratio: number) {
    const dealCents = tryMoney(fields.deal || fields.amount)
    if (dealCents <= 0) {
      toast('请先填写确认成交金额')
      return
    }
    const locked = plans.filter((p) => (paidByPlan.get(p.id) || 0) > 0)
    if (locked.length > 0) {
      toast('已有回款关联的分期不能重置，请使用「改价重算尾款」')
      return
    }
    const first = Math.round(dealCents * ratio)
    const rest = dealCents - first
    const pct = Math.round(ratio * 100)
    change([
      defaultPlan(decimal(first), `首期 ${pct}% 定金`),
      defaultPlan(decimal(rest), `尾款 ${100 - pct}%`),
    ])
  }

  function rebalanceTailToDeal() {
    const dealCents = tryMoney(fields.deal)
    if (dealCents <= 0) {
      toast('请先输入最新的确认成交金额')
      return
    }
    if (plans.length === 1) {
      change([{ ...plans[0], amount: decimal(dealCents) }])
      toast('已同步最新成交金额至应收计划')
      return
    }
    const head = plans.slice(0, -1)
    const tail = plans[plans.length - 1]
    const headSum = sum(head.map((p) => tryMoney(p.amount)))
    const nextTail = dealCents - headSum
    const tailPaid = paidByPlan.get(tail.id) || 0
    if (nextTail >= tailPaid && nextTail > 0) {
      change([...head, { ...tail, amount: decimal(nextTail) }])
      toast('已根据最新成交金额重算最后一期尾款')
    } else {
      applyDepositPreset(0.5)
    }
  }

  const bind = (
    k:
      | 'project'
      | 'salesperson'
      | 'amount'
      | 'notes'
      | 'paymentTerms',
  ) => ({
    value: fields[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set({ ...fields, [k]: e.target.value }),
  })

  function buildPayload(): QuoteData {
    const won = fields.status === '已成交'
    const amountCents =
      fields.status === '草稿' && !fields.amount.trim()
        ? 0
        : cents(fields.amount)
    const normalizedFactories: FactoryCost[] = []
    for (const row of factoryCosts) {
      const name = row.factory.trim()
      const scope = row.scope.trim()
      const rawCost = row.costCny.trim()
      if (!name && !scope && !rawCost) continue
      if (!name) throw Error('请填写工厂名称')
      normalizedFactories.push({
        id: row.id,
        factory: name,
        scope,
        costCny: rawCost ? cents(rawCost) : 0,
      })
    }
    return {
      project: fields.project,
      number: fields.number,
      date: fields.date,
      salesperson: fields.salesperson,
      details: '',
      amount: amountCents,
      status: fields.status,
      deal: won ? cents(fields.deal) : 0,
      notes: fields.notes,
      files: fields.files,
      currency: cur,
      exchangeRate: rateNum,
      paymentTerms: fields.paymentTerms,
      factoryCosts: normalizedFactories,
      plans: won
        ? plans.map((p) => ({
            id: p.id,
            amount: cents(p.amount),
            due: p.due,
            title: p.title,
          }))
        : [],
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const won = fields.status === '已成交'
      const data = buildPayload()
      if (won && data.plans.some((p) => p.amount <= 0))
        throw Error('每期应收须大于 0')
      if (
        won &&
        sum(data.plans.map((p) => p.amount)) !== data.deal &&
        !window.confirm('应收合计与成交金额不同，确认按填写的应收计划计算？')
      )
        return
      await api('saveQuote', account.client.id, data, q?.id, q?.version)
      await refresh()
      toast(q ? '已保存为 V' + (q.version + 1) : '报价已保存')
      close()
    } catch (err) {
      toast(showError(err))
    } finally {
      setBusy(false)
    }
  }

  const planTotal = sum(plans.map((p) => tryMoney(p.amount)))
  const totalFactoryCny = sum(factoryCosts.map((f) => tryMoney(f.costCny)))
  const activeRevCents = tryMoney(
    fields.status === '已成交' ? fields.deal || fields.amount : fields.amount,
  )
  const liveProfit = calcQuoteProfit(
    activeRevCents,
    cur,
    rateNum,
    totalFactoryCny,
  )

  return (
    <Modal
      wide
      title={
        offer
          ? '核对 AI 提取的报价'
          : q
            ? '编辑报价 · V' + q.version
            : '新增报价'
      }
      close={close}
    >
      <form onSubmit={save}>
        <div className="modal-body field-grid">
          {offer && (
            <div className="info-strip full">
              请核对原始文件和金额，确认保存后才会写入报价记录。
            </div>
          )}

          <Field label="项目名称" full>
            <Input
              autoFocus
              required
              maxLength={240}
              {...bind('project')}
              placeholder="输入项目或产品系列名称"
            />
          </Field>

          <Field label="报价编号" hint="客户简称+日期+年度累计序号">
            <div className="amount-entry">
              <Input
                aria-label="报价编号"
                required
                maxLength={240}
                value={fields.number}
                onChange={(e) => {
                  setAutoNumber(false)
                  set({ ...fields, number: e.target.value })
                }}
              />
              <button
                type="button"
                title="按客户简称+日期+年度报价序号自动编号"
                onClick={() => {
                  setAutoNumber(true)
                  set({
                    ...fields,
                    number: buildSmartQuoteNumber(
                      account.client,
                      account.quotes.filter((x) => x.id !== q?.id),
                      fields.date || today(),
                    ),
                  })
                }}
              >
                自动编号
              </button>
            </div>
          </Field>

          <Field label="报价日期">
            <Input
              type="date"
              required
              value={fields.date}
              onChange={(e) => {
                const nextDate = e.target.value
                set({
                  ...fields,
                  date: nextDate,
                  number:
                    autoNumber && nextDate
                      ? buildSmartQuoteNumber(
                          account.client,
                          account.quotes.filter((x) => x.id !== q?.id),
                          nextDate,
                        )
                      : fields.number,
                })
              }}
            />
          </Field>

          <Field label="业务员姓名">
            <Input
              required
              maxLength={240}
              {...bind('salesperson')}
              placeholder="填写跟进业务员"
            />
          </Field>

          <Field label="报价币种">
            <select
              aria-label="报价币种"
              value={fields.currency}
              onChange={(e) => {
                const nextCur = e.target.value as Currency
                set({
                  ...fields,
                  currency: nextCur,
                  exchangeRate: String(currencyInfo[nextCur].defaultRate),
                })
              }}
            >
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {currencyInfo[c].name}
                </option>
              ))}
            </select>
          </Field>

          {cur !== 'CNY' && (
            <Field label={`参考汇率（1 ${cur} ≈ ? CNY）`}>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={fields.exchangeRate}
                onChange={(e) => set({ ...fields, exchangeRate: e.target.value })}
              />
            </Field>
          )}

          <Field
            label={`报价金额（${unitSuffix}）`}
            hint={fields.status === '草稿' ? '草稿可先留空' : undefined}
          >
            <Input
              aria-label={`报价金额（${unitSuffix}）`}
              {...bind('amount')}
              inputMode="decimal"
              required={fields.status !== '草稿'}
              placeholder="0.00"
            />
          </Field>

          <Field label="报价状态">
            <select
              aria-label="报价状态"
              value={fields.status}
              onChange={(e) => {
                const status = e.target.value as QuoteData['status']
                const deal = fields.deal || fields.amount
                if (
                  status === '已成交' &&
                  plans.length === 1 &&
                  !plans[0].amount
                )
                  change([{ ...plans[0], amount: deal }])
                set({
                  ...fields,
                  status,
                  deal: status === '已成交' ? deal : fields.deal,
                })
              }}
            >
              {stages.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>

          {/* Multiple Factory Costs Section */}
          <div className="full factory-costs">
            <div className="line-head wrap">
              <div className="row gap-2">
                <Factory size={16} className="muted" />
                <strong>工厂成本（人民币）</strong>
                <span className="muted text-xs">
                  {factoryCosts.length > 0
                    ? `共 ${factoryCosts.length} 家 · 合计 ${formatMoney(totalFactoryCny, 'CNY')}`
                    : '可按负责工厂分别登记成本'}
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setFactoryCosts((prev) => [...prev, newFactoryRow()])
                }
              >
                <Plus />
                添加工厂
              </Button>
            </div>

            {liveProfit && (
              <div className="factory-profit-bar">
                <span>
                  报价折合人民币{' '}
                  <b>{formatMoney(liveProfit.revenueCny, 'CNY')}</b>
                </span>
                <span>
                  工厂总成本 <b>{formatMoney(totalFactoryCny, 'CNY')}</b>
                </span>
                <span
                  className={
                    liveProfit.profitCny >= 0 ? 'profit-ok' : 'profit-neg'
                  }
                >
                  预估毛利 <b>{formatMoney(liveProfit.profitCny, 'CNY')}</b>（
                  {liveProfit.marginPct}%）
                </span>
              </div>
            )}

            {factoryCosts.length > 0 && (
              <div className="factory-list">
                {factoryCosts.map((row, idx) => (
                  <div key={row.id} className="factory-row">
                    <span className="factory-idx">#{idx + 1}</span>
                    <Field label="工厂名称">
                      <Input
                        placeholder="如 东莞木作厂 / 顺德沙发厂"
                        value={row.factory}
                        onChange={(e) =>
                          setFactoryCosts((prev) =>
                            prev.map((x) =>
                              x.id === row.id
                                ? { ...x, factory: e.target.value }
                                : x,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Field label="负责内容 / 说明">
                      <Input
                        placeholder="如 固装木作 / 活动家具 / 包装"
                        value={row.scope}
                        onChange={(e) =>
                          setFactoryCosts((prev) =>
                            prev.map((x) =>
                              x.id === row.id
                                ? { ...x, scope: e.target.value }
                                : x,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Field label="成本金额（元）">
                      <Input
                        inputMode="decimal"
                        placeholder="0.00"
                        value={row.costCny}
                        onChange={(e) =>
                          setFactoryCosts((prev) =>
                            prev.map((x) =>
                              x.id === row.id
                                ? { ...x, costCny: e.target.value }
                                : x,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Icon
                      title="移除此工厂"
                      onClick={() =>
                        setFactoryCosts((prev) =>
                          prev.filter((x) => x.id !== row.id),
                        )
                      }
                    >
                      <Minus />
                    </Icon>
                  </div>
                ))}
              </div>
            )}
          </div>

          {fields.status === '已成交' && (
            <div className="full plans">
              <div className="row gap-3 wrap items-end">
                <div className="grow">
                  <Field label={`确认成交金额（${unitSuffix}）`}>
                    <Input
                      value={fields.deal}
                      onChange={(e) => {
                        const deal = e.target.value
                        if (
                          plans.length === 1 &&
                          plans[0].amount === fields.deal
                        )
                          change([{ ...plans[0], amount: deal }])
                        set({ ...fields, deal })
                      }}
                      inputMode="decimal"
                      required
                    />
                  </Field>
                </div>
                <div className="row gap-1 pb-1 wrap">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => applyDepositPreset(0.3)}
                  >
                    30%定金+70%尾款
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => applyDepositPreset(0.5)}
                  >
                    50%定金+50%尾款
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={rebalanceTailToDeal}
                  >
                    <Sparkles size={12} />
                    改价重算尾款
                  </Button>
                </div>
              </div>
              <div className="line-head">
                <strong>应收计划</strong>
                <span className="muted">
                  合计 {formatMoney(planTotal, cur)}
                </span>
              </div>
              {plans.map((p, i) => (
                <div key={p.id} className="plan-row plan-row-wide">
                  <span>第 {i + 1} 期</span>
                  <Field label={`确认应收（${unitSuffix}）`}>
                    <Input
                      value={p.amount}
                      required
                      inputMode="decimal"
                      onChange={(e) =>
                        change(
                          plans.map((x) =>
                            x === p ? { ...x, amount: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Field label="期次说明">
                    <Input
                      placeholder="如 50%定金 / 出货尾款"
                      value={p.title}
                      onChange={(e) =>
                        change(
                          plans.map((x) =>
                            x === p ? { ...x, title: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Field label="预计回款日期">
                    <Input
                      type="date"
                      value={p.due}
                      onChange={(e) =>
                        change(
                          plans.map((x) =>
                            x === p ? { ...x, due: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </Field>
                  {plans.length > 1 && (
                    <Icon
                      title="移除此期"
                      disabled={(paidByPlan.get(p.id) || 0) > 0}
                      onClick={() => change(plans.filter((x) => x !== p))}
                    >
                      <Minus />
                    </Icon>
                  )}
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const rest = Math.max(0, tryMoney(fields.deal) - planTotal)
                  change([
                    ...plans,
                    defaultPlan(
                      rest ? decimal(rest) : '',
                      `第 ${plans.length + 1} 期款`,
                    ),
                  ])
                }}
              >
                <Plus />
                添加分期
              </Button>
            </div>
          )}

          <Field label="付款方式说明" full>
            <Input
              {...bind('paymentTerms')}
              placeholder="如：50% 定金安排生产，50% 出货前结清"
            />
          </Field>

          <Field label="备注" full>
            <textarea
              rows={2}
              maxLength={80000}
              {...bind('notes')}
              placeholder="交期要求、材质约定或调价说明…"
            />
          </Field>

          <div className="full">
            <Attachments
              paths={fields.files}
              set={(files) => set({ ...fields, files })}
              folder="报价记录"
            />
          </div>
        </div>
        <Footer
          close={close}
          busy={busy}
          submit={offer ? '确认保存报价' : q ? '保存新版本' : '保存报价'}
        />
      </form>
    </Modal>
  )
}

export function Versions({ quote }: { quote: Quote }) {
  const { account, editor, open } = useDesk()
  const [entries, set] = useState<Quote[]>([])
  const [left, setLeft] = useState(quote.version > 1 ? 1 : 0),
    [right, setRight] = useState(0)
  useEffect(() => {
    api('versions', account.client.id, quote.id).then(set)
  }, [quote.id, account.client.id])
  const a = entries[left],
    b = entries[right]
  const chooser = (value: number, choose: (i: number) => void) => (
    <select value={value} onChange={(e) => choose(Number(e.target.value))}>
      {entries.map((v, i) => (
        <option key={v.version} value={i}>
          V{v.version} · {timeLabel(v.updated)}
        </option>
      ))}
    </select>
  )
  const fmt = (x: Quote, val: number) => formatMoney(val, x.currency || 'CNY')
  const rows: [string, (q: Quote) => string][] = [
    ['编号', (x) => x.number],
    ['报价日期', (x) => x.date],
    ['项目', (x) => x.project],
    ['业务员姓名', (x) => x.salesperson || ''],
    [
      '币种与汇率',
      (x) =>
        `${x.currency || 'CNY'}${x.currency && x.currency !== 'CNY' ? ` · 汇率 ${x.exchangeRate || currencyInfo[x.currency].defaultRate}` : ''}`,
    ],
    [
      '工厂成本',
      (x) => {
        const list = x.factoryCosts || []
        if (!list.length) return ''
        const lines = list.map(
          (f) =>
            `${f.factory}${f.scope ? `（${f.scope}）` : ''}：${formatMoney(f.costCny, 'CNY')}`,
        )
        lines.push(`合计：${formatMoney(factoryTotalCny(list), 'CNY')}`)
        return lines.join('\n')
      },
    ],
    ['报价金额', (x) => fmt(x, x.amount)],
    ['状态', (x) => x.status],
    ['成交金额', (x) => (x.status === '已成交' ? fmt(x, x.deal) : '')],
    [
      '应收计划',
      (x) =>
        x.plans
          .map(
            (p) =>
              fmt(x, p.amount) +
              (p.title ? ` (${p.title})` : '') +
              ' · ' +
              (p.due || '未定'),
          )
          .join('\n'),
    ],
    ['付款方式说明', (x) => x.paymentTerms || ''],
    ['备注', (x) => x.notes],
    ['附件', (x) => x.files.join('\n')],
  ]
  return (
    <Modal wide title="报价版本对比" close={() => editor(null)}>
      <div className="modal-body">
        {a && b && (
          <>
            <div className="row gap-3 compare-select">
              {chooser(left, setLeft)}
              <ArrowRight size={18} />
              {chooser(right, setRight)}
            </div>
            <p className="version-caption">
              {entries.length === 1
                ? '目前只有一个版本，修改报价后会保留历史。'
                : '报价变动 ' +
                  (b.amount >= a.amount ? '+' : '−') +
                  formatMoney(
                    Math.abs(b.amount - a.amount),
                    b.currency || a.currency || 'CNY',
                  ) +
                  '，已突出显示差异字段。'}
            </p>
            <table className="compare">
              <tbody>
                {rows.map(([name, value]) => (
                  <tr
                    key={name}
                    className={value(a) !== value(b) ? 'diff' : ''}
                  >
                    <th>{name}</th>
                    {[a, b].map((x, i) => (
                      <td key={i} className="whitespace-pre-line">
                        {name === '附件' && x.files.length
                          ? x.files.map((path) => (
                              <button
                                key={path}
                                onClick={() => {
                                  editor(null)
                                  open(path)
                                }}
                                className="text-link block"
                              >
                                {path}
                              </button>
                            ))
                          : value(x) || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </Modal>
  )
}

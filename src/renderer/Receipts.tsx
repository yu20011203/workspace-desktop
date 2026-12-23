import { useState } from 'react'
import {
  Plus,
  Wallet,
  Pencil,
  Trash2,
  Paperclip,
  ArrowUpRight,
  CalendarClock,
} from 'lucide-react'
import {
  api,
  Button,
  Icon,
  Modal,
  Field,
  Input,
  Footer,
  Empty,
  Attachments,
  useDesk,
} from './common'
import {
  cents,
  today,
  decimal,
  formatMoney,
  ledger,
  type Currency,
  type Receipt,
} from '../shared/domain'
import type { Proposal } from './lib/generated'

export function Receipts() {
  const {
    account: { client, quotes, receipts },
    editor,
    refresh,
    go,
  } = useDesk()
  const m = ledger(quotes, receipts)
  if (!m.installments.length)
    return (
      <Empty
        title="暂无已成交的报价"
        icon={<Wallet />}
        body="在报价中确认成交金额、形式发票 (PI) 和应收计划后，就可以按客户订单与多张 PI 登记分期回款。"
      >
        <Button variant="outline" onClick={() => go('quotes')}>
          前往报价记录
          <ArrowUpRight />
        </Button>
      </Empty>
    )

  // When all deals share a single currency (e.g. CNY or USD), format metrics in that currency;
  // when multiple currencies coexist, display primary currency in .metrics and show full per-currency cards right below.
  const primaryCur: Currency =
    m.currencies.length === 1 ? m.currencies[0] : 'CNY'
  const primarySummary =
    m.currencies.length === 1
      ? m
      : m.byCurrency[primaryCur] || m.byCurrency[m.currencies[0]] || m
  const activeCur: Currency =
    m.currencies.length === 1
      ? m.currencies[0]
      : (m.byCurrency[primaryCur]?.currency ?? m.currencies[0] ?? 'CNY')

  return (
    <section className="records">
      <div className="line-head">
        <h3>回款进度</h3>
        <Button
          size="sm"
          disabled={!m.left}
          onClick={() => editor({ kind: 'receipt' })}
        >
          <Plus />
          登记回款
        </Button>
      </div>
      <div className="metrics">
        {(
          [
            ['累计成交', primarySummary.deal],
            ['累计回款', primarySummary.paid],
            ['剩余应收', primarySummary.left],
            ['逾期未收', primarySummary.overdue],
          ] as const
        ).map(([k, n], i) => (
          <div key={k}>
            <span>{k}</span>
            <strong className={i === 3 && n ? 'red' : ''}>
              {formatMoney(Number(n), activeCur)}
            </strong>
          </div>
        ))}
      </div>
      {m.currencies.length > 1 && (
        <div className="currency-strip row wrap gap-3 mb-3">
          {m.currencies.map((c) => {
            const sub = m.byCurrency[c]!
            return (
              <span key={c} className="pill-chip">
                {c}：应收 {formatMoney(sub.due, c)} · 已收{' '}
                {formatMoney(sub.paid, c)} · 待收 {formatMoney(sub.left, c)} (
                {sub.progress}%)
              </span>
            )
          })}
        </div>
      )}
      <div className="progress">
        <i style={{ width: primarySummary.progress + '%' }} />
      </div>
      <div className="row spread progress-detail">
        <span>确认应收 {formatMoney(primarySummary.due, activeCur)}</span>
        <span>已回款 {primarySummary.progress}%</span>
      </div>
      <div className="line-head">
        <h3>
          应收计划 <small>{m.installments.length}</small>
        </h3>
      </div>
      <div className="table-wrap">
        <table className="business">
          <thead>
            <tr>
              <th>成交项目 / PO & PI</th>
              <th>预计回款</th>
              <th className="amount">本期应收</th>
              <th className="amount">待回款</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {m.installments.map((p) => (
              <tr key={p.quote.id + p.id}>
                <td>
                  <button
                    className="table-title"
                    title="编辑成交、改价重算尾款与应收计划"
                    onClick={() => editor({ kind: 'quote', quote: p.quote })}
                  >
                    {p.quote.project}
                  </button>
                  <small>
                    {p.quote.number} · 第 {p.index + 1} 期
                    {p.title ? ` (${p.title})` : ''}
                    {(p.piNumber || p.quote.piNumber) &&
                      ` · PI: ${p.piNumber || p.quote.piNumber}`}
                    {p.quote.clientPoNumber &&
                      ` · PO: ${p.quote.clientPoNumber}`}
                  </small>
                </td>
                <td className={p.overdue ? 'red' : ''}>
                  {p.due || '未设置'}
                  {p.overdue && (
                    <small className="red">
                      <CalendarClock size={12} />
                      已逾期
                    </small>
                  )}
                </td>
                <td className="amount">{formatMoney(p.amount, p.currency)}</td>
                <td className="amount">
                  {p.left ? (
                    formatMoney(p.left, p.currency)
                  ) : (
                    <span className="green">已收齐</span>
                  )}
                </td>
                <td className="actions">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!p.left}
                    onClick={() => editor({ kind: 'receipt', plan: p.id })}
                  >
                    登记
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="line-head mt-7">
        <h3>
          到账明细 <small>{receipts.length}</small>
        </h3>
      </div>
      {!receipts.length ? (
        <p className="muted py-4">尚未登记实际回款。</p>
      ) : (
        <div className="table-wrap">
          <table className="business">
            <thead>
              <tr>
                <th>关联成交 / PI & PO</th>
                <th>到账 / 付款日期</th>
                <th>收款账户 / 方式</th>
                <th className="amount">实际回款</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {receipts.map((r) => {
                const p = m.installments.find(
                  (p) => p.id === r.planId && p.quote.id === r.quoteId,
                )!
                const cur = p?.currency || 'CNY'
                const edit = () => editor({ kind: 'receipt', receipt: r })
                const piNo = r.piNumber || p?.piNumber || p?.quote.piNumber
                const poNo = r.poNumber || p?.quote.clientPoNumber
                return (
                  <tr key={r.id}>
                    <td>
                      <button onClick={edit} className="table-title">
                        {p.quote.project}
                      </button>
                      <small>
                        {p.quote.number} · 第 {p.index + 1} 期
                        {piNo ? ` · PI: ${piNo}` : ''}
                        {poNo ? ` · PO: ${poNo}` : ''}{' '}
                        {r.files.length > 0 && <Paperclip size={12} />}
                      </small>
                    </td>
                    <td>
                      <div>{r.date}</div>
                      {r.paidDate && r.paidDate !== r.date && (
                        <small>付款日: {r.paidDate}</small>
                      )}
                    </td>
                    <td>
                      <div>{r.bankAccount || r.method}</div>
                      {r.bankAccount && <small>{r.method}</small>}
                      {r.salesperson && <small>业务员 {r.salesperson}</small>}
                    </td>
                    <td className="amount green">
                      {formatMoney(r.amount, cur)}
                    </td>
                    <td>
                      <div className="row justify-end">
                        <Icon title="编辑回款" onClick={edit}>
                          <Pencil />
                        </Icon>
                        <Icon
                          title="删除回款"
                          onClick={async () => {
                            if (await api('deleteReceipt', client.id, r.id))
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

export function ReceiptEditor({
  receipt: r,
  plan,
  offer,
}: {
  receipt?: Receipt
  plan?: string
  offer?: Proposal
}) {
  const { account, refresh, editor, toast } = useDesk()

  const options = ledger(
    account.quotes,
    account.receipts.filter((x) => x.id !== r?.id),
  ).installments.filter((p) => p.left > 0)

  const preferred =
    options.find((p) => p.id === (plan || r?.planId)) ||
    options.find(
      (p) =>
        (offer?.piNumber &&
          (p.piNumber === offer.piNumber ||
            p.quote.piNumber === offer.piNumber)) ||
        p.quote.number === offer?.number,
    ) ||
    (offer ? undefined : options[0])

  const [which, choose] = useState(preferred?.id || '')
  const selected = options.find((p) => p.id === which)
  const cur: Currency = selected?.currency || 'CNY'
  const unitSuffix = cur === 'CNY' ? '元' : cur

  const [amount, amountSet] = useState(
    r ? decimal(r.amount) : offer?.amountYuan || '',
  )
  const [date, dateSet] = useState(r?.date || offer?.date || today())
  const [paidDate, paidDateSet] = useState(r?.paidDate || offer?.paidDate || '')
  const [piNumber, piSet] = useState(
    r?.piNumber ||
      offer?.piNumber ||
      preferred?.piNumber ||
      preferred?.quote.piNumber ||
      '',
  )
  const [poNumber, poSet] = useState(
    r?.poNumber || offer?.poNumber || preferred?.quote.clientPoNumber || '',
  )
  const [bankAccount, bankSet] = useState(
    r?.bankAccount || offer?.bankAccount || '',
  )
  const [method, methodSet] = useState(
    r?.method || offer?.method || 'T/T 银行电汇',
  )
  const [notes, notesSet] = useState(r?.notes || offer?.notes || '')
  const [salesperson, setSalesperson] = useState(
    r ? r.salesperson || '' : preferred?.quote.salesperson || '',
  )
  const [files, filesSet] = useState<string[]>(r?.files || [])
  const [busy, setBusy] = useState(false)
  const close = () => editor(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!selected || busy) return
    setBusy(true)
    try {
      const paid = cents(amount)
      if (!paid) throw Error('实际回款金额必须大于 0')
      await api(
        'saveReceipt',
        account.client.id,
        {
          quoteId: selected.quote.id,
          planId: selected.id,
          amount: paid,
          date,
          paidDate,
          piNumber,
          poNumber,
          bankAccount,
          method,
          salesperson,
          notes,
          files,
        },
        r?.id,
      )
      await refresh()
      toast('已保存回款记录')
      close()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      wide
      title={offer ? '核对 AI 提取的回款' : r ? '编辑回款' : '登记回款'}
      close={close}
    >
      {!options.length ? (
        <div className="modal-body">
          当前没有待收款的成交记录。请先确认报价及应收计划。
        </div>
      ) : (
        <form onSubmit={save}>
          <div className="modal-body field-grid">
            {offer && (
              <div className="info-strip full">
                请核对凭证、PI/PO 号、金额和期次，确认保存后才会计入回款。
              </div>
            )}
            <Field label="关联成交与期次" full>
              <select
                required
                value={which}
                onChange={(e) => {
                  const nextId = e.target.value
                  choose(nextId)
                  const p = options.find((x) => x.id === nextId)
                  if (p) {
                    piSet(p.piNumber || p.quote.piNumber || '')
                    poSet(p.quote.clientPoNumber || '')
                    if (
                      !r &&
                      (!salesperson ||
                        salesperson === (selected?.quote.salesperson || ''))
                    )
                      setSalesperson(p.quote.salesperson || '')
                  }
                }}
              >
                <option disabled value="">
                  请选择成交记录
                </option>
                {options.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.quote.number} · {p.quote.project} · 第 {p.index + 1} 期
                    {p.piNumber ? ` (${p.piNumber})` : ''} [{p.currency}]
                  </option>
                ))}
              </select>
            </Field>
            {selected && (
              <div className="info-strip full row spread">
                <span>
                  本期应收 {formatMoney(selected.amount, cur)}　剩余{' '}
                  {formatMoney(selected.left, cur)}　预计{' '}
                  {selected.due || '未设置'}
                </span>
                <button
                  type="button"
                  className="text-link text-xs"
                  onClick={() =>
                    editor({ kind: 'quote', quote: selected.quote })
                  }
                >
                  订单改价？去调整应收尾款
                </button>
              </div>
            )}
            <Field label={`实际回款金额（${unitSuffix}）`}>
              <div className="amount-entry">
                <Input
                  aria-label={`实际回款金额（${unitSuffix}）`}
                  required
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => amountSet(e.target.value)}
                />
                {selected && (
                  <button
                    type="button"
                    onClick={() => amountSet(decimal(selected.left))}
                  >
                    全额
                  </button>
                )}
              </div>
            </Field>
            <Field label="回款日期" hint="银行实际到账日">
              <Input
                aria-label="回款日期"
                type="date"
                value={date}
                required
                onChange={(e) => dateSet(e.target.value)}
              />
            </Field>
            <Field label="业务员姓名">
              <Input
                required={!r}
                maxLength={240}
                value={salesperson}
                onChange={(e) => setSalesperson(e.target.value)}
              />
            </Field>
            <Field label="形式发票号 (PI#)">
              <Input
                placeholder="如 PI-CREDO1222-001"
                value={piNumber}
                onChange={(e) => piSet(e.target.value)}
              />
            </Field>
            <Field label="客户订单号 (PO#)">
              <Input
                placeholder="关联客户 PO 编号"
                value={poNumber}
                onChange={(e) => poSet(e.target.value)}
              />
            </Field>
            <Field label="收款银行账户">
              <Input
                placeholder="如 HSBC USD 账户 / 中国银行账户"
                value={bankAccount}
                onChange={(e) => bankSet(e.target.value)}
              />
            </Field>
            <Field label="客户水单付款日（可选）">
              <Input
                type="date"
                value={paidDate}
                onChange={(e) => paidDateSet(e.target.value)}
              />
            </Field>
            <Field label="回款方式" full>
              <Input
                list="pay-method"
                value={method}
                required
                onChange={(e) => methodSet(e.target.value)}
              />
              <datalist id="pay-method">
                {[
                  'T/T 银行电汇',
                  '银行转账',
                  '信用证 L/C',
                  'PayPal',
                  '微信支付',
                  '支付宝',
                  '现金',
                  '其他',
                ].map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </Field>
            <Field label="回款备注" full>
              <textarea
                value={notes}
                rows={2}
                onChange={(e) => notesSet(e.target.value)}
                placeholder="填写水单流水号、扣减银行手续费说明或付款人…"
              />
            </Field>
            <div className="full">
              <Attachments paths={files} set={filesSet} folder="回款记录" />
            </div>
          </div>
          <Footer
            close={close}
            busy={busy}
            submit={offer ? '确认保存回款' : '保存回款'}
          />
        </form>
      )}
    </Modal>
  )
}

import { useEffect, useState } from 'react'
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileCheck2,
  FilePlus2,
  FolderOpen,
  Paperclip,
  Plus,
  RefreshCw,
  TrendingUp,
  UsersRound,
  Wallet,
} from 'lucide-react'
import {
  api,
  Badge,
  Button,
  FileGlyph,
  Icon,
  showError,
  type Page,
} from './common'
import { CodexGlyph } from './Chat'
import {
  formatMoney,
  type Client,
  type Currency,
  type DashboardCurrencyMetric,
  type DashboardData,
  type Quote,
} from '../shared/domain'

function greetingLabel() {
  const h = new Date().getHours()
  if (h < 9) return '早上好'
  if (h < 12) return '上午好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
}

function dateDisplay() {
  return new Date().toLocaleDateString('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  })
}

function relativeTime(ts: number) {
  const diff = Date.now() - ts
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return `${mins} 分钟前`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  return new Date(ts).toLocaleDateString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
  })
}

function formatMultiCurrency(
  byCurrency: Record<string, DashboardCurrencyMetric>,
  field: keyof DashboardCurrencyMetric,
) {
  const entries = Object.entries(byCurrency)
    .map(([cur, m]) => [cur as Currency, m[field]] as const)
    .filter(([, amount]) => amount > 0)
  if (!entries.length) return ['¥0.00']
  return entries.map(([cur, amount]) => formatMoney(amount, cur))
}

function stageBadgeTone(status: Quote['status']) {
  if (status === '已成交') return 'green'
  if (status === '洽谈中' || status === '已发送') return 'amber'
  return ''
}

function ClientAvatar({ name }: { name: string }) {
  let hash = 0
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) % 6
  return <span className={'avatar hue' + hash}>{[...name.trim()][0] || '客'}</span>
}

export default function Dashboard({
  clients,
  refreshTick,
  onCreateClient,
  onOpenCodex,
  onOpenClient,
  onQuickAction,
  onOpenFile,
  onSendFileToCodex,
  toast,
}: {
  clients: Client[]
  refreshTick: number
  onCreateClient: () => void
  onOpenCodex: () => void
  onOpenClient: (cid: string, page?: Page) => void
  onQuickAction: (
    kind: 'quote' | 'receipt',
    cid?: string,
    planId?: string,
  ) => void
  onOpenFile: (cid: string, path: string) => void
  onSendFileToCodex: (cid: string, path: string) => void
  toast: (msg: string) => void
}) {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [alertTab, setAlertTab] = useState<'all' | 'money' | 'quotes'>('all')
  const [stageFilter, setStageFilter] = useState<'全部' | Quote['status']>(
    '全部',
  )

  const load = async () => {
    setLoading(true)
    try {
      setData(await api('dashboard'))
    } catch (e) {
      toast(showError(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [refreshTick, clients.length])

  const summary = data?.summary
  const byCur = summary?.byCurrency || {}
  const activeAmounts = formatMultiCurrency(byCur, 'activeQuote')
  const dealAmounts = formatMultiCurrency(byCur, 'deal')
  const leftAmounts = formatMultiCurrency(byCur, 'left')
  const overdueAmounts = formatMultiCurrency(byCur, 'overdue')
  const hasOverdue = Object.values(byCur).some((m) => m.overdue > 0)

  const totalDueSum = Object.values(byCur).reduce((s, m) => s + m.due, 0)
  const totalPaidSum = Object.values(byCur).reduce((s, m) => s + m.paid, 0)
  const collectRate =
    totalDueSum > 0 ? Math.min(100, Math.round((100 * totalPaidSum) / totalDueSum)) : 0

  const overdueList = data?.overdue || []
  const upcomingList = data?.upcoming || []
  const staleList = data?.staleQuotes || []
  const draftList = data?.draftQuotes || []

  const moneyAlertsCount = overdueList.length + upcomingList.length
  const quoteAlertsCount = staleList.length + draftList.length
  const totalAlertsCount = moneyAlertsCount + quoteAlertsCount

  const visiblePipeline = (data?.pipeline || []).filter(
    (item) => stageFilter === '全部' || item.status === stageFilter,
  )

  const activeClientCount = summary?.totalClients ?? clients.filter((c) => !c.archived).length

  return (
    <div className="dashboard scroll">
      <div className="dash-inner">
        {/* 1. Hero Greeting & Quick Actions */}
        <header className="dash-hero">
          <div className="dash-greeting">
            <span className="dash-date">{dateDisplay()}</span>
            <h1>{greetingLabel()}</h1>
            <p>
              {activeClientCount > 0
                ? `当前管理 ${activeClientCount} 位活跃客户，${summary?.activeQuoteCount || 0} 笔进行中报价${hasOverdue ? `，有 ${overdueList.length} 笔逾期回款待跟进` : '，回款节奏平稳'}。`
                : '从新建第一位客户开始，或直接打开 Codex 上传文件处理。'}
            </p>
          </div>
          <div className="dash-actions">
            <Button onClick={onOpenCodex}>
              <CodexGlyph size={15} />
              打开 Codex
            </Button>
            {activeClientCount > 0 && (
              <>
                <Button
                  variant="outline"
                  onClick={() => onQuickAction('quote')}
                >
                  <FilePlus2 />
                  新建报价
                </Button>
                <Button
                  variant="outline"
                  onClick={() => onQuickAction('receipt')}
                >
                  <Wallet />
                  登记回款
                </Button>
              </>
            )}
            <Button variant="outline" onClick={onCreateClient}>
              <Plus />
              新建客户
            </Button>
            <Icon
              title="刷新主页数据"
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw size={15} />
            </Icon>
          </div>
        </header>

        {/* Empty Onboarding Card when 0 clients */}
        {!loading && activeClientCount === 0 ? (
          <section className="dash-empty-hero first-client">
            <div className="dash-empty-card">
              <div className="dash-empty-icon">
                <UsersRound size={26} />
              </div>
              <h2>欢迎使用 Workspace</h2>
              <p>
                在这里集中管理你的客户档案、多币种报价单、分期回款与客户资料，或直接使用内置的 Codex 上传处理表格与文档。
              </p>
              <div className="row gap-3 justify-center mt-5">
                <Button onClick={onCreateClient}>
                  <Plus />
                  新建客户
                </Button>
                <Button variant="outline" onClick={onOpenCodex}>
                  <CodexGlyph size={15} />
                  先用 Codex 处理文件
                </Button>
              </div>
            </div>
          </section>
        ) : (
          <>
            {/* 2. KPI Summary Cards */}
            <section className="dash-kpis">
              <div className="dash-kpi">
                <div className="dash-kpi-head">
                  <span>进行中报价</span>
                  <FileCheck2 size={15} />
                </div>
                <div className="dash-kpi-values">
                  {activeAmounts.map((v, idx) => (
                    <strong key={idx} className={idx > 0 ? 'sub-val' : ''}>
                      {v}
                    </strong>
                  ))}
                </div>
                <small>{summary?.activeQuoteCount || 0} 笔跟进中（草稿 / 已发送 / 洽谈中）</small>
              </div>

              <div className="dash-kpi">
                <div className="dash-kpi-head">
                  <span>已成交总额</span>
                  <TrendingUp size={15} />
                </div>
                <div className="dash-kpi-values">
                  {dealAmounts.map((v, idx) => (
                    <strong key={idx} className={idx > 0 ? 'sub-val' : ''}>
                      {v}
                    </strong>
                  ))}
                </div>
                <small>累计 {summary?.dealQuoteCount || 0} 笔成交订单</small>
              </div>

              <div className="dash-kpi">
                <div className="dash-kpi-head">
                  <span>待收尾款</span>
                  <Wallet size={15} />
                </div>
                <div className="dash-kpi-values">
                  {leftAmounts.map((v, idx) => (
                    <strong key={idx} className={idx > 0 ? 'sub-val' : ''}>
                      {v}
                    </strong>
                  ))}
                </div>
                <div className="dash-mini-progress">
                  <div className="dash-mini-track">
                    <i style={{ width: collectRate + '%' }} />
                  </div>
                  <small>回款进度 {collectRate}%</small>
                </div>
              </div>

              <div className={'dash-kpi ' + (hasOverdue ? 'is-alert' : '')}>
                <div className="dash-kpi-head">
                  <span>逾期未收</span>
                  <AlertCircle size={15} />
                </div>
                <div className="dash-kpi-values">
                  {hasOverdue ? (
                    overdueAmounts.map((v, idx) => (
                      <strong key={idx} className={idx > 0 ? 'sub-val' : ''}>
                        {v}
                      </strong>
                    ))
                  ) : (
                    <strong className="ok-val">暂无逾期</strong>
                  )}
                </div>
                <small>
                  {hasOverdue
                    ? `${overdueList.length} 期已超预计回款日，建议优先催收`
                    : upcomingList.length > 0
                      ? `未来 7 天有 ${upcomingList.length} 期将到期`
                      : '所有分期回款均在计划内'}
                </small>
              </div>
            </section>

            {/* 3. Actionable Focus / Today's Alerts */}
            <section className="dash-section">
              <div className="dash-section-head">
                <div className="row gap-2">
                  <h2>待处理与跟进提醒</h2>
                  {totalAlertsCount > 0 && (
                    <span className="dash-pill-count">{totalAlertsCount}</span>
                  )}
                </div>
                <div className="dash-tabs">
                  {(
                    [
                      ['all', `全部 (${totalAlertsCount})`],
                      ['money', `回款提醒 (${moneyAlertsCount})`],
                      ['quotes', `报价跟进 (${quoteAlertsCount})`],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      className={alertTab === k ? 'active' : ''}
                      onClick={() => setAlertTab(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="dash-card">
                {totalAlertsCount === 0 ? (
                  <div className="dash-calm">
                    <CheckCircle2 size={18} />
                    <span>今天没有逾期回款或久未推进的报价，工作节奏很稳。</span>
                  </div>
                ) : (
                  <div className="dash-alert-list">
                    {(alertTab === 'all' || alertTab === 'money') &&
                      overdueList.map((item) => (
                        <div
                          key={'ov-' + item.planId}
                          className="dash-alert-row is-urgent"
                        >
                          <span className="dash-dot urgent" />
                          <div className="dash-alert-main">
                            <div className="row gap-2">
                              <strong>{item.clientName}</strong>
                              <span className="dash-tag urgent">
                                逾期 {Math.abs(item.daysDiff)} 天
                              </span>
                              <span className="muted text-xs truncate">
                                {item.project} · {item.piNumber || item.quoteNumber}
                                {item.title ? ` (${item.title})` : ''}
                              </span>
                            </div>
                            <small>
                              预计回款日 {item.due} · 待收{' '}
                              <b>{formatMoney(item.left, item.currency)}</b>
                            </small>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              onQuickAction('receipt', item.clientId, item.planId)
                            }
                          >
                            登记回款
                          </Button>
                        </div>
                      ))}

                    {(alertTab === 'all' || alertTab === 'money') &&
                      upcomingList.map((item) => (
                        <div key={'up-' + item.planId} className="dash-alert-row">
                          <span className="dash-dot warn" />
                          <div className="dash-alert-main">
                            <div className="row gap-2">
                              <strong>{item.clientName}</strong>
                              <span className="dash-tag warn">
                                {item.daysDiff === 0
                                  ? '今天到期'
                                  : `${item.daysDiff} 天后到期`}
                              </span>
                              <span className="muted text-xs truncate">
                                {item.project} · {item.piNumber || item.quoteNumber}
                                {item.title ? ` (${item.title})` : ''}
                              </span>
                            </div>
                            <small>
                              预计回款日 {item.due} · 待收{' '}
                              <b>{formatMoney(item.left, item.currency)}</b>
                            </small>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              onQuickAction('receipt', item.clientId, item.planId)
                            }
                          >
                            登记回款
                          </Button>
                        </div>
                      ))}

                    {(alertTab === 'all' || alertTab === 'quotes') &&
                      staleList.map((q) => (
                        <div key={'st-' + q.quoteId} className="dash-alert-row">
                          <span className="dash-dot info" />
                          <div className="dash-alert-main">
                            <div className="row gap-2">
                              <strong>{q.clientName}</strong>
                              <span className="dash-tag">
                                {q.status} · {q.idleDays} 天未更新
                              </span>
                              <span className="muted text-xs truncate">
                                {q.project} · {q.quoteNumber}
                              </span>
                            </div>
                            <small>
                              报价金额{' '}
                              {q.amount > 0
                                ? formatMoney(q.amount, q.currency)
                                : `${q.currency} 待补金额`}
                            </small>
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => onOpenClient(q.clientId, 'quotes')}
                          >
                            去跟进
                            <ArrowRight size={14} />
                          </Button>
                        </div>
                      ))}

                    {(alertTab === 'all' || alertTab === 'quotes') &&
                      draftList.map((q) => (
                        <div key={'dr-' + q.quoteId} className="dash-alert-row">
                          <span className="dash-dot muted" />
                          <div className="dash-alert-main">
                            <div className="row gap-2">
                              <strong>{q.clientName}</strong>
                              <span className="dash-tag">报价草稿</span>
                              <span className="muted text-xs truncate">
                                {q.project} · {q.quoteNumber}
                              </span>
                            </div>
                            <small>
                              更新于 {relativeTime(q.updated)} ·{' '}
                              {q.amount > 0
                                ? formatMoney(q.amount, q.currency)
                                : '尚未补录报价金额'}
                            </small>
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => onOpenClient(q.clientId, 'quotes')}
                          >
                            完善报价
                            <ArrowRight size={14} />
                          </Button>
                        </div>
                      ))}

                    {((alertTab === 'money' && moneyAlertsCount === 0) ||
                      (alertTab === 'quotes' && quoteAlertsCount === 0)) && (
                      <div className="dash-calm">
                        <CalendarClock size={16} />
                        <span>此分类暂无待处理事项。</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* 4. Active Quotes & Projects Pipeline */}
            <section className="dash-section">
              <div className="dash-section-head">
                <h2>进行中的报价与项目</h2>
                <div className="dash-tabs">
                  {(['全部', '草稿', '已发送', '洽谈中', '已成交'] as const).map(
                    (st) => (
                      <button
                        key={st}
                        type="button"
                        className={stageFilter === st ? 'active' : ''}
                        onClick={() => setStageFilter(st)}
                      >
                        {st}
                      </button>
                    ),
                  )}
                </div>
              </div>

              <div className="dash-card dash-table-card">
                {visiblePipeline.length === 0 ? (
                  <div className="dash-calm">
                    <FileCheck2 size={16} />
                    <span>当前筛选下暂无报价记录。</span>
                  </div>
                ) : (
                  <table className="dash-table">
                    <thead>
                      <tr>
                        <th>客户与项目</th>
                        <th>报价编号</th>
                        <th>阶段</th>
                        <th className="num">金额</th>
                        <th>回款进度</th>
                        <th className="num">最近更新</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePipeline.map((row) => (
                        <tr
                          key={row.quoteId}
                          onClick={() => onOpenClient(row.clientId, 'quotes')}
                        >
                          <td>
                            <div className="dash-cell-primary">
                              <strong>{row.project}</strong>
                              <small>{row.clientName}</small>
                            </div>
                          </td>
                          <td className="mono">{row.quoteNumber}</td>
                          <td>
                            <Badge className={stageBadgeTone(row.status)}>
                              {row.status}
                            </Badge>
                          </td>
                          <td className="num">
                            <strong>
                              {row.status === '已成交'
                                ? formatMoney(row.deal, row.currency)
                                : row.amount > 0
                                  ? formatMoney(row.amount, row.currency)
                                  : `${row.currency} · 待补`}
                            </strong>
                          </td>
                          <td>
                            {row.status === '已成交' ? (
                              <div className="dash-inline-prog">
                                <div className="dash-mini-track">
                                  <i style={{ width: row.progress + '%' }} />
                                </div>
                                <span>{row.progress}%</span>
                              </div>
                            ) : (
                              <span className="muted text-xs">—</span>
                            )}
                          </td>
                          <td className="num muted text-xs">
                            {relativeTime(row.updated)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>

            {/* 5. Recent Clients & Recent Files */}
            <section className="dash-bottom">
              <div className="dash-col">
                <div className="dash-section-head">
                  <h2>最近活跃客户</h2>
                </div>
                <div className="dash-client-grid">
                  {(data?.recentClients || []).map((c) => {
                    const leftList = Object.entries(c.pendingLeft)
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className="dash-client-card"
                        onClick={() => onOpenClient(c.id, 'profile')}
                      >
                        <div className="row gap-2.5 w-full">
                          <ClientAvatar name={c.name} />
                          <div className="grow min-w-0 text-left">
                            <div className="truncate font-semibold text-[13.5px]">
                              {c.name}
                            </div>
                            <small className="muted block truncate">
                              {[c.code, c.category].filter(Boolean).join(' · ') ||
                                '客户工作区'}
                            </small>
                          </div>
                          <ChevronRight size={15} className="muted" />
                        </div>
                        <div className="dash-client-meta">
                          <span>进行中 {c.activeQuotes} 单</span>
                          <span>
                            {leftList.length > 0
                              ? `待收 ${formatMoney(leftList[0][1], leftList[0][0] as Currency)}`
                              : relativeTime(c.updated)}
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="dash-col">
                <div className="dash-section-head">
                  <h2>最近文件</h2>
                </div>
                <div className="dash-card dash-file-card">
                  {!(data?.recentFiles || []).length ? (
                    <div className="dash-calm">
                      <FolderOpen size={16} />
                      <span>暂无客户文件，可在客户目录或 Codex 中上传。</span>
                    </div>
                  ) : (
                    (data?.recentFiles || []).map((f) => (
                      <div
                        key={f.clientId + ':' + f.path}
                        className="dash-file-row"
                      >
                        <button
                          type="button"
                          className="dash-file-open"
                          onClick={() => onOpenFile(f.clientId, f.path)}
                        >
                          <FileGlyph name={f.name} size={17} />
                          <div className="grow min-w-0 text-left">
                            <div className="truncate font-medium text-[13px]">
                              {f.name}
                            </div>
                            <small className="muted flex items-center gap-1.5">
                              <span className="truncate">{f.clientName}</span>
                              <span>·</span>
                              <Clock size={11} />
                              <span>{relativeTime(f.modified)}</span>
                            </small>
                          </div>
                        </button>
                        <Icon
                          title="发送到 Codex 处理"
                          onClick={() => onSendFileToCodex(f.clientId, f.path)}
                        >
                          <Paperclip size={14} />
                        </Icon>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}

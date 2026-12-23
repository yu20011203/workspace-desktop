import { useState } from 'react'
import {
  ArchiveRestore,
  DatabaseBackup,
  RefreshCw,
  Sun,
  Moon,
  Monitor,
  FolderOpen,
} from 'lucide-react'
import { api, Modal, StateDot, Icon, Button, Field, Input } from './common'
import type {
  Settings as Config,
  CodexState,
  ReasoningLevel,
} from '../shared/domain'

export default function Settings({
  close,
  state,
  settings,
  apply,
  retest,
  flush,
}: {
  close: () => void
  state: CodexState | null
  settings: Config
  apply: (v: Config) => void
  retest: () => void
  flush: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false),
    [path, last] = useState('')
  const [customModel, setCustomModel] = useState(settings.aiModel || '')

  const pref = async (theme: Config['theme'], enabled = settings.access) =>
    apply(await api('preferences', theme, enabled))

  const saveAi = async (
    model = customModel,
    effort: ReasoningLevel = settings.aiEffort || 'low',
  ) => {
    const next = await api('aiConfig', model, effort)
    setCustomModel(next.aiModel || '')
    apply(next)
  }

  const codex = async (auto: boolean) => {
    apply(await api('chooseCodex', auto))
    retest()
  }
  async function run(op: 'root' | 'backup' | 'restore') {
    setBusy(true)
    try {
      await flush()
      await new Promise((r) => setTimeout(r, 60))
      const value = await api(op)
      if (op === 'backup') last(value)
    } finally {
      setBusy(false)
    }
  }
  const models = state?.models || []

  return (
    <Modal
      title="系统设置"
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="modal-body preferences scroll">
        <section>
          <h4>外观主题</h4>
          <div className="theme-picker">
            {(
              [
                ['light', Sun, '浅色'],
                ['dark', Moon, '深色'],
                ['system', Monitor, '跟随系统'],
              ] as const
            ).map(([v, Glyph, name]) => (
              <button
                key={v}
                className={v === settings.theme ? 'chosen' : ''}
                onClick={() => pref(v)}
              >
                <Glyph size={16} />
                {name}
              </button>
            ))}
          </div>
        </section>

        <section>
          <div className="line-head">
            <h4>本地数据目录</h4>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run('root')}
            >
              <FolderOpen />
              更改目录
            </Button>
          </div>
          <code>{settings.root}</code>
          <p>
            选择空目录会复制当前数据，也可打开已有的 Workspace
            数据目录。请使用未启用云同步的本地文件夹。
          </p>
        </section>

        <section>
          <div className="line-head">
            <h4>Codex 连接与额度策略</h4>
            <div className="row gap-2">
              <StateDot state={state} />
              <span className="truncate">
                {state?.ok ? state.label : state ? '未连接' : '检测中…'}
              </span>
              <Icon title="重新检测" disabled={!state} onClick={retest}>
                <RefreshCw />
              </Icon>
            </div>
          </div>
          {state && !state.ok && <p className="red">{state.label}</p>}
          <code>
            {settings.codex || state?.path || '自动查找本机 Codex CLI'}
          </code>
          <div className="row gap-2 mt-3">
            <Button variant="outline" size="sm" onClick={() => codex(false)}>
              选择程序
            </Button>
            <Button size="sm" variant="ghost" onClick={() => codex(true)}>
              自动检测
            </Button>
          </div>

          <div className="field-grid mt-4">
            <Field
              label="默认模型"
              hint="日常翻译与提取建议选轻量模型节省 5 小时额度"
            >
              {models.length > 0 ? (
                <select
                  value={customModel}
                  onChange={(e) => {
                    setCustomModel(e.target.value)
                    void saveAi(e.target.value, settings.aiEffort || 'low')
                  }}
                >
                  <option value="">
                    跟随 Codex 默认 ({state?.defaultModel || '自动'})
                  </option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  placeholder="留空使用 Codex 默认模型，或输入模型 ID"
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  onBlur={() =>
                    void saveAi(customModel, settings.aiEffort || 'low')
                  }
                />
              )}
            </Field>
            <Field label="默认推理强度（省额度档位）">
              <select
                value={settings.aiEffort || 'low'}
                onChange={(e) =>
                  void saveAi(customModel, e.target.value as ReasoningLevel)
                }
              >
                <option value="low">轻量省额度 (Low · 适合翻译/常规问答)</option>
                <option value="medium">标准均衡 (Medium · 适合译表/生成)</option>
                <option value="high">深度核对 (High · 适合多表纠错/图文核查)</option>
              </select>
            </Field>
          </div>

          <label className="row spread mt-4">
            <div>
              <strong>允许对话引用所选文件</strong>
              <p>关闭后仅可发送文字与勾选的本地业务记录。</p>
            </div>
            <input
              type="checkbox"
              checked={settings.access}
              onChange={(e) => pref(settings.theme, e.target.checked)}
            />
          </label>
        </section>

        <section>
          <h4>备份与恢复</h4>
          <p>
            完整复制数据库、全部客户附件与偏好配置，并生成 SHA-256 校验清单。
          </p>
          <div className="row gap-2 mt-3">
            <Button size="sm" disabled={busy} onClick={() => run('backup')}>
              <DatabaseBackup />
              立即备份
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run('restore')}
            >
              <ArchiveRestore />
              恢复备份
            </Button>
          </div>
          {path && <p className="green mt-2">备份完成：{path}</p>}
        </section>
      </div>
    </Modal>
  )
}

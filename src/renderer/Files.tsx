import { useEffect, useState } from 'react'
import {
  Pencil,
  FolderPlus,
  FilePlus,
  FolderInput,
  Copy,
  Trash2,
  ArrowUpRight,
  Upload,
  FolderOpen,
  Paperclip,
  ChevronRight,
  Ellipsis,
  Files as Layers,
  FolderTree,
  CopyCheck,
} from 'lucide-react'
import {
  isSub,
  projectSubfolders,
  type DuplicateGroup,
  type FileItem,
} from '../shared/domain'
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
  FileGlyph,
  useDesk,
  timeLabel,
} from './common'

const size = (bytes: number) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + ' KB'
      : (bytes / 1048576).toFixed(1) + ' MB'

type Op = '新建文件夹' | '新建文本' | '重命名' | '移动到' | '复制到'

export default function Files({
  dir,
  setDir,
}: {
  dir: string
  setDir: (path: string) => void
}) {
  const {
    account: { client },
    open,
    filesTick,
    changed,
    toast,
    settings,
    attach,
    dirtyPaths,
    saveProfile,
    flush,
  } = useDesk()
  const cid = client.id
  const [items, setItems] = useState<FileItem[]>([])
  const [projectFolders, setProjectFolders] = useState<string[]>([])
  const [action, setAction] = useState<Op>(),
    [entry, select] = useState<FileItem>()
  const [name, rename] = useState(''),
    [folder, choose] = useState(''),
    [folders, options] = useState<string[]>([])
  const [menu, toggle] = useState<{ x: number; y: number; item: FileItem }>()
  const [drag, hover] = useState(false)

  const [projectModal, setProjectModal] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [dupModal, setDupModal] = useState(false)
  const [dups, setDups] = useState<DuplicateGroup[]>([])
  const [dupSelected, setDupSelected] = useState<string[]>([])
  const [dupBusy, setDupBusy] = useState(false)

  useEffect(() => {
    let active = true
    api('list', cid, dir)
      .then((fs) => {
        if (active) setItems(fs)
      })
      .catch((e) => {
        if (dir) setDir('')
        else toast(String(e))
      })
    api('list', cid, '项目归档')
      .then((list) => {
        if (active)
          setProjectFolders(list.filter((x) => x.dir).map((x) => x.name))
      })
      .catch(() => {
        if (active) setProjectFolders([])
      })
    return () => {
      active = false
    }
  }, [dir, cid, filesTick])

  useEffect(() => {
    const dismiss = () => toggle(undefined)
    document.addEventListener('click', dismiss)
    document.addEventListener('scroll', dismiss, true)
    return () => {
      document.removeEventListener('click', dismiss)
      document.removeEventListener('scroll', dismiss, true)
    }
  }, [])

  const start = async (mode: Op, f?: FileItem) => {
    if (f && dirtyPaths.some((p) => isSub(p, f.path)))
      throw Error('请先保存打开的文件，再操作文件或所在目录')
    select(f)
    rename(f?.name || (mode === '新建文本' ? '未命名.md' : ''))
    choose(dir)
    if (mode === '移动到' || mode === '复制到')
      options(
        (await api('folders', cid)).filter((d) => !f || !isSub(d, f.path)),
      )
    setAction(mode)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!entry) {
      const path = await api('create', cid, dir, name, action === '新建文件夹')
      changed()
      if (action === '新建文本') open(path)
    } else {
      const copy = action === '复制到'
      const next = await api('move', cid, entry.path, folder, name, copy)
      changed(copy ? undefined : entry.path, next)
      toast('已' + (copy ? '复制' : '更新') + '至 ' + next)
    }
    setAction(undefined)
  }

  async function add(files?: File[]) {
    const paths = files
      ? await window.workspace.drop(cid, dir, files)
      : await api('import', cid, dir)
    if (paths.length) {
      changed()
      toast('已导入 ' + paths.length + ' 个文件')
    }
  }

  async function createProject(e: React.FormEvent) {
    e.preventDefault()
    if (!newProjectName.trim()) return
    const createdDir = await api('createProjectDirs', cid, newProjectName.trim())
    const nextProjects = Array.from(
      new Set([...(client.projects || []), newProjectName.trim()]),
    )
    saveProfile({ ...client, projects: nextProjects })
    await flush()
    changed()
    setProjectModal(false)
    setNewProjectName('')
    setDir(createdDir)
    toast('已创建项目标准内外归档目录：' + createdDir)
  }

  async function openDuplicates() {
    setDupBusy(true)
    setDupModal(true)
    try {
      const groups = await api('scanDuplicates', cid)
      setDups(groups)
      const preselected: string[] = []
      for (const g of groups) {
        for (const f of g.files.slice(1)) {
          if (!f.referenced) preselected.push(f.path)
        }
      }
      setDupSelected(preselected)
    } finally {
      setDupBusy(false)
    }
  }

  async function cleanSelectedDups() {
    if (!dupSelected.length) return
    setDupBusy(true)
    try {
      const count = await api('cleanDuplicates', cid, dupSelected)
      if (count > 0) {
        changed()
        toast(`已将 ${count} 个重复文件移入回收站`)
        const remaining = await api('scanDuplicates', cid)
        setDups(remaining)
        setDupSelected([])
      }
    } finally {
      setDupBusy(false)
    }
  }

  function show(e: React.MouseEvent, item: FileItem) {
    e.preventDefault()
    e.stopPropagation()
    toggle({
      x: Math.min(window.innerWidth - 204, e.clientX),
      y: Math.min(window.innerHeight - 318, e.clientY),
      item,
    })
  }
  const launch = (f: FileItem) => (f.dir ? setDir(f.path) : open(f.path))
  const item = menu?.item
  const move = action === '移动到' || action === '复制到'

  return (
    <section
      className={'records file-manager ' + (drag ? 'is-drag' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        hover(true)
      }}
      onDragLeave={() => hover(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        hover(false)
        void add(Array.from(e.dataTransfer.files))
      }}
    >
      <div className="project-bar row wrap gap-2 mb-3">
        <Button
          size="xs"
          variant="outline"
          onClick={() => setProjectModal(true)}
        >
          <FolderTree size={14} />
          新建项目分层目录
        </Button>
        <Button size="xs" variant="outline" onClick={openDuplicates}>
          <CopyCheck size={14} />
          重复文件查重
        </Button>
        {projectFolders.length > 0 && (
          <>
            <span className="muted text-xs ml-2">项目快跳：</span>
            {projectFolders.map((p) => {
              const rel = '项目归档/' + p
              return (
                <button
                  key={p}
                  type="button"
                  className={'pill-chip ' + (isSub(dir, rel) ? 'active' : '')}
                  onClick={() => setDir(rel)}
                >
                  {p}
                </button>
              )
            })}
          </>
        )}
      </div>

      <div className="line-head file-head">
        <div className="row paths">
          <button onClick={() => setDir('')}>全部文件</button>
          {dir &&
            dir.split('/').map((d, i) => (
              <span className="row" key={i}>
                <ChevronRight size={14} />
                <button
                  onClick={() =>
                    setDir(
                      dir
                        .split('/')
                        .slice(0, i + 1)
                        .join('/'),
                    )
                  }
                >
                  {d}
                </button>
              </span>
            ))}
        </div>
        <div className="row gap-1">
          <Icon
            title="打开当前目录"
            onClick={() => api('reveal', cid, dir, true)}
          >
            <FolderOpen />
          </Icon>
          <Icon title="新建文本" onClick={() => start('新建文本')}>
            <FilePlus />
          </Icon>
          <Icon title="新建文件夹" onClick={() => start('新建文件夹')}>
            <FolderPlus />
          </Icon>
          <Button size="sm" onClick={() => add()}>
            <Upload />
            导入文件
          </Button>
        </div>
      </div>
      {items.length ? (
        <div className="table-wrap">
          <table className="business file-list">
            <thead>
              <tr>
                <th>名称</th>
                <th>修改时间</th>
                <th>大小</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((f) => (
                <tr
                  key={f.path}
                  onContextMenu={(e) => show(e, f)}
                  onDoubleClick={() => launch(f)}
                >
                  <td>
                    <button
                      className="row gap-2"
                      title={f.name}
                      onClick={() => launch(f)}
                    >
                      <FileGlyph name={f.name} dir={f.dir} />
                      <span className="truncate">{f.name}</span>
                      {f.dir && f.name.includes('内部留存档') && (
                        <Badge variant="secondary">内部档</Badge>
                      )}
                      {f.dir && f.name.includes('对客输出档') && (
                        <Badge variant="secondary" className="sent">
                          对客档
                        </Badge>
                      )}
                    </button>
                  </td>
                  <td>{timeLabel(f.modified)}</td>
                  <td>{f.dir ? '—' : size(f.size)}</td>
                  <td>
                    <Icon
                      title={f.name + ' 的操作'}
                      onClick={(e) => show(e, f)}
                    >
                      <Ellipsis />
                    </Icon>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title="文件夹为空"
          icon={<Layers />}
          body="把电脑上的文件拖到这里，或点击导入文件。"
        />
      )}
      <p className="file-note">
        拖入文件可保存副本，右键打开更多操作。建议按项目分层保存「客户原始BOQ（防扯皮留存）」「内部询价档」与「对客输出档」。
      </p>
      {menu && item && (
        <div className="popup file-menu" style={{ left: menu.x, top: menu.y }}>
          <button onClick={() => launch(item)}>
            <FolderOpen />
            {item.dir ? '进入文件夹' : '工作台内打开'}
          </button>
          <button onClick={() => api('reveal', cid, item.path, true)}>
            <ArrowUpRight />
            使用系统软件打开
          </button>
          <button onClick={() => api('reveal', cid, item.path, false)}>
            <FolderInput />
            打开所在目录
          </button>
          {!item.dir && settings.access && (
            <button onClick={() => attach([item.path])}>
              <Paperclip />
              引用到 Codex
            </button>
          )}
          <hr />
          <button onClick={() => start('重命名', item)}>
            <Pencil />
            重命名
          </button>
          <button onClick={() => start('移动到', item)}>
            <FolderInput />
            移动到…
          </button>
          <button onClick={() => start('复制到', item)}>
            <Copy />
            复制到…
          </button>
          <hr />
          <button
            className="red"
            onClick={async () => {
              if (dirtyPaths.some((p) => isSub(p, item.path)))
                throw Error('请先保存或关闭正在编辑的文件')
              if (await api('trash', cid, item.path)) changed(item.path)
            }}
          >
            <Trash2 />
            删除
          </button>
        </div>
      )}
      {action && (
        <Modal title={action} close={() => setAction(undefined)}>
          <form onSubmit={submit}>
            <div className="modal-body field-grid">
              <Field
                label="名称"
                full
                hint={action === '新建文本' ? '支持 .md 和 .txt' : ''}
              >
                <Input
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  required
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
              </Field>
              {move && (
                <Field label="目标文件夹" full>
                  <select
                    value={folder}
                    onChange={(e) => choose(e.target.value)}
                  >
                    {folders.map((p) => (
                      <option key={p} value={p}>
                        {p || '全部文件'}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
            <Footer close={() => setAction(undefined)} submit="确定" />
          </form>
        </Modal>
      )}

      {projectModal && (
        <Modal
          title="初始化外贸定制项目标准目录"
          close={() => setProjectModal(false)}
        >
          <form onSubmit={createProject}>
            <div className="modal-body field-grid">
              <Field
                label="项目名称"
                full
                hint="例如：Sample Island Resort 酒店 / 样例餐厅固装"
              >
                <Input
                  autoFocus
                  required
                  placeholder="输入项目名称"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                />
              </Field>
              <div className="info-strip full">
                将自动在「项目归档/{newProjectName.trim() || '项目名'}」下创建内外分离的 5 个标准目录：
                <ul className="mt-1 text-xs space-y-1">
                  {projectSubfolders.map((s) => (
                    <li key={s}>• {s}</li>
                  ))}
                </ul>
              </div>
            </div>
            <Footer close={() => setProjectModal(false)} submit="创建项目目录" />
          </form>
        </Modal>
      )}

      {dupModal && (
        <Modal
          wide
          title="客户目录重复文件查重与清理"
          close={() => setDupModal(false)}
        >
          <div className="modal-body">
            {dupBusy ? (
              <p className="muted py-6">正在按 SHA-256 扫描客户目录下的全部文件…</p>
            ) : dups.length === 0 ? (
              <p className="green py-6">当前客户目录下没有重复文件，非常整洁！</p>
            ) : (
              <>
                <div className="info-strip mb-3">
                  共发现 <strong>{dups.length}</strong> 组内容完全相同的文件。每组第一项默认作为原件保留，已关联报价/回款单据的文件受保护不会勾选。
                </div>
                <div className="space-y-3 max-h-96 overflow-y-auto">
                  {dups.map((g) => (
                    <div key={g.hash} className="dup-card">
                      <div className="row spread text-xs muted mb-1">
                        <span>
                          SHA-256: {g.hash} · 单文件 {size(g.size)}
                        </span>
                        <span>共 {g.files.length} 份副本</span>
                      </div>
                      {g.files.map((f, idx) => {
                        const keepMaster = idx === 0
                        const checked = dupSelected.includes(f.path)
                        return (
                          <label key={f.path} className="dup-item row gap-2">
                            <input
                              type="checkbox"
                              disabled={keepMaster || f.referenced}
                              checked={checked}
                              onChange={(e) =>
                                setDupSelected(
                                  e.target.checked
                                    ? [...dupSelected, f.path]
                                    : dupSelected.filter((x) => x !== f.path),
                                )
                              }
                            />
                            <span className="truncate grow" title={f.path}>
                              {f.path}
                            </span>
                            {keepMaster && (
                              <Badge variant="secondary" className="success">
                                保留原件
                              </Badge>
                            )}
                            {f.referenced && (
                              <Badge variant="secondary" className="sent">
                                已关联单据
                              </Badge>
                            )}
                            <small className="muted">
                              {timeLabel(f.modified)}
                            </small>
                          </label>
                        )
                      })}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          <footer className="form-actions">
            <span className="muted text-xs">
              已选 {dupSelected.length} 个重复副本
            </span>
            <span className="grow" />
            <Button variant="outline" onClick={() => setDupModal(false)}>
              关闭
            </Button>
            {dups.length > 0 && (
              <Button
                disabled={!dupSelected.length || dupBusy}
                onClick={cleanSelectedDups}
              >
                <Trash2 size={14} />
                移入回收站清理 ({dupSelected.length})
              </Button>
            )}
          </footer>
        </Modal>
      )}
    </section>
  )
}

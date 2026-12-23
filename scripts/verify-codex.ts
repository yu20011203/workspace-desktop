// Optional, explicit integration check. Sends one synthetic request to the installed Codex.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/main/store'
import { Files } from '../src/main/files'
import { Assistant } from '../src/main/codex'
import { emptyClient } from '../src/shared/domain'
import assert from 'node:assert/strict'
const root = mkdtempSync(join(tmpdir(), 'workspace-ai-check-'))
const store = new Store(root)
const cid = store.saveClient(emptyClient('Test')).id
const chatId = store.newChat(cid)
let chunks = 0
let resolve!: (s: string) => void
const response = new Promise<string>((ok) => {
  resolve = ok
})
const assistant = new Assistant(store, new Files(store), (e) => {
  if (!e.done) chunks++
  else resolve(e.text)
})
const timeout = setTimeout(() => assistant.stop(), 90000)
try {
  assistant.send(
    cid,
    {
      chatId,
      scopes: [],
      refs: [],
      extracts: [],
      text: '这是空白工作台的协议自测。请在当前工作目录下创建名为 测试.md 的 Markdown 文件，文件内容为 Workspace OK，完成后简短告知已生成 测试.md 与 Workspace OK。',
    },
    '',
    false,
  )
  const result = await response
  console.log(
    'Agent message events',
    chunks,
    'Final text',
    result.slice(0, 480),
  )
  assert.ok(
    result.includes('Workspace OK') && result.includes('测试.md') && chunks > 0,
  )
  assert.equal(store.messages(cid, chatId).length, 2)
} finally {
  clearTimeout(timeout)
  assistant.shutdown()
  store.close()
  rmSync(root, { recursive: true, force: true })
}

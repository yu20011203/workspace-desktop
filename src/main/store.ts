import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import {
  type Client,
  type Profile,
  type QuoteData,
  type Quote,
  type Receipt,
  type ReceiptData,
  type Chat,
  type Message,
  type Account,
  profileSchema,
  receiptSchema,
  quoteSchema,
  id,
  short,
  ledger,
  isSub,
  sum,
} from '../shared/domain'

const schema =
  'PRAGMA user_version=1;' +
  'CREATE TABLE clients(id TEXT PRIMARY KEY,body TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL) STRICT;' +
  'CREATE TABLE quotes(id TEXT PRIMARY KEY,cid TEXT NOT NULL REFERENCES clients ON DELETE CASCADE,number TEXT NOT NULL COLLATE NOCASE,version INTEGER NOT NULL,UNIQUE(cid,number)) STRICT;' +
  'CREATE TABLE revisions(qid TEXT NOT NULL REFERENCES quotes ON DELETE CASCADE,version INTEGER NOT NULL,amount INTEGER NOT NULL,deal INTEGER NOT NULL,body TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(qid,version)) STRICT;' +
  'CREATE TABLE receipts(id TEXT PRIMARY KEY,qid TEXT NOT NULL REFERENCES quotes ON DELETE RESTRICT,amount INTEGER NOT NULL,body TEXT NOT NULL) STRICT;' +
  'CREATE TABLE chats(id TEXT PRIMARY KEY,cid TEXT NOT NULL REFERENCES clients ON DELETE CASCADE,title TEXT NOT NULL,updated INTEGER NOT NULL) STRICT;' +
  'CREATE TABLE messages(id TEXT PRIMARY KEY,chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,role TEXT NOT NULL,content TEXT NOT NULL,refs TEXT NOT NULL,created INTEGER NOT NULL) STRICT;' +
  'CREATE INDEX chat_messages ON messages(chat);CREATE INDEX by_client ON chats(cid);CREATE INDEX payments ON receipts(qid);'
type Row = Record<string, any>
export class Store {
  db: DatabaseSync
  constructor(public root: string) {
    for (const dir of ['database', 'clients', 'backups', 'settings'])
      mkdirSync(join(root, dir), { recursive: true })
    this.db = new DatabaseSync(join(root, 'database', 'workspace.db'), {
      allowExtension: false,
    })
    this.db.exec(
      'PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;PRAGMA journal_mode=WAL;PRAGMA busy_timeout=5000;',
    )
    const v = this.one('PRAGMA user_version')!.user_version
    if (v === 0) this.tx(() => this.db.exec(schema))
    else if (v !== 1) throw Error('无法打开此版本的数据库')
  }
  close() {
    this.db.close()
  }
  one(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).get(...args) as Row | undefined
  }
  rows(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).all(...args) as Row[]
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args)
  }
  tx<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  list(): Client[] {
    return this.rows(
      'SELECT * FROM clients ORDER BY updated DESC,rowid DESC',
    ).map((r) => this.parseClient(r))
  }
  parseClient(r: Row): Client {
    return {
      ...profileSchema.parse(JSON.parse(r.body)),
      id: id.parse(r.id),
      updated: r.updated,
      archived: !!r.archived,
    }
  }
  require(cid: string) {
    const r = this.one('SELECT * FROM clients WHERE id=?', id.parse(cid))
    if (!r) throw Error('找不到此客户')
    return this.parseClient(r)
  }
  saveClient(data: Profile, cid?: string): Client {
    const body = JSON.stringify(profileSchema.parse(data))
    const key = cid ? this.require(cid).id : randomUUID()
    if (cid)
      this.run(
        'UPDATE clients SET body=?,updated=? WHERE id=?',
        body,
        Date.now(),
        key,
      )
    else
      this.run(
        'INSERT INTO clients(id,body,updated) VALUES(?,?,?)',
        key,
        body,
        Date.now(),
      )
    return this.require(key)
  }
  archive(cid: string, value: boolean) {
    this.require(cid)
    this.run(
      'UPDATE clients SET archived=?,updated=? WHERE id=?',
      value ? 1 : 0,
      Date.now(),
      cid,
    )
  }
  removeClient(cid: string) {
    this.require(cid)
    this.tx(() => {
      this.run(
        'DELETE FROM receipts WHERE qid IN(SELECT id FROM quotes WHERE cid=?)',
        cid,
      )
      this.run('DELETE FROM clients WHERE id=?', cid)
    })
  }
  quoteRow(r: Row): Quote {
    return {
      ...quoteSchema.parse({
        ...JSON.parse(r.body),
        amount: r.amount,
        deal: r.deal,
      }),
      id: r.qid,
      version: r.version,
      updated: r.updated,
    }
  }
  account(cid: string): Account {
    const client = this.require(cid)
    const quotes = this.rows(
      'SELECT r.* FROM revisions r JOIN quotes q ON r.qid=q.id AND r.version=q.version WHERE q.cid=? ORDER BY r.updated DESC',
      cid,
    ).map((r) => this.quoteRow(r))
    const receipts: Receipt[] = this.rows(
      'SELECT p.* FROM receipts p JOIN quotes q ON p.qid=q.id WHERE q.cid=? ORDER BY p.rowid DESC',
      cid,
    )
      .map((r) => ({
        ...receiptSchema.parse({
          ...JSON.parse(r.body),
          amount: r.amount,
          quoteId: r.qid,
        }),
        id: r.id,
      }))
      .sort((a, b) => b.date.localeCompare(a.date))
    return { client, quotes, receipts }
  }
  versions(cid: string, qid: string) {
    return this.rows(
      'SELECT r.* FROM revisions r JOIN quotes q ON r.qid=q.id WHERE q.cid=? AND q.id=? ORDER BY r.version DESC',
      id.parse(cid),
      id.parse(qid),
    ).map((r) => this.quoteRow(r))
  }
  saveQuote(cid: string, input: QuoteData, qid?: string, base?: number) {
    const { quotes, receipts } = this.account(cid)
    const q = quoteSchema.parse(input)
    const prev = quotes.find((v) => v.id === qid)
    if (qid && (!prev || base !== prev.version))
      throw Error('报价已变更，请重新打开')
    if (
      quotes.some(
        (v) =>
          v.id !== qid && v.number.toLowerCase() === q.number.toLowerCase(),
      )
    )
      throw Error('该客户已使用此编号，请编辑原报价或更换编号')
    if (q.status !== '已成交') {
      q.plans = []
      q.deal = 0
    }
    if (q.status === '已成交' && (!q.deal || !q.plans.length))
      throw Error('成交时请确认成交金额及应收计划')
    if (new Set(q.plans.map((p) => p.id)).size !== q.plans.length)
      throw Error('收款期次重复')
    for (const r of receipts.filter((r) => r.quoteId === qid)) {
      const p = q.plans.find((p) => p.id === r.planId)
      if (!p) throw Error('已有回款的成交记录和期次不能移除')
      if (
        p.amount <
        sum(
          receipts
            .filter((x) => x.quoteId === qid && x.planId === p.id)
            .map((x) => x.amount),
        )
      )
        throw Error('分期应收金额不能小于已回款金额')
    }
    const version = (prev?.version ?? 0) + 1,
      key = prev?.id ?? randomUUID(),
      now = Date.now()
    ledger(
      [
        ...quotes.filter((v) => v.id !== qid),
        { ...q, id: key, version, updated: now },
      ],
      receipts,
    )
    const { amount, deal, ...body } = q
    this.tx(() => {
      if (prev)
        this.run(
          'UPDATE quotes SET number=?,version=? WHERE id=?',
          q.number,
          version,
          key,
        )
      else
        this.run(
          'INSERT INTO quotes VALUES(?,?,?,?)',
          key,
          cid,
          q.number,
          version,
        )
      this.run(
        'INSERT INTO revisions VALUES(?,?,?,?,?,?)',
        key,
        version,
        amount,
        deal,
        JSON.stringify(body),
        now,
      )
      this.run('UPDATE clients SET updated=? WHERE id=?', now, cid)
    })
    return key
  }
  deleteQuote(cid: string, qid: string) {
    if (this.account(cid).receipts.some((p) => p.quoteId === qid))
      throw Error('请先处理该报价已关联的回款')
    this.run('DELETE FROM quotes WHERE cid=? AND id=?', cid, id.parse(qid))
  }
  saveReceipt(cid: string, data: ReceiptData, rid?: string) {
    const { quotes, receipts } = this.account(cid)
    if (rid && !receipts.some((r) => r.id === rid)) throw Error('回款不存在')
    const { amount, quoteId, ...body } = receiptSchema.parse(data)
    const { installments } = ledger(
      quotes,
      receipts.filter((r) => r.id !== rid),
    )
    const plan = installments.find(
      (p) => p.id === body.planId && p.quote.id === quoteId,
    )
    if (!plan) throw Error('请选择本客户已成交的应收期次')
    if (amount > plan.left)
      throw Error('回款超过本期剩余应收，请检查金额或先调整应收计划')
    const key = rid ?? randomUUID()
    this.tx(() => {
      this.run(
        'INSERT INTO receipts VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET qid=excluded.qid,amount=excluded.amount,body=excluded.body',
        key,
        quoteId,
        amount,
        JSON.stringify(body),
      )
      this.run('UPDATE clients SET updated=? WHERE id=?', Date.now(), cid)
    })
    return key
  }
  deleteReceipt(cid: string, rid: string) {
    this.run(
      'DELETE FROM receipts WHERE id=? AND qid IN (SELECT id FROM quotes WHERE cid=?)',
      id.parse(rid),
      id.parse(cid),
    )
  }
  // Keep file references in every version consistent when moving a file or a folder.
  relink(cid: string, from: string, to?: string) {
    const remap = (x: string) =>
      isSub(x, from) ? (to ? to + x.slice(from.length) : '') : x
    this.tx(() => {
      for (const [table, where] of [
        ['clients', 'id=?'],
        ['revisions', 'qid IN(SELECT id FROM quotes WHERE cid=?)'],
        ['receipts', 'qid IN(SELECT id FROM quotes WHERE cid=?)'],
      ]) {
        for (const row of this.rows(
          'SELECT rowid AS key,body FROM ' + table + ' WHERE ' + where,
          cid,
        )) {
          const data = JSON.parse(row.body)
          let touched = false
          if (
            Array.isArray(data.files) &&
            data.files.some((x: string) => isSub(x, from))
          ) {
            data.files = data.files.flatMap((x: string) => {
              const next = remap(x)
              return next ? [next] : []
            })
            touched = true
          }
          if (Array.isArray(data.items)) {
            for (const item of data.items) {
              if (item?.imagePath && isSub(item.imagePath, from)) {
                item.imagePath = remap(item.imagePath)
                touched = true
              }
            }
          }
          if (touched)
            this.run(
              'UPDATE ' + table + ' SET body=? WHERE rowid=?',
              JSON.stringify(data),
              row.key,
            )
        }
      }
    })
  }
  referencedFiles(cid: string): Set<string> {
    this.require(cid)
    const refs = new Set<string>()
    for (const [table, where] of [
      ['clients', 'id=?'],
      ['revisions', 'qid IN(SELECT id FROM quotes WHERE cid=?)'],
      ['receipts', 'qid IN(SELECT id FROM quotes WHERE cid=?)'],
    ]) {
      for (const row of this.rows(
        'SELECT body FROM ' + table + ' WHERE ' + where,
        cid,
      )) {
        const data = JSON.parse(row.body)
        if (Array.isArray(data.files))
          for (const f of data.files) if (f) refs.add(f)
        if (Array.isArray(data.items))
          for (const it of data.items) if (it?.imagePath) refs.add(it.imagePath)
      }
    }
    return refs
  }
  chats(cid: string): Chat[] {
    return this.rows(
      'SELECT id,title,updated FROM chats WHERE cid=? ORDER BY updated DESC,rowid DESC',
      id.parse(cid),
    ) as Chat[]
  }
  newChat(cid: string) {
    this.require(cid)
    const key = randomUUID()
    this.run(
      'INSERT INTO chats VALUES(?,?,?,?)',
      key,
      cid,
      '新对话',
      Date.now(),
    )
    return key
  }
  deleteChat(cid: string, chatId: string) {
    this.run(
      'DELETE FROM chats WHERE cid=? AND id=?',
      id.parse(cid),
      id.parse(chatId),
    )
  }
  messages(cid: string, chatId: string): Message[] {
    if (
      !this.one(
        'SELECT id FROM chats WHERE cid=? AND id=?',
        id.parse(cid),
        id.parse(chatId),
      )
    )
      throw Error('没有此客户的对话')
    return this.rows(
      'SELECT * FROM messages WHERE chat=? ORDER BY rowid',
      chatId,
    ).map((r) => ({
      role: r.role,
      id: r.id,
      text: r.content,
      refs: JSON.parse(r.refs),
      created: r.created,
    }))
  }
  append(
    cid: string,
    chatId: string,
    role: Message['role'],
    text: string,
    refs: string[] = [],
  ) {
    const prior = this.messages(cid, chatId)
    const now = Date.now()
    this.tx(() => {
      this.run(
        'INSERT INTO messages VALUES(?,?,?,?,?,?)',
        randomUUID(),
        chatId,
        role,
        text,
        JSON.stringify(refs),
        now,
      )
      if (!prior.length)
        this.run(
          'UPDATE chats SET title=? WHERE id=?',
          short.parse(text.trim().slice(0, 28)) || '附件分析',
          chatId,
        )
      this.run('UPDATE chats SET updated=? WHERE id=?', now, chatId)
    })
  }
}

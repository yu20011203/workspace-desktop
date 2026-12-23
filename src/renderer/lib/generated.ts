import { z } from 'zod'
import {
  suffix,
  sheetExt,
  currencies,
  cents,
  type BoqItem,
} from '../../shared/domain'
import { sheets, type Matrix } from './reader'
import Papa from 'papaparse'

const aiBoqRow = z.object({
  area: z.string().optional(),
  code: z.string().optional(),
  nameEn: z.string().optional(),
  nameZh: z.string().optional(),
  materialCode: z.string().optional(),
  specEn: z.string().optional(),
  specZh: z.string().optional(),
  qty: z.coerce.number().optional(),
  unit: z.string().optional(),
  costCnyYuan: z.coerce.string().optional(),
  unitPriceYuan: z.coerce.string().optional(),
  notes: z.string().optional(),
})

const proposal = z.object({
  kind: z.enum(['quote', 'receipt', 'file', 'boq_items']),
  name: z.string().optional(),
  content: z.string().optional(),
  rows: z
    .array(z.array(z.union([z.boolean(), z.number(), z.string(), z.null()])))
    .optional(),
  merge: z.boolean().optional(),
  amountYuan: z.coerce.string().optional(),
  currency: z.enum(currencies).optional(),
  exchangeRate: z.coerce.number().optional(),
  marginFactor: z.coerce.number().optional(),
  number: z.string().optional(),
  piNumber: z.string().optional(),
  poNumber: z.string().optional(),
  bankAccount: z.string().optional(),
  paidDate: z.string().optional(),
  date: z.string().optional(),
  method: z.string().optional(),
  notes: z.string().optional(),
  project: z.string().optional(),
  details: z.string().optional(),
  items: z.array(aiBoqRow).optional(),
})
export type Proposal = z.infer<typeof proposal>

const safeCents = (raw?: string) => {
  if (!raw) return 0
  try {
    return cents(raw)
  } catch {
    return 0
  }
}

export function proposalToBoqItems(p: Proposal): BoqItem[] {
  return (p.items || []).map((it, idx) => ({
    id: `ai-${idx + 1}-${Math.random().toString(36).slice(2, 7)}`,
    area: (it.area || '').trim().slice(0, 240),
    code: (it.code || `ITEM-${idx + 1}`).trim().slice(0, 240),
    nameEn: (it.nameEn || '').trim().slice(0, 240),
    nameZh: (it.nameZh || '').trim().slice(0, 240),
    materialCode: (it.materialCode || '').trim().slice(0, 240),
    specEn: (it.specEn || '').trim().slice(0, 4000),
    specZh: (it.specZh || '').trim().slice(0, 4000),
    qty: it.qty && it.qty > 0 ? it.qty : 1,
    unit: (it.unit || 'pcs').trim().slice(0, 40),
    costCny: safeCents(it.costCnyYuan),
    unitPrice: safeCents(it.unitPriceYuan),
    notes: (it.notes || '').trim().slice(0, 240),
  }))
}

export function parseReply(text: string) {
  const blocks: Proposal[] = []
  const body = text.replace(
    /\x60{3}(?:workspace|json)\s*\n([\s\S]*?)\n?\x60{3}/g,
    (full, source) => {
      try {
        const p = proposal.parse(JSON.parse(source))
        if (
          p.kind === 'file' &&
          (!p.name || (!p.content && !p.rows && !p.merge))
        )
          return full
        if (p.kind === 'boq_items' && (!p.items || !p.items.length))
          return full
        blocks.push(p)
        return ''
      } catch {
        return full
      }
    },
  )
  return { body, blocks }
}

export async function generate(p: Proposal, cid: string, refs: string[]) {
  const name = p.name || 'AI 回复.md',
    ext = suffix(name)
  if (
    /[\/\\:*?"<>|]/.test(name) ||
    !['xlsx', 'csv', 'docx', 'md', 'txt'].includes(ext)
  )
    throw Error('请让 Codex 使用简单文件名及支持的文件类型')
  let bytes: Uint8Array
  if (ext === 'xlsx' || ext === 'csv') {
    let rows: Matrix = p.rows || []
    if (p.merge) {
      const keys: string[] = [],
        all: Record<string, Matrix[number][number]>[] = []
      for (const file of refs.filter((f) =>
        [...sheetExt, 'csv'].includes(suffix(f)),
      )) {
        const data = await window.workspace.invoke('read', cid, file)
        for (const sheet of await sheets(data.data, suffix(file), true)) {
          if (!sheet.rows.length) continue
          const used = new Set<string>()
          const headers = sheet.rows[0].map((h, i) => {
            const base = String(h || '列' + (i + 1))
            let key = base,
              count = 2
            while (used.has(key)) key = base + '_' + count++
            used.add(key)
            if (!keys.includes(key)) keys.push(key)
            return key
          })
          for (const row of sheet.rows.slice(1))
            all.push(
              Object.fromEntries(headers.map((h, i) => [h, row[i] ?? ''])),
            )
        }
      }
      if (!keys.length) throw Error('找不到已授权的源表格，请重新添加后再试')
      rows = [
        keys,
        ...all.map((row) =>
          keys.map((k) => (Object.hasOwn(row, k) ? row[k] : '')),
        ),
      ]
    }
    if (!rows.length) throw Error('未提供表格内容')
    if (ext === 'csv')
      bytes = new TextEncoder().encode(
        '\uFEFF' + Papa.unparse(rows, { escapeFormulae: true }),
      )
    else {
      const x = await import('@e965/xlsx')
      const book = x.utils.book_new()
      x.utils.book_append_sheet(book, x.utils.aoa_to_sheet(rows), '数据')
      bytes = new Uint8Array(x.write(book, { type: 'array', bookType: 'xlsx' }))
    }
  } else if (ext === 'docx') {
    const { Document, Paragraph, TextRun, Packer } = await import('docx')
    const d = new Document({
      sections: [
        {
          children: (p.content || '')
            .split('\n')
            .map(
              (line, i) =>
                new Paragraph({
                  spacing: { after: 160 },
                  children: [
                    new TextRun({
                      text: line,
                      bold: i === 0,
                      size: i === 0 ? 32 : 22,
                    }),
                  ],
                }),
            ),
        },
      ],
    })
    bytes = new Uint8Array(await (await Packer.toBlob(d)).arrayBuffer())
  } else bytes = new TextEncoder().encode(p.content || '')
  return { bytes, name }
}

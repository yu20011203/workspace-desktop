import path from 'node:path'
import fs from 'node:fs'
import { z } from 'zod'
import { safeName, inspect } from './files'

export type ToolContent =
  { type: 'inputText'; text: string } | { type: 'inputImage'; imageUrl: string }
export type ToolResult = { success: boolean; contentItems: ToolContent[] }

export const desktopFileTools = [
  {
    type: 'function',
    name: 'workspace_read',
    description:
      '读取任务的授权上下文或一个授权附件。file 为零表示上下文。按清单编号读取附件，可传 offset 读取其余文本。禁止读取任务之外的路径。',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'integer', minimum: 0 },
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['file'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'workspace_save',
    description:
      '快速创建一份结构化交付文件（支持多工作表与公式的 .xlsx、Word .docx、.csv、.md、.txt）并写入当前会话工作目录。Markdown/TXT/Word 使用 content；Excel 使用 sheets 数组（每张表含 name 和二维 rows，单元格可为数字、文本、空值或 {"formula":"=SUM(A2:A9)"}）；CSV 使用 rows。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        content: { type: 'string' },
        rows: {
          type: 'array',
          items: {
            type: 'array',
            items: {
              anyOf: [
                { type: 'string' },
                { type: 'number' },
                { type: 'boolean' },
                { type: 'null' },
              ],
            },
          },
        },
        sheets: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              rows: {
                type: 'array',
                items: {
                  type: 'array',
                  items: {
                    anyOf: [
                      { type: 'string' },
                      { type: 'number' },
                      { type: 'boolean' },
                      { type: 'null' },
                      {
                        type: 'object',
                        properties: { formula: { type: 'string' } },
                        required: ['formula'],
                        additionalProperties: false,
                      },
                    ],
                  },
                },
              },
            },
            required: ['name', 'rows'],
            additionalProperties: false,
          },
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
]

const scalar = z.union([
  z.string().max(32000),
  z.number().finite(),
  z.boolean(),
  z.null(),
])
const formulaCell = z.object({ formula: z.string().max(600) }).strict()
const saveSchema = z
  .object({
    name: z.string().max(140),
    content: z.string().max(500000).optional(),
    rows: z.array(z.array(scalar).max(256)).max(12000).optional(),
    sheets: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(31),
          rows: z
            .array(z.array(z.union([scalar, formulaCell])).max(256))
            .max(12000),
        }),
      )
      .min(1)
      .max(12)
      .optional(),
  })
  .strict()

const builtinFunctions = new Set([
  'SUM',
  'SUMIF',
  'SUMIFS',
  'COUNT',
  'COUNTA',
  'COUNTIF',
  'COUNTIFS',
  'AVERAGE',
  'AVERAGEIF',
  'MIN',
  'MAX',
  'IF',
  'IFERROR',
  'ROUND',
  'ABS',
  'AND',
  'OR',
  'NOT',
  'DATE',
  'TODAY',
  'TRUE',
  'FALSE',
])

function checkFormula(raw: string, sheets: string[]) {
  const formula = raw.trim().replace(/^=/, '')
  if (!formula || /[\[\]|]/.test(formula)) throw Error('公式不支持外部引用')
  const tokens = formula
    .replace(/(?:'([^']+)'|([\p{L}\p{N}_]+))!/gu, (_, quoted, plain) => {
      if (!sheets.includes(quoted || plain))
        throw Error('公式引用了不存在的工作表')
      return ''
    })
    .replace(/"(?:[^"]|"")*"/g, '')
  if (!/^[A-Z0-9$.,:()+*/^%<>=! _-]+$/i.test(tokens) || tokens.includes('!'))
    throw Error('公式包含不支持的表达式')
  for (const word of tokens.matchAll(/[A-Z_]+\d*/gi)) {
    const name = word[0].toUpperCase()
    if (!/^[A-Z]{1,3}[1-9]\d*$/.test(name) && !builtinFunctions.has(name))
      throw Error('公式只支持当前文件单元格及常用计算函数')
  }
  return formula
}

export function toolText(text: string, success = true): ToolResult {
  return { success, contentItems: [{ type: 'inputText', text }] }
}

export async function saveDesktopFile(
  dir: string,
  args: unknown,
  isCurrent: () => boolean,
) {
  if (JSON.stringify(args).length > 4 * 1024 * 1024) throw Error('生成表格过大')
  const data = saveSchema.parse(args)
  const name = safeName(data.name)
  const ext = path.extname(name).toLowerCase()
  let bytes: Uint8Array
  if (ext === '.xlsx' && data.sheets) {
    const XLSX = await import('@e965/xlsx')
    const workbook = XLSX.utils.book_new()
    const names = data.sheets.map((sheet) => sheet.name)
    if (new Set(names.map((name) => name.toLowerCase())).size !== names.length)
      throw Error('工作表名称不能重复')
    for (const sheet of data.sheets) {
      const rows = sheet.rows.map((row) =>
        row.map((cell) =>
          typeof cell === 'object' && cell !== null ? 0 : cell,
        ),
      )
      const ws = XLSX.utils.aoa_to_sheet(rows)
      sheet.rows.forEach((row, r) =>
        row.forEach((cell, c) => {
          if (typeof cell === 'object' && cell !== null)
            ws[XLSX.utils.encode_cell({ r, c })] = {
              t: 'n',
              f: checkFormula(cell.formula, names),
            }
        }),
      )
      XLSX.utils.book_append_sheet(workbook, ws, sheet.name)
    }
    bytes = new Uint8Array(
      XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }),
    )
  } else if (ext === '.csv' && data.rows) {
    const Papa = await import('papaparse')
    bytes = Buffer.from(
      '\uFEFF' + Papa.default.unparse(data.rows, { escapeFormulae: true }),
      'utf8',
    )
  } else if (ext === '.docx' && data.content !== undefined) {
    const { Document, Packer, Paragraph } = await import('docx')
    const doc = new Document({
      sections: [
        {
          children: data.content
            .split('\n')
            .map((text) => new Paragraph({ text })),
        },
      ],
    })
    bytes = await Packer.toBuffer(doc)
  } else if (['.md', '.txt'].includes(ext) && data.content !== undefined) {
    bytes = Buffer.from(data.content, 'utf8')
  } else {
    throw Error('支持 .xlsx、.csv、.docx、.md 和 .txt，请提供对应的内容')
  }
  if (!isCurrent() || !inspect(dir).isDirectory()) throw Error('任务已结束')
  const files = fs.readdirSync(dir, { withFileTypes: true })
  if (files.length >= 20) throw Error('每轮最多生成 20 个文件')
  const existingBytes = files.reduce(
    (sum, file) =>
      file.isFile() ? sum + fs.statSync(path.join(dir, file.name)).size : sum,
    0,
  )
  if (
    bytes.byteLength > 40 * 1024 * 1024 ||
    existingBytes + bytes.byteLength > 100 * 1024 * 1024
  )
    throw Error('生成文件超过大小上限')
  fs.writeFileSync(path.join(dir, name), bytes, { flag: 'wx' })
  return toolText('文件已写入 output/' + name + '，会在本轮结束后自动回传。')
}

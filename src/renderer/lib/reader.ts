import {
  suffix,
  imageExt,
  textExt,
  sheetExt,
  type AiInput,
  type CellHighlightColor,
  type SheetInspection,
} from '../../shared/domain'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import Papa from 'papaparse'
import DOMPurify from 'dompurify'

export const decode = (data: Uint8Array) => {
  if (data[0] === 255 && data[1] === 254)
    return new TextDecoder('utf-16le').decode(data)
  if (data[0] === 254 && data[1] === 255)
    return new TextDecoder('utf-16be').decode(data)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('gb18030').decode(data)
  }
}

export type Matrix = (string | number | boolean | null)[][]
export type Sheets = { name: string; rows: Matrix }[]

export async function sheets(
  data: Uint8Array,
  ext: string,
  preserveNumbers = false,
): Promise<Sheets> {
  if (ext === 'csv')
    return [
      {
        name: 'CSV',
        rows: Papa.parse<string[]>(decode(data), { skipEmptyLines: 'greedy' })
          .data,
      },
    ]
  const XLSX = await import('@e965/xlsx')
  const book = XLSX.read(data, {
    type: 'array',
    cellFormula: false,
    cellHTML: false,
  })
  return book.SheetNames.map((name) => {
    const ws = book.Sheets[name],
      range = XLSX.utils.decode_range(ws['!ref'] || 'A1')
    if ((range.e.r + 1) * (range.e.c + 1) > 5000000)
      throw Error('工作表范围过大，请在系统软件中打开')
    const rows = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      raw: false,
      blankrows: true,
      defval: '',
    }) as Matrix
    if (preserveNumbers)
      for (let i = 0; i < rows.length; i++)
        for (let j = 0; j < rows[i].length; j++) {
          const cell =
            ws[XLSX.utils.encode_cell({ r: range.s.r + i, c: range.s.c + j })]
          if (
            cell?.t === 'b' ||
            (cell?.t === 'n' && String(cell.v) === String(rows[i][j]))
          )
            rows[i][j] = cell.v
        }
    return { name, rows }
  })
}

export async function word(data: Uint8Array, raw = false) {
  const m = await import('mammoth')
  const input = { arrayBuffer: Uint8Array.from(data).buffer }
  if (raw) return (await m.extractRawText(input)).value
  const result = await m.convertToHtml(input, {
    externalFileAccess: false,
  } as any)
  return DOMPurify.sanitize(result.value, {
    ALLOWED_TAGS: [
      'div',
      'p',
      'b',
      'strong',
      'em',
      'i',
      'u',
      's',
      'br',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'ul',
      'ol',
      'li',
      'table',
      'thead',
      'tbody',
      'th',
      'tr',
      'td',
      'img',
      'sup',
      'sub',
      'a',
      'blockquote',
    ],
    ALLOWED_ATTR: ['colspan', 'rowspan', 'src', 'alt'],
    ALLOWED_URI_REGEXP: /^data:image\/(?:jpeg|jpg|png|gif|webp);base64,/i,
  })
}

export async function pdf(data: Uint8Array) {
  const lib = await import('pdfjs-dist')
  lib.GlobalWorkerOptions.workerSrc = workerUrl
  const path = (name: string) =>
    new URL('../pdf/' + name + '/', document.baseURI).href
  return lib.getDocument({
    data: Uint8Array.from(data),
    cMapUrl: path('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: path('standard_fonts'),
    wasmUrl: path('wasm'),
    iccUrl: path('iccs'),
    useSystemFonts: true,
  }).promise
}

const colorLabel: Record<CellHighlightColor, string> = {
  blue: '标蓝/修改',
  red: '标红/异常',
  green: '标绿/确认',
  yellow: '标黄/待核',
  gray: '标灰',
}

async function normalizeImageToDataUrl(rawUrl: string): Promise<string | null> {
  if (/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(rawUrl)) {
    if (rawUrl.length <= 3_800_000) return rawUrl
  }
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, 1200 / Math.max(img.width || 1, img.height || 1))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return resolve(null)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const jpeg = canvas.toDataURL('image/jpeg', 0.78)
      resolve(jpeg.length <= 3_800_000 ? jpeg : null)
    }
    img.onerror = () => resolve(null)
    img.src = rawUrl
  })
}

export async function extract(
  cid: string,
  path: string,
  opts?: { visualPdf?: boolean; maxImages?: number },
): Promise<AiInput['extracts'][number]> {
  const ext = suffix(path),
    api = window.workspace.invoke
  const images: string[] = []
  const maxImages = Math.min(24, opts?.maxImages ?? 18)
  let text = ''

  if (imageExt.includes(ext)) return { path, images, text }
  if (ext === 'doc') text = await api('legacyWord', cid, path)
  else {
    const { data } = await api('read', cid, path)
    if (textExt.includes(ext)) text = decode(data)
    else if (sheetExt.includes(ext)) {
      const book = await sheets(data, ext)
      const emptyInspection: SheetInspection = { highlights: {}, images: [] }
      const inspection: SheetInspection =
        ext === 'xlsx'
          ? await api('inspectSheet', cid, path).catch(() => emptyInspection)
          : emptyInspection

      // Convert embedded sheet images (product photos / fabric swatches) so Codex can visually cross-check
      const imgAnchors: string[] = []
      for (const em of inspection.images) {
        if (!em.dataUrl || images.length >= maxImages) continue
        const normalized = await normalizeImageToDataUrl(em.dataUrl)
        if (normalized) {
          images.push(normalized)
          imgAnchors.push(
            `附图#${images.length} -> 工作表「${em.sheet}」第 ${em.row} 行第 ${em.col} 列`,
          )
        }
      }

      const formattedSheets = book.map((s) => {
        const hlByRow = new Map<number, string>()
        for (const h of inspection.highlights[s.name] || []) {
          hlByRow.set(h.row, `[${colorLabel[h.color]}:${h.cells.join(',')}]`)
        }
        const nonEmptyRows: string[] = []
        for (let r = 0; r < s.rows.length; r++) {
          const row = s.rows[r]
          // Trim trailing empty cells for compact token efficiency
          let lastNonEmpty = row.length - 1
          while (lastNonEmpty >= 0 && String(row[lastNonEmpty] ?? '').trim() === '')
            lastNonEmpty--
          if (lastNonEmpty < 0 && !hlByRow.has(r + 1)) continue
          const cells = row
            .slice(0, lastNonEmpty + 1)
            .map((c) => String(c ?? '').replace(/\s+/g, ' ').trim())
          const tag = hlByRow.get(r + 1) || ''
          nonEmptyRows.push(`R${r + 1}${tag}: ${cells.join(' | ')}`)
        }
        return (
          `工作表「${s.name}」（总行数 ${s.rows.length}，有效行 ${nonEmptyRows.length}）\n` +
          nonEmptyRows.join('\n')
        )
      })

      text =
        (imgAnchors.length
          ? '表格内嵌图片索引：\n' + imgAnchors.join('\n') + '\n\n'
          : '') + formattedSheets.join('\n\n')

      if (text.length > 260000) {
        text =
          text.slice(0, 255000) +
          '\n…（超长工作簿已保留前 25.5 万字符完整行，如需合并全量数据请使用 merge）'
      }
    } else if (ext === 'docx') text = await word(data, true)
    else if (ext === 'pdf') {
      const doc = await pdf(data)
      let skippedVisualPages = 0
      try {
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n)
          const content = await page.getTextContent()
          const line = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
          const needRender =
            line.trim().length < 25 ||
            Boolean(opts?.visualPdf) ||
            /\b(?:FB|MT|WD|W|ST|GL|ML)[-_ ]?\d{1,4}\b/i.test(line)
          text += `\n--- 第 ${n} / ${doc.numPages} 页 ---\n` + line
          if (needRender) {
            if (images.length < maxImages) {
              const canvas = document.createElement('canvas')
              const bounds = page.getViewport({ scale: 1 })
              const maxSide = opts?.visualPdf ? 1280 : 1450
              const viewport = page.getViewport({
                scale: Math.min(1.8, maxSide / Math.max(bounds.width, bounds.height)),
              })
              canvas.width = viewport.width
              canvas.height = viewport.height
              await page.render({ canvas, viewport }).promise
              const dataUrl = canvas.toDataURL('image/jpeg', 0.74)
              if (dataUrl.length <= 3_800_000) {
                images.push(dataUrl)
                text += `\n[已附本页高清视觉图 #${images.length}]`
              }
            } else {
              skippedVisualPages++
            }
          }
          page.cleanup()
        }
        if (skippedVisualPages > 0) {
          text += `\n（注：PDF 共 ${doc.numPages} 页，已附前 ${images.length} 页视觉图像，其余 ${skippedVisualPages} 页已提取完整文字）`
        }
      } finally {
        await doc.loadingTask.destroy()
      }
    } else throw Error('暂不支持作为 AI 附件：' + path)
  }
  if (text.length > 340000) {
    text = text.slice(0, 338000) + '\n…（超长文档已截断至 33.8 万字符）'
  }
  return { path, text, images }
}

import { inflateRawSync } from 'node:zlib'
import path from 'node:path'
import type {
  CellHighlightColor,
  SheetInspection,
} from '../shared/domain'
import type { Files } from './files'

const MAX_UNZIPPED_BYTES = 85 * 1024 * 1024

function unzipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  // Locate End of Central Directory (EOCD: 0x06054b50)
  let eocd = -1
  const minOffset = Math.max(0, buf.length - 65558)
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return entries

  const count = buf.readUInt16LE(eocd + 10)
  let cdOffset = buf.readUInt32LE(eocd + 16)
  let totalOut = 0

  for (let i = 0; i < count && cdOffset + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break
    const method = buf.readUInt16LE(cdOffset + 10)
    const compSize = buf.readUInt32LE(cdOffset + 20)
    const uncompSize = buf.readUInt32LE(cdOffset + 24)
    const nameLen = buf.readUInt16LE(cdOffset + 28)
    const extraLen = buf.readUInt16LE(cdOffset + 30)
    const commentLen = buf.readUInt16LE(cdOffset + 32)
    const localOffset = buf.readUInt32LE(cdOffset + 42)
    const name = buf
      .subarray(cdOffset + 46, cdOffset + 46 + nameLen)
      .toString('utf8')
      .replace(/\\/g, '/')
    cdOffset += 46 + nameLen + extraLen + commentLen

    if (
      name.endsWith('/') ||
      uncompSize > 25 * 1024 * 1024 ||
      totalOut + uncompSize > MAX_UNZIPPED_BYTES ||
      localOffset + 30 > buf.length
    )
      continue
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) continue
    const lNameLen = buf.readUInt16LE(localOffset + 26)
    const lExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen
    if (dataStart + compSize > buf.length) continue
    const raw = buf.subarray(dataStart, dataStart + compSize)
    try {
      let out: Buffer | undefined
      if (method === 0) out = Buffer.from(raw)
      else if (method === 8)
        out = inflateRawSync(raw, { maxOutputLength: 25 * 1024 * 1024 })
      if (out) {
        totalOut += out.length
        entries.set(name, out)
      }
    } catch {
      // Skip malformed entry
    }
  }
  return entries
}

function classifyRgb(hexRaw: string): CellHighlightColor | null {
  const clean = hexRaw.trim().replace(/^#/, '').toUpperCase()
  const rgb = clean.length === 8 ? clean.slice(2) : clean
  if (!/^[0-9A-F]{6}$/.test(rgb)) return null
  const r = parseInt(rgb.slice(0, 2), 16)
  const g = parseInt(rgb.slice(2, 4), 16)
  const b = parseInt(rgb.slice(4, 6), 16)
  // Ignore pure white / near-white / pure black backgrounds
  if ((r > 244 && g > 244 && b > 244) || (r < 18 && g < 18 && b < 18))
    return null
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max - min < 18) return r < 235 ? 'gray' : null
  if (b >= r + 25 && b >= g + 10) return 'blue'
  if (r >= g + 35 && r >= b + 35) return 'red'
  if (g >= r + 22 && g >= b + 20) return 'green'
  if (r > 200 && g > 175 && b < 150) return 'yellow'
  if (b > r && g > r) return 'blue'
  return null
}

function resolveZipTarget(baseFile: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const dir = path.posix.dirname(baseFile)
  return path.posix.normalize(path.posix.join(dir, target))
}

function parseRels(xml: string, ownerPath: string): Map<string, string> {
  const map = new Map<string, string>()
  const re = /<Relationship\b[^>]*>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    const tag = m[0]
    const id = tag.match(/\bId="([^"]+)"/i)?.[1]
    const target = tag.match(/\bTarget="([^"]+)"/i)?.[1]
    if (id && target) map.set(id, resolveZipTarget(ownerPath, target))
  }
  return map
}

export function inspectXlsxBuffer(
  rawBytes: Uint8Array,
  saveImage?: (ext: string, bytes: Uint8Array, hint: string) => string,
): SheetInspection {
  const entries = unzipEntries(Buffer.from(rawBytes))
  const result: SheetInspection = { highlights: {}, images: [] }
  if (!entries.size) return result

  // 1. Parse workbook sheet names -> worksheet XML paths
  const wbXml = entries.get('xl/workbook.xml')?.toString('utf8') || ''
  const wbRels = parseRels(
    entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '',
    'xl/workbook.xml',
  )
  const sheetList: Array<{ name: string; xmlPath: string }> = []
  const sheetRe = /<sheet\b[^>]*>/gi
  let sm: RegExpExecArray | null
  while ((sm = sheetRe.exec(wbXml)) !== null) {
    const tag = sm[0]
    const name = tag.match(/\bname="([^"]+)"/i)?.[1]
    const rid = tag.match(/\br:id="([^"]+)"/i)?.[1]
    const target = rid ? wbRels.get(rid) : undefined
    if (name && target) sheetList.push({ name, xmlPath: target })
  }

  // 2. Parse styles.xml -> map style index (s="N") to CellHighlightColor
  const styleColors = new Map<number, CellHighlightColor>()
  const stylesXml = entries.get('xl/styles.xml')?.toString('utf8') || ''
  if (stylesXml) {
    const fillColors: Array<CellHighlightColor | null> = []
    const fillsBlock = stylesXml.match(/<fills\b[^>]*>([\s\S]*?)<\/fills>/i)?.[1] || ''
    const fillRe = /<fill\b[^>]*>([\s\S]*?)<\/fill>/gi
    let fm: RegExpExecArray | null
    while ((fm = fillRe.exec(fillsBlock)) !== null) {
      const rgb = fm[1].match(/<fgColor\b[^>]*\brgb="([^"]+)"/i)?.[1]
      fillColors.push(rgb ? classifyRgb(rgb) : null)
    }
    const xfsBlock =
      stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i)?.[1] || ''
    const xfRe = /<xf\b[^>]*>/gi
    let xm: RegExpExecArray | null
    let xfIdx = 0
    while ((xm = xfRe.exec(xfsBlock)) !== null) {
      const fillId = Number(xm[0].match(/\bfillId="(\d+)"/i)?.[1] ?? -1)
      const color = fillId >= 0 ? fillColors[fillId] : null
      if (color) styleColors.set(xfIdx, color)
      xfIdx++
    }
  }

  // 3. Inspect each worksheet for highlighted rows & drawing anchors
  for (const sheet of sheetList) {
    const wsXml = entries.get(sheet.xmlPath)?.toString('utf8') || ''
    if (!wsXml) continue

    if (styleColors.size > 0) {
      const rowMap = new Map<
        number,
        { color: CellHighlightColor; cells: string[] }
      >()
      const cellRe = /<c\b([^>]*)>/gi
      let cm: RegExpExecArray | null
      while ((cm = cellRe.exec(wsXml)) !== null) {
        const attrs = cm[1]
        const sAttr = attrs.match(/\bs="(\d+)"/)?.[1]
        if (!sAttr) continue
        const color = styleColors.get(Number(sAttr))
        if (!color) continue
        const ref = attrs.match(/\br="([A-Z]+)(\d+)"/)
        if (!ref) continue
        const rowNum = Number(ref[2])
        const cur = rowMap.get(rowNum)
        if (!cur) rowMap.set(rowNum, { color, cells: [ref[0]] })
        else {
          if (cur.color === 'gray' && color !== 'gray') cur.color = color
          if (cur.cells.length < 12) cur.cells.push(ref[0])
        }
      }
      if (rowMap.size > 0) {
        result.highlights[sheet.name] = Array.from(rowMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([row, v]) => ({ row, color: v.color, cells: v.cells }))
      }
    }

    // Check worksheet relationships for drawings (embedded product/swatch images)
    const wsRelsPath =
      path.posix.dirname(sheet.xmlPath) +
      '/_rels/' +
      path.posix.basename(sheet.xmlPath) +
      '.rels'
    const wsRels = parseRels(
      entries.get(wsRelsPath)?.toString('utf8') || '',
      sheet.xmlPath,
    )
    const drawingRid = wsXml.match(/<drawing\b[^>]*\br:id="([^"]+)"/i)?.[1]
    const drawingPath = drawingRid ? wsRels.get(drawingRid) : undefined
    if (!drawingPath) continue

    const drawingXml = entries.get(drawingPath)?.toString('utf8') || ''
    const drawingRelsPath =
      path.posix.dirname(drawingPath) +
      '/_rels/' +
      path.posix.basename(drawingPath) +
      '.rels'
    const drawingRels = parseRels(
      entries.get(drawingRelsPath)?.toString('utf8') || '',
      drawingPath,
    )

    const anchorRe =
      /<(?:xdr:)?(?:twoCellAnchor|oneCellAnchor)\b[^>]*>([\s\S]*?)<\/(?:xdr:)?(?:twoCellAnchor|oneCellAnchor)>/gi
    let am: RegExpExecArray | null
    while ((am = anchorRe.exec(drawingXml)) !== null && result.images.length < 160) {
      const block = am[1]
      const fromBlock =
        block.match(/<(?:xdr:)?from>([\s\S]*?)<\/(?:xdr:)?from>/i)?.[1] || ''
      const col0 = Number(
        fromBlock.match(/<(?:xdr:)?col>(\d+)<\/(?:xdr:)?col>/i)?.[1] ?? -1,
      )
      const row0 = Number(
        fromBlock.match(/<(?:xdr:)?row>(\d+)<\/(?:xdr:)?row>/i)?.[1] ?? -1,
      )
      const embedId = block.match(/<(?:a:)?blip\b[^>]*\br:embed="([^"]+)"/i)?.[1]
      if (row0 < 0 || !embedId) continue
      const mediaPath = drawingRels.get(embedId)
      if (!mediaPath) continue
      const imgBuf = entries.get(mediaPath)
      if (!imgBuf || imgBuf.length > 8 * 1024 * 1024) continue
      const ext = path.posix.extname(mediaPath).replace(/^\./, '').toLowerCase()
      if (!['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) continue
      const row1Based = row0 + 1
      const col1Based = Math.max(1, col0 + 1)
      const savedPath = saveImage
        ? saveImage(ext, imgBuf, `${sheet.name}-R${row1Based}`)
        : undefined
      const mime = ext === 'jpg' ? 'jpeg' : ext
      const dataUrl =
        !savedPath && imgBuf.length <= 600 * 1024 && result.images.length < 24
          ? `data:image/${mime};base64,${imgBuf.toString('base64')}`
          : undefined
      result.images.push({
        sheet: sheet.name,
        row: row1Based,
        col: col1Based,
        ext,
        savedPath,
        dataUrl,
      })
    }
  }

  return result
}

export function inspectClientSheet(
  files: Files,
  cid: string,
  rel: string,
  saveImagesDir?: string,
): SheetInspection {
  const { data } = files.read(cid, rel, 60 * 1024 * 1024)
  if (!saveImagesDir) return inspectXlsxBuffer(data)
  files.ensureDir(cid, saveImagesDir)
  return inspectXlsxBuffer(data, (ext, bytes, hint) => {
    const cleanHint = hint.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 50)
    const uniqueRel = files.unique(cid, saveImagesDir, `提取图-${cleanHint}.${ext}`)
    const fileName = uniqueRel.split('/').pop()!
    return files.create(cid, saveImagesDir, fileName, bytes)
  })
}

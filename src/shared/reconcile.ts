import type {
  BoqItem,
  CellHighlightColor,
  EmbeddedSheetImage,
} from './domain'

export type RawCell = string | number | boolean | null

export type ColumnMapping = {
  headerRow: number
  areaCol: number
  codeCol: number
  nameCol: number
  nameZhCol: number
  specCol: number
  materialCol: number
  qtyCol: number
  unitCol: number
  priceCol: number
  costCol: number
  notesCol: number
}

export type MaterialEntry = {
  code: string
  rawEn: string
  zh: string
  source: string
}

export type ConsistencyIssue = {
  severity: 'error' | 'warn'
  kind: 'same_item_diff_price' | 'material_conflict' | 'missing_data'
  title: string
  detail: string
  rows: number[]
}

export type BoqDiffEntry = {
  status: 'added' | 'removed' | 'modified' | 'unchanged'
  key: string
  oldItem?: BoqItem
  newItem?: BoqItem
  mergedItem?: BoqItem
  changes: string[]
  unmarkedChange: boolean
  highlighted?: CellHighlightColor
  priceChangedNeedsReview: boolean
}

export type PoCheckEntry = {
  status: 'matched' | 'mismatch' | 'po_only' | 'quote_only'
  code: string
  quoteItem?: BoqItem
  poItem?: BoqItem
  issues: string[]
  quoteSubtotal: number
  poSubtotal: number
}

const norm = (s: unknown) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')

const normCode = (s: unknown) =>
  String(s ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, '-')

const parseNum = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const cleaned = String(v ?? '')
    .trim()
    .replace(/^(?:[￥¥$€£]|HK\$|USD|EUR|CNY|QAR|GBP)\s*/i, '')
    .replace(/,/g, '')
  const m = cleaned.match(/-?\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : 0
}

const toCentsSafe = (v: unknown): number => {
  const n = parseNum(v)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.round(n * 100)
}

export function detectColumns(rows: RawCell[][]): ColumnMapping {
  let bestRow = 0
  let bestScore = -1
  const patterns: Record<keyof Omit<ColumnMapping, 'headerRow'>, RegExp> = {
    areaCol: /\b(area|room|zone|location|space|floor|villa)\b|区域|房型|位置|空间|楼层/i,
    codeCol:
      /\b(item\s*no|item\s*code|code|tag|ref|model|sku|id)\b|产品编号|编号|型号|代码|货号/i,
    nameCol:
      /\b(item\s*name|product|item|title|furniture|name)\b|英文品名|产品名称|品名|项目名称/i,
    nameZhCol: /中文品名|中文名称|品名\(中\)/i,
    specCol:
      /\b(description|spec|specification|dimension|size|w\s*\*\s*d|mm)\b|规格|尺寸|描述|说明/i,
    materialCol:
      /\b(material|finish|fabric|upholstery|color|colour|swatch|cut\s*sheet)\b|材质|面料|木皮|颜色|色板|饰面/i,
    qtyCol: /\b(qty|quantity|q'ty|count|pcs)\b|数量/i,
    unitCol: /\b(uom)\b|^(?:unit|units|单位)$/i,
    priceCol:
      /\b(unit\s*price|price|rate|exw|fob|usd|amount\/unit)\b|单价|报价单价|美金单价/i,
    costCol: /\b(cost|factory\s*price|rmb\s*cost)\b|工厂价|成本|人民币单价|进价/i,
    notesCol: /\b(remark|remarks|note|notes|comment)\b|备注|说明/i,
  }

  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const row = rows[r] || []
    let score = 0
    for (const cell of row) {
      const s = norm(cell)
      if (!s || s.length > 60) continue
      if (Object.values(patterns).some((re) => re.test(s))) score += 2
    }
    if (score > bestScore) {
      bestScore = score
      bestRow = r
    }
  }

  const header = (rows[bestRow] || []).map((c) => norm(c))
  const findCol = (re: RegExp, exclude: number[] = []) => {
    for (let i = 0; i < header.length; i++) {
      if (exclude.includes(i)) continue
      if (header[i] && re.test(header[i])) return i
    }
    return -1
  }

  const codeCol = findCol(patterns.codeCol)
  const areaCol = findCol(patterns.areaCol, [codeCol])
  const nameZhCol = findCol(patterns.nameZhCol, [codeCol, areaCol])
  const nameCol = findCol(patterns.nameCol, [codeCol, areaCol, nameZhCol])
  const materialCol = findCol(patterns.materialCol, [codeCol, nameCol])
  const specCol = findCol(patterns.specCol, [codeCol, nameCol, materialCol])
  const qtyCol = findCol(patterns.qtyCol, [codeCol, specCol])
  const costCol = findCol(patterns.costCol, [qtyCol, codeCol])
  const priceCol = findCol(patterns.priceCol, [qtyCol, codeCol, costCol])
  const unitCol = findCol(patterns.unitCol, [qtyCol, codeCol, costCol, priceCol])
  const notesCol = findCol(patterns.notesCol, [specCol, nameCol, priceCol, costCol])

  return {
    headerRow: bestRow,
    areaCol,
    codeCol,
    nameCol,
    nameZhCol,
    specCol,
    materialCol,
    qtyCol,
    unitCol,
    priceCol,
    costCol,
    notesCol,
  }
}

// Extracts material finish tags like MT-01, W-04, W05, FB-329, ST-02, GL-01, ML-03, PT-01, L-02
const MATERIAL_CODE_RE =
  /\b(?:MT|FB|WD|W|ST|GL|ML|PT|LT|L|FA|leather|wood|metal|stone|fabric)[-_ ]?\d{1,4}[A-Z]?\b/gi

export function extractMaterialCodesFromText(text: string): string[] {
  const matches = text.match(MATERIAL_CODE_RE) || []
  return Array.from(new Set(matches.map((m) => normCode(m))))
}

export function extractDimensionsFromText(rawEn: string): string {
  if (!rawEn.trim()) return ''
  const dims =
    rawEn.match(
      /(?:[WDHL]\s*\d{2,5}\s*[*xX×]\s*)+\s*[WDHL]?\s*\d{2,5}\s*(?:mm|cm|")?/gi,
    ) ||
    rawEn.match(
      /\b\d{3,5}\s*[*xX×]\s*\d{3,5}(?:\s*[*xX×]\s*\d{2,5})?\s*(?:mm|cm)?\b/gi,
    ) ||
    []
  return dims.map((d) => `尺寸:${d.trim()}`).join('；')
}

export function extractMaterialDictionary(
  sources: Array<{ name: string; text: string }>,
): Map<string, MaterialEntry> {
  const dict = new Map<string, MaterialEntry>()
  const linePattern =
    /\b((?:MT|FB|WD|W|ST|GL|ML|PT|LT|L|FA)[-_ ]?\d{1,4}[A-Z]?)\b[\s:：\-–—|]+([^\n\r]{3,160})/gi
  for (const src of sources) {
    const lines = src.text.split(/\r?\n/)
    for (const line of lines) {
      linePattern.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = linePattern.exec(line)) !== null) {
        const code = normCode(m[1])
        const desc = norm(m[2]).replace(/^[,;:|]+/, '').trim()
        if (!desc || desc.length < 2) continue
        const existing = dict.get(code)
        if (!existing || desc.length > existing.rawEn.length) {
          dict.set(code, {
            code,
            rawEn: desc,
            zh: desc,
            source: src.name,
          })
        }
      }
    }
  }
  return dict
}

export function parseBoqMatrix(
  rows: RawCell[][],
  options?: {
    mapping?: Partial<ColumnMapping>
    highlights?: Array<{ row: number; color: CellHighlightColor }>
    images?: EmbeddedSheetImage[]
    cutSheetDict?: Map<string, MaterialEntry>
  },
): { items: BoqItem[]; mapping: ColumnMapping } {
  const detected = detectColumns(rows)
  const mapping: ColumnMapping = { ...detected, ...options?.mapping }
  const hlMap = new Map<number, CellHighlightColor>()
  for (const h of options?.highlights || []) hlMap.set(h.row, h.color)
  const imgByRow = new Map<number, string>()
  for (const img of options?.images || []) {
    if (img.savedPath && !imgByRow.has(img.row)) imgByRow.set(img.row, img.savedPath)
  }
  const items: BoqItem[] = []
  let currentArea = ''

  for (let r = mapping.headerRow + 1; r < rows.length; r++) {
    const row = rows[r] || []
    const nonEmpty = row.map(norm).filter(Boolean)
    if (!nonEmpty.length) continue

    const get = (col: number) => (col >= 0 && col < row.length ? norm(row[col]) : '')
    const rawCode = get(mapping.codeCol)
    const rawName = get(mapping.nameCol)
    const rawNameZh = get(mapping.nameZhCol)
    const rawSpec = get(mapping.specCol)
    const rawMat = get(mapping.materialCol)
    const rawArea = get(mapping.areaCol)
    const rawQty = mapping.qtyCol >= 0 ? row[mapping.qtyCol] : ''
    const qty = parseNum(rawQty)

    // Detect section divider rows (e.g. "1-2 BEDROOM VILLA" or "MAIN DINING AREA")
    if (
      nonEmpty.length <= 2 &&
      !rawCode &&
      qty === 0 &&
      nonEmpty[0].length <= 64 &&
      !/total|subtotal|合计|小计|remarks|payment/i.test(nonEmpty[0])
    ) {
      currentArea = nonEmpty[0]
      continue
    }

    // Skip summary / footer rows
    const joined = nonEmpty.join(' ')
    if (
      !rawCode &&
      /^(sub\s*total|grand\s*total|total\s*amount|合计|总计|备注|terms)/i.test(
        joined,
      )
    )
      continue
    if (!rawCode && !rawName && !rawSpec) continue
    if (!rawCode && qty <= 0 && !rawSpec && !rawMat) continue

    const combinedSpec = [rawSpec, rawMat].filter(Boolean).join(' | ')
    const codes = extractMaterialCodesFromText(
      [rawMat, rawSpec, rawName].join(' '),
    )
    const materialCode = rawMat && codes.length === 0 ? rawMat : codes.join(', ')

    const matchedMaterials = codes
      .map((c) => options?.cutSheetDict?.get(c))
      .filter((x): x is MaterialEntry => Boolean(x))

    const dimsText = extractDimensionsFromText(combinedSpec || rawName)
    const matZh = matchedMaterials
      .map((m) => `${m.code}: ${m.zh}`)
      .join('；')
    const specZh = [matZh, dimsText].filter(Boolean).join(' | ')

    const excelRow1Based = r + 1
    items.push({
      id: `item-${excelRow1Based}-${Math.random().toString(36).slice(2, 7)}`,
      area: rawArea || currentArea,
      code: rawCode || `ROW-${items.length + 1}`,
      nameEn: rawName || rawSpec.slice(0, 60),
      nameZh: rawNameZh,
      materialCode,
      specEn: combinedSpec,
      specZh,
      qty: qty > 0 ? qty : 1,
      unit: get(mapping.unitCol) || 'pcs',
      costCny: mapping.costCol >= 0 ? toCentsSafe(row[mapping.costCol]) : 0,
      unitPrice: mapping.priceCol >= 0 ? toCentsSafe(row[mapping.priceCol]) : 0,
      imagePath: imgByRow.get(excelRow1Based) || '',
      highlight: hlMap.get(excelRow1Based) || '',
      notes: get(mapping.notesCol),
    })
  }

  return { items, mapping }
}

export function diffBoqVersions(
  oldItems: BoqItem[],
  newItems: BoqItem[],
  matchByArea = false,
): {
  entries: BoqDiffEntry[]
  migratedItems: BoqItem[]
  stats: {
    added: number
    removed: number
    modified: number
    unchanged: number
    unmarked: number
  }
} {
  const keyOf = (item: BoqItem, idx: number) => {
    const code = normCode(item.code || item.nameEn || item.nameZh || `IDX-${idx}`)
    return matchByArea && item.area
      ? `${normCode(item.area)}::${code}`
      : code
  }

  const oldBuckets = new Map<string, BoqItem[]>()
  oldItems.forEach((item, i) => {
    const k = keyOf(item, i)
    const list = oldBuckets.get(k) || []
    list.push(item)
    oldBuckets.set(k, list)
  })

  const entries: BoqDiffEntry[] = []
  const migratedItems: BoqItem[] = []

  newItems.forEach((nItem, i) => {
    const k = keyOf(nItem, i)
    const bucket = oldBuckets.get(k)
    const oItem = bucket?.shift()
    const hl = (nItem.highlight || undefined) as CellHighlightColor | undefined

    if (!oItem) {
      const merged: BoqItem = {
        ...nItem,
        notes: [nItem.notes, '[新版新增项]'].filter(Boolean).join(' '),
      }
      entries.push({
        status: 'added',
        key: k,
        newItem: nItem,
        mergedItem: merged,
        changes: ['新版新增产品项'],
        unmarkedChange: !hl,
        highlighted: hl,
        priceChangedNeedsReview: true,
      })
      migratedItems.push(merged)
      return
    }

    const changes: string[] = []
    if ((oItem.qty || 0) !== (nItem.qty || 0))
      changes.push(`数量: ${oItem.qty} → ${nItem.qty}`)
    if (normCode(oItem.materialCode) !== normCode(nItem.materialCode))
      changes.push(
        `材质编号: ${oItem.materialCode || '无'} → ${nItem.materialCode || '无'}`,
      )
    if (
      norm(oItem.specEn).toLowerCase() !== norm(nItem.specEn).toLowerCase() &&
      Boolean(oItem.specEn || nItem.specEn)
    )
      changes.push(`规格材质: "${oItem.specEn || '—'}" → "${nItem.specEn || '—'}"`)
    if (
      norm(oItem.nameEn).toLowerCase() !== norm(nItem.nameEn).toLowerCase() &&
      Boolean(oItem.nameEn && nItem.nameEn)
    )
      changes.push(`品名: "${oItem.nameEn}" → "${nItem.nameEn}"`)
    if (
      norm(oItem.area).toLowerCase() !== norm(nItem.area).toLowerCase() &&
      Boolean(oItem.area && nItem.area)
    )
      changes.push(`区域: "${oItem.area}" → "${nItem.area}"`)

    const specOrMatChanged = changes.some(
      (c) => c.startsWith('材质') || c.startsWith('规格') || c.startsWith('品名'),
    )

    // Migrate previous costCny & unitPrice automatically when new table left price blank!
    const inheritedUnitPrice =
      nItem.unitPrice > 0 ? nItem.unitPrice : oItem.unitPrice
    const inheritedCost =
      (nItem.costCny || 0) > 0 ? nItem.costCny : oItem.costCny
    const reviewNote = specOrMatChanged
      ? '[材质/规格有变，请复核已迁移旧单价]'
      : ''

    const merged: BoqItem = {
      ...nItem,
      nameZh: nItem.nameZh || oItem.nameZh,
      specZh: specOrMatChanged
        ? nItem.specZh || oItem.specZh
        : oItem.specZh || nItem.specZh,
      costCny: inheritedCost,
      unitPrice: inheritedUnitPrice,
      manualPrice: oItem.manualPrice,
      factory: nItem.factory || oItem.factory,
      imagePath: nItem.imagePath || oItem.imagePath,
      notes: [nItem.notes, reviewNote].filter(Boolean).join(' '),
    }
    migratedItems.push(merged)

    if (changes.length === 0) {
      entries.push({
        status: 'unchanged',
        key: k,
        oldItem: oItem,
        newItem: nItem,
        mergedItem: merged,
        changes: [],
        unmarkedChange: false,
        highlighted: hl,
        priceChangedNeedsReview: false,
      })
    } else {
      entries.push({
        status: 'modified',
        key: k,
        oldItem: oItem,
        newItem: nItem,
        mergedItem: merged,
        changes,
        unmarkedChange: !hl,
        highlighted: hl,
        priceChangedNeedsReview: specOrMatChanged,
      })
    }
  })

  for (const [k, remaining] of oldBuckets.entries()) {
    for (const oItem of remaining) {
      entries.push({
        status: 'removed',
        key: k,
        oldItem: oItem,
        changes: ['新版已删除/取消该项'],
        unmarkedChange: true,
        priceChangedNeedsReview: false,
      })
    }
  }

  return {
    entries,
    migratedItems,
    stats: {
      added: entries.filter((e) => e.status === 'added').length,
      removed: entries.filter((e) => e.status === 'removed').length,
      modified: entries.filter((e) => e.status === 'modified').length,
      unchanged: entries.filter((e) => e.status === 'unchanged').length,
      unmarked: entries.filter(
        (e) => (e.status === 'modified' || e.status === 'added') && e.unmarkedChange,
      ).length,
    },
  }
}

export function verifyPoAgainstQuote(
  quoteItems: BoqItem[],
  poItems: BoqItem[],
): {
  entries: PoCheckEntry[]
  quoteTotal: number
  poTotal: number
  matchedCount: number
  mismatchCount: number
} {
  const poMap = new Map<string, BoqItem[]>()
  for (const item of poItems) {
    const k = normCode(item.code || item.nameEn || item.nameZh)
    const arr = poMap.get(k) || []
    arr.push(item)
    poMap.set(k, arr)
  }

  const entries: PoCheckEntry[] = []
  let quoteTotal = 0
  let poTotal = 0

  for (const qItem of quoteItems) {
    const k = normCode(qItem.code || qItem.nameEn || qItem.nameZh)
    const qSub = Math.round((qItem.unitPrice || 0) * (qItem.qty || 0))
    quoteTotal += qSub
    const bucket = poMap.get(k)
    const pItem = bucket?.shift()
    if (!pItem) {
      entries.push({
        status: 'quote_only',
        code: qItem.code || k,
        quoteItem: qItem,
        issues: ['报价单有此项，但客户采购单(PO)缺失'],
        quoteSubtotal: qSub,
        poSubtotal: 0,
      })
      continue
    }
    const pSub = Math.round((pItem.unitPrice || 0) * (pItem.qty || 0))
    poTotal += pSub
    const issues: string[] = []
    if ((qItem.qty || 0) !== (pItem.qty || 0))
      issues.push(`数量不符：报价 ${qItem.qty} vs PO ${pItem.qty}`)
    if ((qItem.unitPrice || 0) !== (pItem.unitPrice || 0))
      issues.push(
        `单价不符：报价 ${(qItem.unitPrice / 100).toFixed(2)} vs PO ${(pItem.unitPrice / 100).toFixed(2)}`,
      )
    if (qSub !== pSub)
      issues.push(
        `小计差额：${((pSub - qSub) / 100).toFixed(2)}`,
      )
    entries.push({
      status: issues.length ? 'mismatch' : 'matched',
      code: qItem.code || pItem.code || k,
      quoteItem: qItem,
      poItem: pItem,
      issues,
      quoteSubtotal: qSub,
      poSubtotal: pSub,
    })
  }

  for (const [k, list] of poMap.entries()) {
    for (const pItem of list) {
      const pSub = Math.round((pItem.unitPrice || 0) * (pItem.qty || 0))
      poTotal += pSub
      entries.push({
        status: 'po_only',
        code: pItem.code || k,
        poItem: pItem,
        issues: ['客户 PO 新增了原报价单没有的条目'],
        quoteSubtotal: 0,
        poSubtotal: pSub,
      })
    }
  }

  return {
    entries,
    quoteTotal,
    poTotal,
    matchedCount: entries.filter((e) => e.status === 'matched').length,
    mismatchCount: entries.filter((e) => e.status !== 'matched').length,
  }
}

export function auditTableConsistency(items: BoqItem[]): ConsistencyIssue[] {
  const issues: ConsistencyIssue[] = []

  // 1. Same product code (or same product name + material) across areas/rooms with different unit prices!
  const byProduct = new Map<
    string,
    Array<{ idx: number; item: BoqItem }>
  >()
  items.forEach((item, idx) => {
    const key = normCode(item.code)
      ? `CODE:${normCode(item.code)}`
      : norm(item.nameEn || item.nameZh)
        ? `NAME:${norm(item.nameEn || item.nameZh).toUpperCase()}|MAT:${normCode(item.materialCode)}`
        : ''
    if (!key) return
    const list = byProduct.get(key) || []
    list.push({ idx: idx + 1, item })
    byProduct.set(key, list)
  })

  for (const [, group] of byProduct.entries()) {
    const priced = group.filter((g) => g.item.unitPrice > 0)
    const distinctPrices = Array.from(
      new Set(priced.map((g) => g.item.unitPrice)),
    )
    if (distinctPrices.length > 1) {
      const label =
        group[0].item.code || group[0].item.nameEn || group[0].item.nameZh || '未命名产品'
      const detail = priced
        .map(
          (g) =>
            `第${g.idx}行(${g.item.area || '默认区域'}): ${(g.item.unitPrice / 100).toFixed(2)}`,
        )
        .join(' vs ')
      issues.push({
        severity: 'error',
        kind: 'same_item_diff_price',
        title: `同品异价预警：${label}`,
        detail: `同一产品在不同区域/行出现了 ${distinctPrices.length} 种不同单价 — ${detail}`,
        rows: priced.map((g) => g.idx),
      })
    }
  }

  // 2. Material code consistency check: same material code mapped to conflicting descriptions
  const byMatCode = new Map<
    string,
    Array<{ idx: number; spec: string }>
  >()
  items.forEach((item, idx) => {
    const codes = extractMaterialCodesFromText(
      item.materialCode || item.specEn || '',
    )
    if (codes.length === 1 && item.specEn) {
      const cleanedSpec = norm(
        item.specEn.replace(MATERIAL_CODE_RE, '').replace(/[|:;,-]+/g, ' '),
      )
      if (cleanedSpec.length >= 4) {
        const list = byMatCode.get(codes[0]) || []
        list.push({ idx: idx + 1, spec: cleanedSpec })
        byMatCode.set(codes[0], list)
      }
    }
  })

  for (const [code, entries] of byMatCode.entries()) {
    const uniqueSpecs = Array.from(
      new Set(entries.map((e) => e.spec.toLowerCase())),
    )
    if (uniqueSpecs.length > 1) {
      issues.push({
        severity: 'warn',
        kind: 'material_conflict',
        title: `材质编号描述不一致：${code}`,
        detail: `代号 ${code} 在不同行出现了不同的材质/规格描述：${entries
          .slice(0, 3)
          .map((e) => `第${e.idx}行"${e.spec.slice(0, 40)}"`)
          .join(' vs ')}`,
        rows: entries.map((e) => e.idx),
      })
    }
  }

  // 3. Zero quantity or missing unit price rows
  const zeroPriceRows = items
    .map((it, idx) => ({ it, row: idx + 1 }))
    .filter((x) => x.it.unitPrice <= 0 || x.it.qty <= 0)
  if (zeroPriceRows.length > 0) {
    issues.push({
      severity: 'warn',
      kind: 'missing_data',
      title: `存在 ${zeroPriceRows.length} 行未填单价或数量为 0`,
      detail: `行号：${zeroPriceRows
        .slice(0, 12)
        .map((x) => `第${x.row}行(${x.it.code || x.it.nameEn || '无编号'})`)
        .join('、')}${zeroPriceRows.length > 12 ? ' 等' : ''}`,
      rows: zeroPriceRows.map((x) => x.row),
    })
  }

  return issues
}

import {
  currencyInfo,
  decimal,
  formatMoney,
  today,
  type BoqItem,
  type Client,
  type Currency,
  type QuoteData,
} from '../../shared/domain'

const safeFilePart = (s: string) =>
  s
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 72) || '单据'

// Customer Quotation / PI Excel Template Renderer
// Isolated layout adapter so custom .xlsx quotation templates can be plugged in 1:1.
export async function exportQuoteOrPiXlsx(
  mode: 'quotation' | 'pi',
  quote: QuoteData & { id?: string; version?: number },
  client: Client,
): Promise<{ name: string; bytes: Uint8Array }> {
  const XLSX = await import('@e965/xlsx')
  const cur: Currency = quote.currency || 'USD'
  const sym = currencyInfo[cur].symbol
  const isPi = mode === 'pi'
  const docNo = isPi
    ? quote.piNumber?.trim() || 'PI-' + quote.number
    : quote.number

  const rows: (string | number)[][] = [
    [isPi ? 'PROFORMA INVOICE' : 'QUOTATION'],
    [],
    [
      'TO (Customer):',
      client.name,
      '',
      '',
      isPi ? 'PI No.:' : 'Quotation No.:',
      docNo,
    ],
    [
      'Attn / Contact:',
      [client.contact, client.phone].filter(Boolean).join(' / ') || '-',
      '',
      '',
      'Date:',
      quote.date || today(),
    ],
    [
      'Project:',
      quote.project,
      '',
      '',
      isPi ? 'Client PO No.:' : 'Trade Terms:',
      isPi ? quote.clientPoNumber || '-' : quote.tradeTerms || 'EXW',
    ],
    [
      'Address:',
      client.address || '-',
      '',
      '',
      'Currency:',
      `${cur} (${sym.trim()})`,
    ],
    [],
  ]

  const headerRowIdx = rows.length // 0-based index of BOQ table header
  rows.push([
    'Item No.',
    'Area / Location',
    'Product Code',
    'Item Description & Material Specification',
    'Material Ref',
    'Qty',
    'Unit',
    `Unit Price (${cur})`,
    `Total Amount (${cur})`,
    'Remarks',
  ])

  const items: BoqItem[] =
    quote.items && quote.items.length > 0
      ? quote.items
      : [
          {
            id: 'summary-1',
            area: '',
            code: quote.number,
            nameEn: quote.project,
            specEn: quote.details,
            qty: 1,
            unit: 'lot',
            unitPrice: isPi && quote.deal > 0 ? quote.deal : quote.amount,
          },
        ]

  const firstItemExcelRow = headerRowIdx + 2 // 1-based Excel row
  items.forEach((it, idx) => {
    const uPrice = Number(((it.unitPrice || 0) / 100).toFixed(2))
    const lineTotal = Number(
      (((it.unitPrice || 0) * (it.qty || 0)) / 100).toFixed(2),
    )
    const desc = [
      it.nameEn || it.nameZh,
      it.specEn || it.specZh,
      it.imagePath ? `[Image: ${it.imagePath.split('/').pop()}]` : '',
    ]
      .filter(Boolean)
      .join('\n')
    rows.push([
      idx + 1,
      it.area || '',
      it.code || '',
      desc,
      it.materialCode || '',
      it.qty || 0,
      it.unit || 'pcs',
      uPrice,
      lineTotal,
      it.notes || '',
    ])
  })

  const lastItemExcelRow = firstItemExcelRow + items.length - 1
  const totalExcelRow = lastItemExcelRow + 1
  const grandTotal = Number(
    (((isPi && quote.deal > 0 ? quote.deal : quote.amount) || 0) / 100).toFixed(
      2,
    ),
  )

  rows.push(['', '', '', '', 'TOTAL:', 0, '', '', grandTotal, ''])
  rows.push([])

  if (quote.tradeTerms) {
    rows.push(['Trade Terms:', quote.tradeTerms])
  }
  if (quote.paymentTerms) {
    rows.push(['Payment Terms:', quote.paymentTerms])
  }
  if (isPi && quote.plans?.length) {
    rows.push(['Payment Schedule:'])
    quote.plans.forEach((p, idx) => {
      rows.push([
        `  Stage ${idx + 1}`,
        p.title || `Installment ${idx + 1}`,
        p.piNumber || docNo,
        p.due ? `Due: ${p.due}` : '',
        formatMoney(p.amount, cur),
      ])
    })
  }
  if (quote.notes) {
    rows.push(['Remarks:', quote.notes])
  }

  const ws = XLSX.utils.aoa_to_sheet(rows)

  // Inject live Excel formulas for row amounts & grand total
  for (let i = 0; i < items.length; i++) {
    const r1 = firstItemExcelRow + i
    const cellRef = XLSX.utils.encode_cell({ r: r1 - 1, c: 8 })
    if (ws[cellRef]) {
      ws[cellRef].f = `ROUND(F${r1}*H${r1},2)`
    }
  }
  const qtySumRef = XLSX.utils.encode_cell({ r: totalExcelRow - 1, c: 5 })
  if (ws[qtySumRef]) {
    ws[qtySumRef].f = `SUM(F${firstItemExcelRow}:F${lastItemExcelRow})`
  }
  const totalCellRef = XLSX.utils.encode_cell({ r: totalExcelRow - 1, c: 8 })
  if (ws[totalCellRef] && quote.items && quote.items.length > 0) {
    ws[totalCellRef].f = `SUM(I${firstItemExcelRow}:I${lastItemExcelRow})`
  }

  ws['!cols'] = [
    { wch: 8 },
    { wch: 16 },
    { wch: 14 },
    { wch: 46 },
    { wch: 16 },
    { wch: 8 },
    { wch: 8 },
    { wch: 16 },
    { wch: 18 },
    { wch: 24 },
  ]
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 9 } }]

  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    book,
    ws,
    isPi ? 'Proforma Invoice' : 'Quotation',
  )
  const bytes = new Uint8Array(
    XLSX.write(book, { type: 'array', bookType: 'xlsx' }),
  )
  const prefix = isPi ? 'PI' : 'Quotation'
  return {
    name: `${prefix}-${safeFilePart(docNo)}-${safeFilePart(quote.project)}.xlsx`,
    bytes,
  }
}

export async function exportQuoteOrPiDocx(
  mode: 'quotation' | 'pi',
  quote: QuoteData,
  client: Client,
): Promise<{ name: string; bytes: Uint8Array }> {
  const {
    Document,
    Paragraph,
    TextRun,
    Table,
    TableRow,
    TableCell,
    WidthType,
    Packer,
  } = await import('docx')
  const cur: Currency = quote.currency || 'USD'
  const isPi = mode === 'pi'
  const docNo = isPi
    ? quote.piNumber?.trim() || 'PI-' + quote.number
    : quote.number

  const cell = (text: string, bold = false) =>
    new TableCell({
      children: [
        new Paragraph({
          children: [new TextRun({ text, bold, size: 18 })],
        }),
      ],
    })

  const items: BoqItem[] =
    quote.items && quote.items.length > 0
      ? quote.items
      : [
          {
            id: '1',
            code: quote.number,
            nameEn: quote.project,
            specEn: quote.details,
            qty: 1,
            unit: 'lot',
            unitPrice: isPi && quote.deal > 0 ? quote.deal : quote.amount,
          },
        ]

  const tableRows = [
    new TableRow({
      children: [
        cell('No.', true),
        cell('Area', true),
        cell('Code', true),
        cell('Specification', true),
        cell('Qty', true),
        cell(`Unit Price (${cur})`, true),
        cell(`Amount (${cur})`, true),
      ],
    }),
    ...items.map(
      (it, idx) =>
        new TableRow({
          children: [
            cell(String(idx + 1)),
            cell(it.area || '-'),
            cell(it.code || '-'),
            cell(
              [it.nameEn || it.nameZh, it.materialCode, it.specEn]
                .filter(Boolean)
                .join(' | '),
            ),
            cell(`${it.qty} ${it.unit || 'pcs'}`),
            cell(decimal(it.unitPrice || 0)),
            cell(decimal(Math.round((it.unitPrice || 0) * (it.qty || 0)))),
          ],
        }),
    ),
  ]

  const lines: InstanceType<typeof Paragraph>[] = [
    new Paragraph({
      spacing: { after: 180 },
      children: [
        new TextRun({
          text: isPi ? 'PROFORMA INVOICE' : 'QUOTATION',
          bold: true,
          size: 30,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: `Customer: ${client.name}    |    ${isPi ? 'PI No.' : 'Quote No.'}: ${docNo}    |    Date: ${quote.date}`,
          size: 20,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `Project: ${quote.project}    |    Client PO: ${quote.clientPoNumber || '-'}    |    Terms: ${quote.tradeTerms || 'EXW'}`,
          size: 20,
        }),
      ],
    }),
  ]

  const postLines: InstanceType<typeof Paragraph>[] = [
    new Paragraph({
      spacing: { before: 200, after: 140 },
      children: [
        new TextRun({
          text: `TOTAL: ${formatMoney(isPi && quote.deal > 0 ? quote.deal : quote.amount, cur)}`,
          bold: true,
          size: 24,
        }),
      ],
    }),
  ]
  if (quote.paymentTerms) {
    postLines.push(
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({
            text: `Payment Terms: ${quote.paymentTerms}`,
            size: 19,
          }),
        ],
      }),
    )
  }
  if (quote.notes) {
    postLines.push(
      new Paragraph({
        spacing: { before: 80 },
        children: [
          new TextRun({
            text: `Remarks: ${quote.notes}`,
            size: 18,
          }),
        ],
      }),
    )
  }

  const doc = new Document({
    sections: [
      {
        children: [
          ...lines,
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
          }),
          ...postLines,
        ],
      },
    ],
  })
  const bytes = new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer())
  const prefix = isPi ? 'PI' : 'Quotation'
  return {
    name: `${prefix}-${safeFilePart(docNo)}-${safeFilePart(quote.project)}.docx`,
    bytes,
  }
}

// 工厂中英双语询价单：自动隐藏终端客户名称与一切美金/外币对外报价及利润率
export async function exportFactoryInquiryXlsx(
  projectCode: string,
  items: BoqItem[],
): Promise<{ name: string; bytes: Uint8Array }> {
  const XLSX = await import('@e965/xlsx')
  const rows: (string | number)[][] = [
    [`定制项目 · 工厂中文/双语询价单（项目代号：${projectCode}）`],
    [
      `生成日期：${today()}  |  报价要求：请填写含包装出厂人民币单价（¥）、材质工艺确认及生产交期（注：本表已自动脱敏终端客户与外币信息）`,
    ],
    [],
    [
      '序号',
      '使用区域/房型',
      '产品编号',
      '中文品名',
      '英文品名',
      '材质代号',
      '中文尺寸与解析后材质工艺要求',
      '英文原版规格参考',
      '数量',
      '单位',
      '参考图附件',
      '工厂人民币单价(¥)',
      '工厂人民币小计(¥)',
      '承接工厂/交期备注',
    ],
  ]

  const firstExcelRow = 5
  items.forEach((it, idx) => {
    const costYuan = it.costCny ? Number((it.costCny / 100).toFixed(2)) : ''
    const subYuan =
      it.costCny && it.qty
        ? Number(((it.costCny * it.qty) / 100).toFixed(2))
        : 0
    rows.push([
      idx + 1,
      it.area || '',
      it.code || '',
      it.nameZh || '',
      it.nameEn || '',
      it.materialCode || '',
      it.specZh || '（待补充中文材质与尺寸）',
      it.specEn || '',
      it.qty || 1,
      it.unit || 'pcs',
      it.imagePath ? it.imagePath.split('/').pop()! : '',
      costYuan === '' ? '' : costYuan,
      subYuan,
      [it.factory, it.notes].filter(Boolean).join(' '),
    ])
  })

  const lastExcelRow = Math.max(firstExcelRow, firstExcelRow + items.length - 1)
  const totalRow = lastExcelRow + 1
  rows.push(['', '', '', '', '', '', '', '合计 (TOTAL):', 0, '', '', '', 0, ''])

  const ws = XLSX.utils.aoa_to_sheet(rows)
  for (let i = 0; i < items.length; i++) {
    const r = firstExcelRow + i
    const ref = XLSX.utils.encode_cell({ r: r - 1, c: 12 })
    if (ws[ref]) ws[ref].f = `ROUND(I${r}*N(L${r}),2)`
  }
  const qtyRef = XLSX.utils.encode_cell({ r: totalRow - 1, c: 8 })
  if (ws[qtyRef] && items.length)
    ws[qtyRef].f = `SUM(I${firstExcelRow}:I${lastExcelRow})`
  const sumRef = XLSX.utils.encode_cell({ r: totalRow - 1, c: 12 })
  if (ws[sumRef] && items.length)
    ws[sumRef].f = `SUM(M${firstExcelRow}:M${lastExcelRow})`

  ws['!cols'] = [
    { wch: 6 },
    { wch: 15 },
    { wch: 13 },
    { wch: 16 },
    { wch: 20 },
    { wch: 14 },
    { wch: 38 },
    { wch: 30 },
    { wch: 8 },
    { wch: 7 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 20 },
  ]
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 13 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 13 } },
  ]

  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, ws, '工厂双语询价单')
  const bytes = new Uint8Array(
    XLSX.write(book, { type: 'array', bookType: 'xlsx' }),
  )
  return {
    name: `工厂双语询价单-${safeFilePart(projectCode)}-${today()}.xlsx`,
    bytes,
  }
}

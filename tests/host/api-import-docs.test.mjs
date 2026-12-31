/**
 * 接口导入 A4 单测：Markdown 内嵌 OpenAPI、Word/PDF 载体解析、extract 端点与重复导入幂等。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeHost } from '../helpers/fake-host.mjs'

function makeDocx(paragraphs) {
  const xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('') +
    '</w:body></w:document>'
  const name = Buffer.from('word/document.xml')
  const data = Buffer.from(xml)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(name.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt32LE(data.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(name.length, 28)
  const centralOffset = local.length + data.length + name.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(central.length + name.length, 12)
  eocd.writeUInt32LE(centralOffset, 16)
  return Buffer.concat([local, name, data, central, name, eocd])
}

function makePdf(lines) {
  const stream = lines
    .map((line, index) => `BT /F1 12 Tf 72 ${760 - index * 16} Td (${line}) Tj ET`)
    .join('\n')
  return Buffer.from(
    `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${stream.length} >>
stream
${stream}
endstream
endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF`,
    'latin1',
  )
}

const openApi = (path, title = 'Sample') =>
  JSON.stringify({
    openapi: '3.0.3',
    info: { title, version: '1.0.0' },
    paths: {
      [path]: {
        get: {
          summary: '示例接口',
          responses: { '200': { description: 'ok' } },
        },
      },
    },
  })

test('Markdown 内嵌 OpenAPI 代码块：可导入且重复导入幂等', async () => {
  const host = await startFakeHost()
  try {
    const content = [
      '# 商品服务接口文档',
      '',
      '以下为接口定义：',
      '',
      '```json',
      openApi('/markdown-item', 'Markdown API'),
      '```',
      '',
      '说明文字不会进入契约。',
    ].join('\n')
    const first = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content, fileName: '接口文档.md' }),
    })
    assert.equal(first.status, 200, JSON.stringify(first.body))
    assert.equal(first.body.imported, 1)
    const list = await host.api('/tp/api/interfaces')
    assert.equal(list.status, 200)
    assert.ok(list.body.items.some((item) => item.path === '/markdown-item'))

    const preview = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content, fileName: '接口文档.md', mode: 'preview' }),
    })
    assert.equal(preview.status, 200, JSON.stringify(preview.body))
    assert.equal(preview.body.unchanged, true)
    assert.equal(preview.body.added.length, 0)
    assert.equal(preview.body.updated.length, 0)

    const second = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content, fileName: '接口文档.md' }),
    })
    assert.equal(second.status, 200, JSON.stringify(second.body))
    assert.equal(second.body.imported, 0)
    assert.equal(second.body.skippedExisting, 1)
    const after = await host.api('/tp/api/interfaces')
    assert.equal(after.body.items.filter((item) => item.path === '/markdown-item').length, 1)
  } finally {
    await host.close()
  }
})

test('Word 文档：extract 提取文本并可导入内嵌 OpenAPI', async () => {
  const host = await startFakeHost()
  const dir = mkdtempSync(join(tmpdir(), 'tp-docx-'))
  try {
    const upload = await host.api('/tp/api/uploads', {
      method: 'POST',
      body: JSON.stringify({
        fileName: '接口定义.docx',
        encoding: 'base64',
        content: makeDocx(['接口定义说明', openApi('/word-user', 'Word API')]).toString('base64'),
      }),
    })
    assert.equal(upload.status, 201, JSON.stringify(upload.body))

    const extracted = await host.api('/tp/api/interfaces/extract', {
      method: 'POST',
      body: JSON.stringify({ filePath: upload.body.filePath, fileName: '接口定义.docx' }),
    })
    assert.equal(extracted.status, 200, JSON.stringify(extracted.body))
    assert.equal(extracted.body.format, 'docx')
    assert.ok(extracted.body.text.includes('/word-user'))

    const imported = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ filePath: upload.body.filePath, fileName: '接口定义.docx' }),
    })
    assert.equal(imported.status, 200, JSON.stringify(imported.body))
    assert.equal(imported.body.imported, 1)
    const list = await host.api('/tp/api/interfaces')
    assert.ok(list.body.items.some((item) => item.path === '/word-user'))

    const again = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ filePath: upload.body.filePath, fileName: '接口定义.docx' }),
    })
    assert.equal(again.status, 200, JSON.stringify(again.body))
    assert.equal(again.body.imported, 0)
  } finally {
    await host.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('PDF 文档：text 层内嵌 OpenAPI 可导入；无文本层给出可读错误', async () => {
  const host = await startFakeHost()
  const dir = mkdtempSync(join(tmpdir(), 'tp-pdf-'))
  try {
    const pdfPath = join(dir, 'pdf-api.pdf')
    const spec = openApi('/pdf-ping', 'PDF API')
    writeFileSync(pdfPath, makePdf([spec]))
    const imported = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ filePath: pdfPath, fileName: 'pdf-api.pdf' }),
    })
    assert.equal(imported.status, 200, JSON.stringify(imported.body))
    assert.equal(imported.body.imported, 1)
    const list = await host.api('/tp/api/interfaces')
    assert.ok(list.body.items.some((item) => item.path === '/pdf-ping'))

    const scannedPath = join(dir, 'scanned.pdf')
    writeFileSync(scannedPath, Buffer.from('%PDF-1.4\nno text page here', 'latin1'))
    const scanned = await host.api('/tp/api/interfaces/extract', {
      method: 'POST',
      body: JSON.stringify({ filePath: scannedPath, fileName: 'scanned.pdf' }),
    })
    assert.equal(scanned.status, 422)
    assert.ok(String(scanned.body.error).includes('文本层'))
  } finally {
    await host.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('非标 Markdown 与旧版 .doc：明确提示改用 AI 对话 / 另存为 docx', async () => {
  const host = await startFakeHost()
  try {
    const markdown = await host.api('/tp/api/interfaces/import', {
      method: 'POST',
      body: JSON.stringify({ content: '# 随便写的需求说明\n\n这里没有接口契约。', fileName: '说明.md' }),
    })
    assert.equal(markdown.status, 422)
    assert.ok(String(markdown.body.error).includes('解析并进入 AI 对话'))

    const legacy = await host.api('/tp/api/interfaces/extract', {
      method: 'POST',
      body: JSON.stringify({ fileName: '旧文档.doc', content: 'whatever' }),
    })
    assert.equal(legacy.status, 422)
    assert.ok(String(legacy.body.error).includes('旧版 .doc'))

    const plainText = await host.api('/tp/api/interfaces/extract', {
      method: 'POST',
      body: JSON.stringify({ fileName: '说明.txt', content: '  GET /ping 返回 ok  \r\n' }),
    })
    assert.equal(plainText.status, 200, JSON.stringify(plainText.body))
    assert.equal(plainText.body.format, 'text')
    assert.equal(plainText.body.text, 'GET /ping 返回 ok')
  } finally {
    await host.close()
  }
})

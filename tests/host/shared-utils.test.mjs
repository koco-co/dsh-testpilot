/**
 * 共享纯函数核心模块单测：target-url / zip-redact / case-import / dynamic-vars / perf-sla。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../helpers/load-ts.mjs'

const targetUrl = await loadTsModule('src/shared/target-url.ts')
const zipRedact = await loadTsModule('src/shared/zip-redact.ts')
const caseImport = await loadTsModule('src/shared/case-import.ts')
const dynamicVars = await loadTsModule('src/shared/dynamic-vars.ts')
const perfSla = await loadTsModule('src/shared/perf-sla.ts')

function makeStoredZip(name, content) {
  const nameBuf = Buffer.from(name, 'utf8')
  const dataBuf = Buffer.from(content, 'utf8')
  // 计算标准 CRC32
  let crc = 0xffffffff
  for (const byte of dataBuf) {
    crc ^= byte
    for (let k = 0; k < 8; k += 1) crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  crc = (crc ^ 0xffffffff) >>> 0

  const localHeader = Buffer.alloc(30)
  localHeader.writeUInt32LE(0x04034b50, 0)
  localHeader.writeUInt16LE(20, 4)
  localHeader.writeUInt32LE(crc, 14)
  localHeader.writeUInt32LE(dataBuf.length, 18)
  localHeader.writeUInt32LE(dataBuf.length, 22)
  localHeader.writeUInt16LE(nameBuf.length, 26)

  const cdHeader = Buffer.alloc(46)
  cdHeader.writeUInt32LE(0x02014b50, 0)
  cdHeader.writeUInt16LE(20, 4)
  cdHeader.writeUInt16LE(20, 6)
  cdHeader.writeUInt32LE(crc, 16)
  cdHeader.writeUInt32LE(dataBuf.length, 20)
  cdHeader.writeUInt32LE(dataBuf.length, 24)
  cdHeader.writeUInt16LE(nameBuf.length, 28)
  cdHeader.writeUInt32LE(0, 42)

  const cdOffset = localHeader.length + nameBuf.length + dataBuf.length
  const cdSize = cdHeader.length + nameBuf.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(cdSize, 12)
  eocd.writeUInt32LE(cdOffset, 16)

  return Buffer.concat([localHeader, nameBuf, dataBuf, cdHeader, nameBuf, eocd])
}

test('target-url: IP、CIDR 与白名单安全边界', () => {
  assert.equal(targetUrl.ipv4ToInt('127.0.0.1'), 0x7f000001)
  assert.equal(targetUrl.ipv4ToInt('999.0.0.1'), null)
  assert.equal(targetUrl.isLoopbackIp('127.0.0.5'), true)
  assert.equal(targetUrl.isLoopbackIp('::1'), true)
  assert.equal(targetUrl.isLoopbackIp('10.0.0.1'), false)

  assert.equal(targetUrl.isPrivateOrReservedIp('10.1.2.3'), true)
  assert.equal(targetUrl.isPrivateOrReservedIp('192.168.1.10'), true)
  assert.equal(targetUrl.isPrivateOrReservedIp('::ffff:127.0.0.1'), true)
  assert.equal(targetUrl.isPrivateOrReservedIp('93.184.216.34'), false)

  assert.equal(targetUrl.validateAllowlistPattern('domain', '').ok, false)
  assert.equal(targetUrl.validateAllowlistPattern('domain', 'https://api.example.com').ok, false)
  assert.equal(targetUrl.validateAllowlistPattern('domain', '*.com').ok, false)
  assert.equal(targetUrl.validateAllowlistPattern('domain', '*.test.internal').ok, true)
  assert.equal(targetUrl.validateAllowlistPattern('cidr', '10.0.0.0/8').ok, false)
  assert.equal(targetUrl.validateAllowlistPattern('cidr', '10.20.0.0/16', false).requireStrongConfirm, true)
  assert.equal(targetUrl.validateAllowlistPattern('cidr', '10.20.0.0/16', true).ok, true)
  assert.equal(targetUrl.validateAllowlistPattern('cidr', 'fd00::/48').ok, false)
  assert.equal(targetUrl.validateAllowlistPattern('cidr', 'fd00::/64').ok, true)

  const domainRule = [{ kind: 'domain', pattern: '*.test.internal' }]
  assert.equal(targetUrl.isHostInAllowlist('api.test.internal', domainRule), true)
  // 域名规则严禁自动放行私网/保留 IP（防 DNS 重绑定绕过）
  assert.equal(targetUrl.isResolvedIpAllowed('10.0.0.8', domainRule), false)
  assert.equal(targetUrl.isResolvedIpAllowed('93.184.216.34', domainRule), true)
  assert.equal(targetUrl.isResolvedIpAllowed('10.20.30.5', [{ kind: 'cidr', pattern: '10.20.30.0/24' }]), true)

  assert.equal(targetUrl.checkTargetUrl('http://127.0.0.1:4173/health').ok, true)
  assert.equal(targetUrl.checkTargetUrl('ftp://127.0.0.1/file').ok, false)
  assert.equal(targetUrl.checkTargetUrl('https://evil.example.org').allowlistBlocked, true)

  // A18 回归：测试环境基础地址校验必须使用当前工作区安全白名单（不能只允许回环地址）。
  const envAllowlist = [{ kind: 'domain', pattern: 'api.test.internal' }]
  assert.equal(targetUrl.checkNetworkTargetUrl('https://api.test.internal/base', []).allowlistBlocked, true)
  assert.equal(targetUrl.checkNetworkTargetUrl('https://api.test.internal/base', envAllowlist).ok, true)
})

test('zip-redact: trace 文本与 ZIP 条目凭据脱敏', () => {
  const sample = [
    '{"name":"Authorization","value":"Bearer eyJhbGciOiJIUzI1NiJ9.secret"}',
    '{"name":"Cookie","value":"session=abc123xyz"}',
    '{"name":"Accept","value":"application/json"}',
    'plain secret=my-custom-secret-val',
  ].join('\n')

  const redacted = zipRedact.sanitizeTraceText(sample, ['my-custom-secret-val'])
  assert.equal(redacted.includes('eyJhbGciOiJIUzI1NiJ9.secret'), false)
  assert.equal(redacted.includes('session=abc123xyz'), false)
  assert.equal(redacted.includes('my-custom-secret-val'), false)
  assert.equal(redacted.includes('"Accept","value":"application/json"'), true)

  const rawZip = makeStoredZip('trace.trace', sample)
  const sanitizedZip = zipRedact.sanitizeTraceZipBuffer(rawZip, ['my-custom-secret-val'])
  assert.notEqual(sanitizedZip, rawZip)
  const textOut = sanitizedZip.toString('utf8')
  assert.equal(textOut.includes('session=abc123xyz'), false)
  assert.equal(textOut.includes('my-custom-secret-val'), false)
  assert.equal(textOut.includes('application/json'), true)

  // 非 ZIP 数据原样回退，不抛异常
  const plain = Buffer.from('not-a-zip')
  assert.equal(zipRedact.sanitizeTraceZipBuffer(plain), plain)
})

test('case-import: RFC-4180 CSV 与 Markdown 表格解析', () => {
  const csv =
    '\uFEFF标题,优先级,类型,步骤,预期结果,标签\r\n"登录, 正常流",P0,api,"1. 输入账号;2. 点击登录","返回 200;跳转首页","冒烟,核心"\r\n"",P2,web,跳过行,无,\r\n'
  const csvRes = caseImport.parseCaseTable(csv, 'auto')
  assert.equal(csvRes.format, 'csv')
  assert.equal(csvRes.rows.length, 1)
  assert.equal(csvRes.rows[0].title, '登录, 正常流')
  assert.equal(csvRes.rows[0].priority, 'P0')
  assert.equal(csvRes.rows[0].kind, 'api')
  assert.equal(csvRes.rows[0].structuredSteps.length, 2)
  assert.deepEqual(csvRes.rows[0].tags, ['冒烟', '核心'])
  assert.equal(
    csvRes.warnings.some((w) => w.includes('缺少标题')),
    true,
  )

  const md = '| 名称 | 级别 | 预期 |\n| --- | :---: | --- |\n| 下单成功 | 高 | 生成订单号 |'
  const mdRes = caseImport.parseCaseTable(md, 'auto')
  assert.equal(mdRes.format, 'markdown')
  assert.equal(mdRes.rows.length, 1)
  assert.equal(mdRes.rows[0].priority, 'P0')
  assert.equal(mdRes.rows[0].structuredSteps[0].action, '执行主流程校验')

  const manyLines = ['标题', ...Array.from({ length: 205 }, (_, i) => `用例 ${i + 1}`)].join('\n')
  const truncated = caseImport.parseCaseTable(manyLines, 'csv')
  assert.equal(truncated.rows.length, 200)
  assert.equal(
    truncated.warnings.some((w) => w.includes('已截断')),
    true,
  )
})

test('dynamic-vars: 全部 8 个内置动态变量格式合法', () => {
  assert.equal(dynamicVars.BUILTIN_DYNAMIC_VARS.length, 8)
  assert.match(
    dynamicVars.evaluateDynamicVar('$uuid'),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  )
  assert.match(dynamicVars.evaluateDynamicVar('$timestamp'), /^\d{10,}$/)
  assert.match(dynamicVars.evaluateDynamicVar('$timestampMs'), /^\d{13,}$/)
  assert.match(dynamicVars.evaluateDynamicVar('$isoTimestamp'), /^\d{4}-\d{2}-\d{2}T/)
  assert.match(dynamicVars.evaluateDynamicVar('$randomInt'), /^\d{1,6}$/)
  assert.match(dynamicVars.evaluateDynamicVar('$randomString'), /^[a-z0-9]{8}$/)
  assert.match(dynamicVars.evaluateDynamicVar('$randomEmail'), /^tp_[a-z0-9]{8}@example\.com$/)
  assert.match(dynamicVars.evaluateDynamicVar('$randomPhone'), /^138\d{8}$/)
  assert.equal(dynamicVars.evaluateDynamicVar('$unknown'), undefined)
})

test('perf-sla: SLA 判定、基线对比与压测请求体校验', () => {
  assert.equal(perfSla.resolveEffectiveSla(null).isDefault, true)
  assert.equal(perfSla.resolveEffectiveSla({ maxP95Ms: 500 }).isDefault, false)

  const cmp = perfSla.comparePerfMetrics(
    { p95Ms: 130, errorRate: 0.02, tps: 80 },
    { p95Ms: 100, errorRate: 0.01, tps: 100 },
    10,
    false,
  )
  assert.equal(cmp.p95DeltaMs, 30)
  assert.equal(cmp.p95DeltaPct, 30)
  assert.equal(cmp.tpsDelta, -20)
  assert.equal(cmp.degraded, true)

  const envDiff = perfSla.comparePerfMetrics({ p95Ms: 200, errorRate: 0.1 }, { p95Ms: 100, errorRate: 0.01 }, 10, true)
  assert.equal(envDiff.degraded, false)

  const violations = perfSla.evaluatePerfSla(
    { p95Ms: 130, p99Ms: 300, errorRate: 0.05 },
    { maxP95Ms: 120, maxP99Ms: 250, maxErrorRate: 0.02 },
    cmp,
  )
  assert.equal(violations.length, 4)

  assert.equal(perfSla.validatePerfBodyText('GET', '{"a":1}', {}), 'GET 请求不能携带请求体')
  assert.equal(
    perfSla.validatePerfBodyText('POST', '{"id": {{orderId}}}', { 'Content-Type': 'application/json' }),
    null,
  )
  assert.equal(
    perfSla.validatePerfBodyText('POST', '{bad', { 'content-type': 'application/json' }),
    '请求体不是合法 JSON',
  )
  assert.equal(
    perfSla.validatePerfBodyText('POST', 'x'.repeat(200_001), { 'content-type': 'text/plain' }),
    '请求体不能超过 200000 个字符',
  )
})

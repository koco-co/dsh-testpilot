/** smoke-host 子模块：01-core-api-cli.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
import { ensureCliShims } from '../../dist/host/index.js'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

export async function runCoreApiAndCli(ctx) {
  const {
    api,
    artifactsDir,
    base,
    cliCacheDir,
    crashedWebJobDir,
    credentials,
    currentBundlePath,
    expect,
    health,
    llmCalls,
    registeredTools,
    tables,
    token,
  } = ctx

  expect(
    health.body.tools?.count === 0 && health.body.tools?.mode === 'cli-first',
    `CLI-first 应注册 0 个内置工具：${JSON.stringify(health.body.tools)}`,
  )
  for (let i = 0; i < 40 && existsSync(crashedWebJobDir); i += 1)
    await new Promise((resolveWait) => setTimeout(resolveWait, 50))
  expect(!existsSync(crashedWebJobDir), '#152 宿主启动应清理崩溃残留的 Web job 目录与 vars.enc')

  // #347/#348：校验 Host 已生成 0o600 runtime.json（绝不含 uiNonce）与跨工作区 bin/{tp,tp.cjs} shim
  const runtimeFile = join(cliCacheDir, 'runtime.json')
  const tpShimFile = join(cliCacheDir, 'bin', 'tp')
  const tpCjsShimFile = join(cliCacheDir, 'bin', 'tp.cjs')
  expect(
    existsSync(runtimeFile) && existsSync(tpShimFile) && existsSync(tpCjsShimFile),
    'CLI 发现文件或跨工作区 shim 未生成',
  )
  const runtimeJson = JSON.parse(readFileSync(runtimeFile, 'utf8'))
  expect(
    runtimeJson.baseUrl === base && runtimeJson.token === token && !('uiNonce' in runtimeJson),
    `runtime.json 内容异常：${JSON.stringify(runtimeJson)}`,
  )
  if (process.platform !== 'win32') {
    expect(
      (statSync(runtimeFile).mode & 0o777) === 0o600,
      `runtime.json 权限应为 0600，实际 ${(statSync(runtimeFile).mode & 0o777).toString(8)}`,
    )
  }
  const cliRun = (args, opts = {}) =>
    new Promise((resolveRun, rejectRun) => {
      const cleanEnv = { ...process.env, TESTPILOT_CACHE_DIR: cliCacheDir, ...(opts.env ?? {}) }
      if (!opts.keepEnvBase) {
        delete cleanEnv.TP_BASE_URL
        delete cleanEnv.TP_TOKEN
        delete cleanEnv.TP_WORKSPACE_ID
        delete cleanEnv.TP_PROJECT_ID
      }
      const child = spawn(process.execPath, [tpCjsShimFile, ...args], {
        cwd: opts.cwd ?? tmpdir(),
        env: cleanEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (d) => {
        stdout += d
      })
      child.stderr.on('data', (d) => {
        stderr += d
      })
      child.on('error', rejectRun)
      child.on('close', (code) => resolveRun({ code, stdout, stderr }))
      if (opts.stdin !== undefined) child.stdin.write(opts.stdin)
      child.stdin.end()
    })
  const cliJson = async (args, opts = {}) => {
    const res = await cliRun(args, opts)
    if (res.code !== 0) {
      throw new Error(`CLI 失败 (${args.join(' ')}): code=${res.code} stderr=${res.stderr} stdout=${res.stdout}`)
    }
    return JSON.parse(res.stdout)
  }
  const doctorOut = await cliJson(['doctor'])
  expect(
    doctorOut.ok === true && doctorOut.runtimeLoaded === true && doctorOut.baseUrl === base && doctorOut.actor === 'ai',
    `跨目录零配置 tp doctor 失败：${JSON.stringify(doctorOut)}`,
  )
  // #351：验证 Host 已将 bin 目录注入 process.env.PATH，可直接调用裸命令 `tp` 与 `testpilot`
  expect((process.env.PATH ?? '').includes(join(cliCacheDir, 'bin')), 'Host 启动未将 CLI bin 注入 process.env.PATH')
  const execFileAsyncGlobal = promisify(execFile)
  const { stdout: bareTpOut } = await execFileAsyncGlobal('tp', ['doctor'], {
    cwd: tmpdir(),
    env: { ...process.env, TESTPILOT_CACHE_DIR: cliCacheDir },
    encoding: 'utf8',
  })
  const bareTpDoctor = JSON.parse(bareTpOut)
  expect(
    bareTpDoctor.ok === true && bareTpDoctor.baseUrl === base,
    `直接调用全局裸命令 tp doctor 失败：${JSON.stringify(bareTpDoctor)}`,
  )
  const { stdout: bareAliasOut } = await execFileAsyncGlobal('testpilot', ['doctor'], {
    cwd: tmpdir(),
    env: { ...process.env, TESTPILOT_CACHE_DIR: cliCacheDir },
    encoding: 'utf8',
  })
  const bareAliasDoctor = JSON.parse(bareAliasOut)
  expect(
    bareAliasDoctor.ok === true && bareAliasDoctor.baseUrl === base,
    `直接调用别名命令 testpilot doctor 失败：${JSON.stringify(bareAliasDoctor)}`,
  )
  // #351：验证用户级 ~/.local/bin 软链注册与同名文件防覆盖保护
  const tempUserBinClean = join(artifactsDir, 'user-bin-clean')
  const regClean = ensureCliShims(runtimeJson.cliPath, { userBinDir: tempUserBinClean })
  expect(
    regClean.userLinks.some((l) => l.name === 'tp' && l.status === 'linked') &&
      regClean.userLinks.some((l) => l.name === 'testpilot' && l.status === 'linked'),
    `用户目录软链注册失败：${JSON.stringify(regClean)}`,
  )
  const tempUserBinConflict = join(artifactsDir, 'user-bin-conflict')
  mkdirSync(tempUserBinConflict, { recursive: true })
  const customTpFile = join(tempUserBinConflict, 'tp')
  writeFileSync(customTpFile, '#!/bin/sh\necho custom-tp\n', 'utf8')
  const regConflict = ensureCliShims(runtimeJson.cliPath, { userBinDir: tempUserBinConflict })
  expect(
    regConflict.userLinks.some((l) => l.name === 'tp' && l.status === 'skipped_conflict') &&
      regConflict.userLinks.some((l) => l.name === 'testpilot' && l.status === 'linked') &&
      readFileSync(customTpFile, 'utf8').includes('custom-tp'),
    `防冲突保护失效：${JSON.stringify(regConflict)}`,
  )
  const cliClarResources = await cliJson(['resources'])
  expect(
    cliClarResources.ok === true && cliClarResources.resources?.clarifications === '/tp/api/clarifications',
    `#99 CLI 应支持 clarifications 资源：${JSON.stringify(cliClarResources)}`,
  )

  // 更名迁移断言：旧包名路径改写、悬空上传引用剔除、凭据键前缀迁移且不残留旧键。
  const migratedDoc = tables.get('docs').get('DOC-LEGACY-1')
  expect(
    Array.isArray(migratedDoc?.sourceFiles) &&
      migratedDoc.sourceFiles.length === 1 &&
      migratedDoc.sourceFiles[0] === currentBundlePath + '/上传原件.md',
    `更名迁移未改写文档路径：${JSON.stringify(migratedDoc?.sourceFiles)}`,
  )
  const migratedSetting = tables.get('settings').get('migration-probe')
  expect(
    migratedSetting?.value?.androidSdkRoot === '/Users/demo/.cache/dsh-testpilot/android-sdk',
    `更名迁移未改写设置路径：${JSON.stringify(migratedSetting?.value)}`,
  )
  expect(tables.get('settings').get('migration-rename-testpilot')?.value?.at, '更名迁移标记未写入')
  expect(
    credentials.get('TESTPILOT_ENV_LEGACY_1_TOKEN') === 'legacy-secret' &&
      !credentials.has('TP_SUITE_ENV_LEGACY_1_TOKEN'),
    `凭据键未迁移：${JSON.stringify([...credentials.keys()])}`,
  )
  const migratedCase = tables.get('cases').get('CASE-LEGACY-1')
  expect(
    migratedCase?.steps?.length === 2 &&
      migratedCase.structuredSteps?.length === 2 &&
      migratedCase.structuredSteps[0]?.seq === 1 &&
      migratedCase.structuredSteps[0]?.action === '打开旧页面' &&
      migratedCase.structuredSteps[0]?.expected === '' &&
      migratedCase.structuredSteps[1]?.seq === 2 &&
      migratedCase.structuredSteps[1]?.action === '点击保存' &&
      migratedCase.title === '更名前的旧步骤用例',
    `#279 旧步骤迁移失败：${JSON.stringify(migratedCase?.structuredSteps)}`,
  )
  // 迁移断言完成后清掉种子，避免影响后续工作区计数断言。
  for (const [table, key] of [
    ['docs', 'DOC-LEGACY-1'],
    ['settings', 'migration-probe'],
    ['environments', 'ENV-LEGACY-1'],
    ['cases', 'CASE-LEGACY-1'],
  ]) {
    tables.get(table)?.delete(key)
  }

  const doc = await api('/tp/api/docs', {
    method: 'POST',
    body: JSON.stringify({ title: '演示 PRD', content: '登录需求…' }),
  })
  expect(doc.status === 201 && doc.body.item.id === 'DOC-001', `文档创建失败：${JSON.stringify(doc.body)}`)
  expect(doc.body.item.status === 'draft', '新文档应为 draft')
  expect(
    doc.body.item.sourceType === 'paste' && doc.body.item.version === 0 && doc.body.item.normalizeStatus === 'draft',
    `文档规范化默认值异常：${JSON.stringify(doc.body.item).slice(0, 300)}`,
  )

  const confirmed = await api(`/tp/api/docs/${doc.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  expect(confirmed.status === 200 && confirmed.body.item.status === 'confirmed', '文档确认失败')

  const bad = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '' }) })
  expect(bad.status === 422, `空标题应 422，实际 ${bad.status}`)

  const tp = await api('/tp/api/testpoints', {
    method: 'POST',
    body: JSON.stringify({ title: '错误密码返回 401', category: 'api', priority: 'P0', docId: doc.body.item.id }),
  })
  expect(tp.status === 201 && tp.body.item.id === 'TP-001', '测试点创建失败')

  const cs = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: '错误密码登录',
      kind: 'api',
      priority: 'P0',
      steps: ['请求登录', '断言 401'],
      testPointId: tp.body.item.id,
    }),
  })
  expect(cs.status === 201 && cs.body.item.id === 'CASE-001', '用例创建失败')

  // v1.19 #98：需求文档规范化（章节+原文引用、草稿确认与版本递增）
  const normSave = await api(`/tp/api/docs/${doc.body.item.id}/normalize`, {
    method: 'POST',
    body: JSON.stringify({
      normalized: { background: { text: '登录需求', refs: ['登录需求…'] }, rules: { text: '账号密码登录' } },
    }),
  })
  expect(
    normSave.status === 200 && normSave.body.item.normalizeStatus === 'draft',
    `规范化保存失败：${JSON.stringify(normSave.body).slice(0, 300)}`,
  )
  expect(normSave.body.item.normalized.background.refs[0] === '登录需求…', '原文片段引用未保留')
  const normBad = await api(`/tp/api/docs/${doc.body.item.id}/normalize`, {
    method: 'POST',
    body: JSON.stringify({ normalized: { background: { text: 1 } } }),
  })
  expect(normBad.status === 422, `非法规范化内容应 422，实际 ${normBad.status}`)
  const normConfirm1 = await api(`/tp/api/docs/${doc.body.item.id}/normalize/confirm`, { method: 'POST', body: '{}' })
  expect(
    normConfirm1.status === 200 &&
      normConfirm1.body.item.normalizeStatus === 'confirmed' &&
      normConfirm1.body.item.version === 1,
    `首次确认失败：${JSON.stringify(normConfirm1.body).slice(0, 300)}`,
  )
  const normConfirmAgain = await api(`/tp/api/docs/${doc.body.item.id}/normalize/confirm`, {
    method: 'POST',
    body: '{}',
  })
  expect(normConfirmAgain.status === 409, `已确认后重复确认应 409，实际 ${normConfirmAgain.status}`)
  const normEdit = await api(`/tp/api/docs/${doc.body.item.id}/normalize`, {
    method: 'POST',
    body: JSON.stringify({
      normalized: { background: { text: '登录需求（修订）', refs: [] }, rules: { text: '账号密码 + 短信验证码登录' } },
    }),
  })
  expect(
    normEdit.status === 200 && normEdit.body.item.normalizeStatus === 'draft' && normEdit.body.item.version === 1,
    '修订后应回到草稿且版本不变',
  )
  const normConfirm2 = await api(`/tp/api/docs/${doc.body.item.id}/normalize/confirm`, { method: 'POST', body: '{}' })
  expect(
    normConfirm2.status === 200 && normConfirm2.body.item.version === 2,
    `二次确认应升到 v2：${JSON.stringify(normConfirm2.body).slice(0, 300)}`,
  )
  const iterPatch = await api(`/tp/api/docs/${doc.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ isIteration: true }),
  })
  expect(iterPatch.status === 200 && iterPatch.body.item.isIteration === true, '迭代需求标记未保存')
  const emptyDoc = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '空规范化文档' }) })
  const emptyConfirm = await api(`/tp/api/docs/${emptyDoc.body.item.id}/normalize/confirm`, {
    method: 'POST',
    body: '{}',
  })
  expect(
    emptyConfirm.status === 422 && String(emptyConfirm.body.error ?? '').includes('规范化结果为空'),
    `空规范化确认应 422：${JSON.stringify(emptyConfirm.body)}`,
  )
  await api(`/tp/api/docs/${emptyDoc.body.item.id}`, { method: 'DELETE' })
  console.log(
    `- v1.19 #98: 文档规范化=${doc.body.item.id} 版本=${normConfirm2.body.item.version} 原文引用=ok 迭代标记=ok`,
  )

  // #100 团队用例规范：草稿→编辑→确认→版本递增→旧版本保留→已确认不可改→工作区隔离
  const spec = await api('/tp/api/case-specs', {
    method: 'POST',
    body: JSON.stringify({
      title: '团队用例规范',
      notes: '来自样例归纳',
      fields: { title: { required: true, rule: '以「验证」开头', sample: '验证登录成功' } },
    }),
  })
  expect(spec.status === 201 && spec.body.item.id === 'CSPEC-001', `用例规范创建失败：${JSON.stringify(spec.body)}`)
  expect(
    spec.body.item.status === 'draft' && spec.body.item.version === 1 && spec.body.item.lineage === 'CSPEC-001',
    '用例规范初始版本错误',
  )
  expect(
    spec.body.item.fields.title.required === true && spec.body.item.fields.title.rule === '以「验证」开头',
    '用例规范字段规则未保存',
  )
  expect(
    spec.body.item.fields.steps.rule === '' && spec.body.item.fields.forbidden.required === false,
    '用例规范默认字段错误',
  )
  const specPatched = await api('/tp/api/case-specs/CSPEC-001', {
    method: 'PATCH',
    body: JSON.stringify({
      notes: '补充清理步骤要求',
      fields: { cleanup: { required: true, rule: '必须清理测试数据' }, expected: { rule: '断言返回 200 与约定字段' } },
    }),
  })
  expect(
    specPatched.status === 200 &&
      specPatched.body.item.fields.cleanup.required === true &&
      specPatched.body.item.fields.expected.rule === '断言返回 200 与约定字段',
    '用例规范草稿编辑失败',
  )
  expect(specPatched.body.item.fields.title.sample === '验证登录成功', '用例规范编辑丢失既有字段')
  const specConfirmed = await api('/tp/api/case-specs/CSPEC-001/confirm', { method: 'POST', body: '{}' })
  expect(specConfirmed.status === 200 && specConfirmed.body.item.status === 'confirmed', '用例规范确认失败')
  const specEditConfirmed = await api('/tp/api/case-specs/CSPEC-001', {
    method: 'PATCH',
    body: JSON.stringify({ notes: '不应生效' }),
  })
  expect(specEditConfirmed.status === 409, `已确认规范应拒绝编辑，实际 ${specEditConfirmed.status}`)
  const specV2 = await api('/tp/api/case-specs', {
    method: 'POST',
    body: JSON.stringify({ title: '团队用例规范', lineage: 'CSPEC-001' }),
  })
  expect(
    specV2.status === 201 && specV2.body.item.id === 'CSPEC-002' && specV2.body.item.version === 2,
    `规范新版本创建失败：${JSON.stringify(specV2.body)}`,
  )
  expect(specV2.body.item.status === 'draft', '规范新版本应为草稿')
  const specV2Patched = await api('/tp/api/case-specs/CSPEC-002', {
    method: 'PATCH',
    body: JSON.stringify({ fields: { title: { required: true, rule: '标题需包含业务域与验证点' } } }),
  })
  expect(
    specV2Patched.status === 200 && specV2Patched.body.item.fields.title.rule === '标题需包含业务域与验证点',
    `规范新版本草稿编辑失败：${JSON.stringify(specV2Patched.body)}`,
  )
  const specList = await api('/tp/api/case-specs?lineage=CSPEC-001')
  expect(specList.status === 200 && specList.body.items.length === 2, '规范版本列表错误')
  const specOld = await api('/tp/api/case-specs/CSPEC-001')
  expect(
    specOld.status === 200 && specOld.body.item.status === 'confirmed' && specOld.body.item.version === 1,
    '旧版本应保留且可查询',
  )
  const specBadTitle = await api('/tp/api/case-specs', {
    method: 'POST',
    body: JSON.stringify({ title: 'x'.repeat(200) }),
  })
  expect(specBadTitle.status === 422, `超长标题应 422，实际 ${specBadTitle.status}`)
  const specBadLineage = await api('/tp/api/case-specs', {
    method: 'POST',
    body: JSON.stringify({ title: '示例', lineage: 'CSPEC-999' }),
  })
  expect(specBadLineage.status === 422, `不存在的谱系应 422，实际 ${specBadLineage.status}`)
  const specOtherWs = await api('/tp/api/case-specs', { headers: { 'x-tp-workspace': 'WS-OTHER-100' } })
  expect(specOtherWs.status === 200 && specOtherWs.body.items.length === 0, '用例规范未按工作区隔离')
  const specNoId = await api('/tp/api/case-specs/CSPEC-999')
  expect(specNoId.status === 404, `不存在的规范应 404，实际 ${specNoId.status}`)
  // #101 AI 解析：样例内容 → 规范草案（不落库），提示词携带字段契约
  const specParse = await api('/tp/api/case-specs/parse', {
    method: 'POST',
    body: JSON.stringify({
      files: [{ name: 'sample.md', content: '# 团队样例\n验证登录成功\n1. 打开登录页' }],
    }),
  })
  expect(specParse.status === 200 && specParse.body.ok === true, `用例规范解析失败：${JSON.stringify(specParse.body)}`)
  expect(
    specParse.body.draft.title === '团队用例规范（AI 解析）' && specParse.body.draft.confidence === 0.82,
    '用例规范解析草案内容错误',
  )
  expect(specParse.body.draft.fields.title.rule === '用例标题以「验证」开头', '用例规范解析字段规则缺失')
  expect(
    Array.isArray(specParse.body.draft.evidence) && specParse.body.draft.evidence.length === 1,
    '用例规范解析证据缺失',
  )
  expect(specParse.body.model === 'fake/fake-model', '用例规范解析模型标记错误')
  expect(llmCalls[llmCalls.length - 1].system.includes('用例规范'), '用例规范解析提示词缺失')
  const specParseBad = await api('/tp/api/case-specs/parse', { method: 'POST', body: JSON.stringify({ files: [] }) })
  expect(specParseBad.status === 422, `空文件解析应 422，实际 ${specParseBad.status}`)

  // #102 生成用例应用团队用例规范：CLI 批量写入自动锁定已确认版本并写入用例
  const specCases = await cliJson(['draft', 'cases', '--stdin'], {
    stdin: JSON.stringify({
      caseSpecId: 'CSPEC-001',
      items: [{ title: '验证规范来源盖章', priority: 'P2', steps: ['打开登录页', '输入错误密码并提交'] }],
    }),
  })
  expect(
    specCases.items.length === 1 &&
      specCases.items[0].caseSpecId === 'CSPEC-001' &&
      specCases.items[0].caseSpecVersion === 1 &&
      JSON.stringify(specCases.items[0].caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
    `CLI 生成的用例未应用团队规范或覆盖字段错误：${JSON.stringify(specCases.items[0])}`,
  )
  const draftSpecRes = await cliRun(['draft', 'cases', '--stdin'], {
    stdin: JSON.stringify({ caseSpecId: 'CSPEC-002', items: [{ title: '验证未确认规范', steps: ['步骤'] }] }),
  })
  expect(
    draftSpecRes.code !== 0 && draftSpecRes.stderr.includes('CASE_SPEC_UNCONFIRMED'),
    `未确认规范不应可用于生成用例：${draftSpecRes.stderr}`,
  )
  const specCasesDefault = await cliJson(['draft', 'cases', '--stdin'], {
    stdin: JSON.stringify([{ title: '验证默认规范兜底', steps: ['步骤'] }]),
  })
  expect(
    specCasesDefault.items[0].caseSpecId === 'CSPEC-001' &&
      specCasesDefault.items[0].caseSpecVersion === 1 &&
      JSON.stringify(specCasesDefault.items[0].caseSpecCoveredFields) ===
        JSON.stringify(['title', 'expected', 'cleanup']),
    '未显式指定时未使用已确认的最新规范',
  )
  console.log(`- #102: 规范生成用例=${specCases.items[0].id} 版本=${specCases.items[0].caseSpecVersion}`)

  console.log(`- #100: 用例规范=${spec.body.item.id} 版本=${specV2.body.item.version} 工作区隔离=ok`)

  const overview = await api('/tp/api/overview')
  expect(overview.status === 200, 'overview 失败')
  expect(
    overview.body.counts.docs === 1 && overview.body.counts.testpoints === 1 && overview.body.counts.cases === 3,
    `overview 计数错误：${JSON.stringify(overview.body.counts)}`,
  )
  expect(overview.body.recentDocs.length === 1 && overview.body.recentDocs[0].title === '演示 PRD', 'recentDocs 错误')

  const docSearchHit = await api('/tp/api/docs?q=' + encodeURIComponent('登录需求'))
  expect(docSearchHit.status === 200 && docSearchHit.body.items.length >= 1, '文档全文检索未命中')
  const docSearchMiss = await api('/tp/api/docs?q=' + encodeURIComponent('不存在的关键字zzz'))
  expect(docSearchMiss.status === 200 && docSearchMiss.body.items.length === 0, '文档全文检索误命中')
  const aiChat = await api('/tp/api/ai/chat', {
    method: 'POST',
    body: JSON.stringify({ prompt: '帮我梳理登录测试点' }),
  })
  expect(aiChat.status === 200 && String(aiChat.body.text ?? '').includes('内嵌助手的冒烟回答'), 'AI 对话回答异常')
  expect(aiChat.body.model === 'fake/fake-model', 'AI 对话模型标识异常')
  const aiChatEmpty = await api('/tp/api/ai/chat', { method: 'POST', body: JSON.stringify({ prompt: '' }) })
  expect(aiChatEmpty.status === 422, `AI 空问题应返回 422，实际 ${aiChatEmpty.status}`)
  console.log(`- v1.8: 文档检索=${docSearchHit.body.items.length} AI对话=ok`)

  const notFound = await api('/tp/api/docs/NOPE')
  expect(notFound.status === 404, '未知文档应 404')

  // CLI-first：确认内置工具彻底清零，并验证通过跨目录 CLI 通道完成读/写闭环与 L2 拦截
  expect(registeredTools.size === 0, `CLI-first 应注册 0 个 TestPilot 工具，实际 ${registeredTools.size}`)
  // preset-agent：只注入测试模式提示词；8 个测试技能由 skill-filesystem 在 preset 作用域加载
  const presetMod = await import('../../dist/host/preset-agent.js')
  const promptSections = []
  presetMod.apply({
    systemPrompt: {
      section: (s) => {
        promptSections.push(s)
        return () => {}
      },
    },
    effect: (fn) => {
      fn()
    },
  })
  expect(promptSections.length === 1, `preset-agent 应注册 1 段 systemPrompt，实际 ${promptSections.length}`)
  expect(
    promptSections[0]?.name === 'test-mode-rules' && String(promptSections[0]?.text).includes('测试工程师'),
    'preset-agent 测试模式提示词异常',
  )
  expect(
    ['工作区文件约定', 'artifacts/RUN-xxx/', 'notes/YYYYMMDD-<topic>.md', 'AGENTS.md'].every((token) =>
      String(promptSections[0]?.text).includes(token),
    ),
    'preset-agent 缺少工作区文件落地规范',
  )
  const listed = await cliJson(['query', 'docs', '--limit', '10', '--fields', 'id,title,status'])
  expect(
    Array.isArray(listed.items) && listed.items.length === 1 && Object.keys(listed.items[0]).length <= 3,
    `CLI query docs 异常：${JSON.stringify(listed)}`,
  )
  const read = await cliJson(['doc', 'read', doc.body.item.id])
  expect(read.item.content.includes('登录需求'), `CLI doc read 正文错误：${JSON.stringify(read)}`)
  const points = await cliJson(['draft', 'testpoints', '--stdin'], {
    stdin: JSON.stringify({ items: [{ docId: doc.body.item.id, title: '连续错误密码触发锁定', priority: 'P1' }] }),
  })
  expect(
    points.items.length === 1 && points.items[0].status === 'draft' && points.items[0].id === 'TP-002',
    'CLI draft testpoints 应创建草稿 TP-002',
  )
  const cliConfirmBlocked = await cliRun(['status', 'testpoints', '--id', 'TP-002', '--to', 'confirmed'])
  expect(
    cliConfirmBlocked.code !== 0 && cliConfirmBlocked.stderr.includes('L2_FORBIDDEN'),
    `CLI 应拦截直接确认测试点：${cliConfirmBlocked.stderr}`,
  )
  const moved = await api('/tp/api/testpoints/TP-002', {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  expect(moved.status === 200 && moved.body.item.status === 'confirmed', '人工确认 TP-002 未生效')
  // ---------- M2：OpenAPI 导入 / 环境 / 执行 / 运行记录 ----------

  const openapiYaml = `openapi: 3.0.0
info: { title: smoke api, version: '1.0' }
paths:
  /tp/api/health:
    get: { summary: 健康检查 }
  /tp/api/overview:
    get: { summary: 概览 }
`

  const imported = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: openapiYaml }),
  })
  expect(
    imported.status === 200 && imported.body.imported === 2,
    `导入应新增 2 个接口：${JSON.stringify(imported.body)}`,
  )
  expect(
    imported.body.items[0].id === 'API-001' && imported.body.items[0].source === 'openapi',
    '导入接口编号/来源错误',
  )

  const again = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: openapiYaml }),
  })
  expect(again.body.imported === 0 && again.body.skippedExisting === 2, '重复导入应全部跳过')

  // #120：导入结果回流——每次导入落一条记录，数字与响应同口径，可按工作区回看。
  expect(
    imported.body.record &&
      imported.body.record.imported === 2 &&
      imported.body.record.enriched === 0 &&
      imported.body.record.skippedExisting === 0,
    `首次导入应返回导入记录且数字与响应一致：${JSON.stringify(imported.body.record)}`,
  )
  expect(
    again.body.record && again.body.record.imported === 0 && again.body.record.skippedExisting === 2,
    `重复导入的记录应全部记为已存在：${JSON.stringify(again.body.record)}`,
  )
  const importHistory = await api('/tp/api/imports?limit=5')
  expect(importHistory.status === 200 && importHistory.body.items.length >= 2, '导入历史应可回看')
  expect(importHistory.body.items[0].id === again.body.record.id, '导入历史应按时间倒序，最新记录在前')

  const env = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: '本地冒烟', baseUrl: base }),
  })
  expect(env.status === 201 && env.body.item.id === 'ENV-001', '环境创建失败')

  const badFormatEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: '非法地址', baseUrl: 'notaurl' }),
  })
  expect(
    badFormatEnv.status === 422 && String(badFormatEnv.body.error).includes('格式不正确'),
    `非法 base_url 应返回中文 422：${JSON.stringify(badFormatEnv.body)}`,
  )

  const badProtocolEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: '非法协议', baseUrl: 'ftp://127.0.0.1' }),
  })
  expect(
    badProtocolEnv.status === 422 && String(badProtocolEnv.body.error).includes('http/https'),
    `非 http(s) base_url 应返回中文 422：${JSON.stringify(badProtocolEnv.body)}`,
  )

  const outOfScopeEnv = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({ name: '外部地址', baseUrl: 'http://example.com' }),
  })
  expect(
    outOfScopeEnv.status === 422 && outOfScopeEnv.body.code === 'ALLOWLIST_BLOCKED',
    `非白名单 base_url 应返回 ALLOWLIST_BLOCKED 422：${JSON.stringify(outOfScopeEnv.body)}`,
  )

  const badPatchEnv = await api('/tp/api/environments/ENV-001', {
    method: 'PATCH',
    body: JSON.stringify({ baseUrl: 'ftp://127.0.0.1' }),
  })
  expect(
    badPatchEnv.status === 422 && String(badPatchEnv.body.error).includes('http/https'),
    `PATCH 非法 base_url 应返回中文 422：${JSON.stringify(badPatchEnv.body)}`,
  )

  const passed = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001' }),
  })
  expect(
    passed.status === 200 && passed.body.run.status === 'passed' && passed.body.run.response.status === 200,
    `执行应通过：${JSON.stringify(passed.body)}`,
  )
  expect(passed.body.run.id === 'RUN-001', '运行编号应为 RUN-001')

  const withAssert = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: '错误断言',
      method: 'GET',
      path: '/tp/api/health',
      assertions: [{ type: 'status', expected: 201 }],
    }),
  })
  expect(withAssert.status === 201 && withAssert.body.item.id === 'API-003', '手建接口失败')

  const failed = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: 'API-003', environmentId: 'ENV-001' }),
  })
  expect(failed.body.run.status === 'failed', `断言失败应 failed：${JSON.stringify(failed.body)}`)
  expect(failed.body.result.assertions[0].ok === false, '断言结果应为不通过')

  const blocked = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ method: 'GET', url: 'http://example.com/' }),
  })
  expect(
    blocked.body.result.ok === false && blocked.body.result.error.includes('白名单'),
    `非回环地址应被拒绝：${JSON.stringify(blocked.body)}`,
  )

  // #133：面向用户的错误为中文主文案，底层英文原文单独保留为 detail，供 UI 折叠展示。
  const invalidDebugUrl = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ method: 'GET', url: 'not-a-url' }),
  })
  expect(
    invalidDebugUrl.status === 422 &&
      invalidDebugUrl.body.error === '请求地址格式不正确，请检查协议（http/https）与主机名' &&
      invalidDebugUrl.body.detail === 'Invalid URL',
    `#133 非法 URL 应返回中文 422 + 原始 detail：${JSON.stringify(invalidDebugUrl.body)}`,
  )
  const networkDebug = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ method: 'GET', url: 'http://127.0.0.1:1/unreachable', timeoutMs: 1000 }),
  })
  expect(
    networkDebug.status === 200 &&
      networkDebug.body.run.status === 'error' &&
      networkDebug.body.run.error.includes('无法连接到目标服务') &&
      !networkDebug.body.run.error.includes('fetch failed') &&
      typeof networkDebug.body.run.errorDetail === 'string' &&
      networkDebug.body.run.errorDetail.length > 0 &&
      networkDebug.body.result.errorDetail === networkDebug.body.run.errorDetail,
    `#133 网络失败应保留中文主文案与原始 errorDetail：${JSON.stringify(networkDebug.body)}`,
  )

  const runsList = await api('/tp/api/runs')
  expect(runsList.status === 200 && runsList.body.items.length >= 3, `运行记录应 >=3：${runsList.status}`)

  const toolInterfaces = await cliJson(['query', 'interfaces', '--limit', '50'])
  expect(toolInterfaces.items.length === 3, `CLI query interfaces 应返回 3 个：${toolInterfaces.items.length}`)
  const createdApiOne = await cliJson(['draft', 'interfaces', '--stdin'], {
    stdin: JSON.stringify({ name: 'AI 登记接口', method: 'GET', path: '/tp/api/runs' }),
  })
  expect(createdApiOne.item?.id === 'API-004', `CLI draft interfaces 应创建 API-004：${JSON.stringify(createdApiOne)}`)
  const runTool = await cliJson(['api', 'run', 'API-001', '--env', 'ENV-001'])
  expect(runTool.ok === true && runTool.result.ok === true, 'CLI api run 应执行成功')

  const jsonpathApi = await api('/tp/api/interfaces', {
    method: 'POST',
    body: JSON.stringify({
      name: '五种断言 + 提取',
      method: 'GET',
      path: '/tp/api/health',
      assertions: [
        { type: 'status', expected: 200 },
        { type: 'jsonpath', path: '$.storage.state', expected: 'open' },
        { type: 'contains', expected: 'testpilot' },
        { type: 'max_ms', expected: 5000 },
        { type: 'schema', expected: { type: 'object', required: ['ok', 'storage'] } },
      ],
      extracts: [
        { name: 'domain', from: 'jsonpath', expr: '$.storage.domain' },
        { name: 'name', from: 'regex', expr: '"name":"([a-z-]+)"' },
      ],
    }),
  })
  expect(jsonpathApi.status === 201 && jsonpathApi.body.item.id === 'API-005', '五种断言接口创建失败')
  const jp = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: 'API-005', environmentId: 'ENV-001' }),
  })
  expect(
    jp.body.run.status === 'passed' && jp.body.result.assertions.every((item) => item.ok),
    `全部示例断言应通过：${JSON.stringify(jp.body.result)}`,
  )
  expect(
    jp.body.run.extracted.domain === 'testpilot' && jp.body.run.extracted.name === 'testpilot',
    `变量提取错误：${JSON.stringify(jp.body.run.extracted)}`,
  )

  const targetSpec = readFileSync(new URL('../../examples/target/openapi.json', import.meta.url), 'utf8')
  const targetImport = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: targetSpec }),
  })
  expect(
    targetImport.status === 200 && targetImport.body.imported === 20 && targetImport.body.items[0].id === 'API-006',
    `靶场 OpenAPI 导入失败：${JSON.stringify(targetImport.body)}`,
  )
  expect(
    targetImport.body.items.every((item) => item.params.length > 0 || item.responseFields.length > 0),
    `靶场接口应解析出参数/响应字段：${JSON.stringify(targetImport.body.items)}`,
  )
  const importedLogin = targetImport.body.items.find(
    (item) => item.method === 'POST' && item.path === '/api/auth/login',
  )
  expect(
    importedLogin &&
      typeof importedLogin.body === 'string' &&
      importedLogin.body.includes('"username": "demo"') &&
      importedLogin.body.includes('"password": ""') &&
      !importedLogin.body.includes('demo123'),
    `OpenAPI 请求体示例未导入或未脱敏：${JSON.stringify(importedLogin)}`,
  )
  const importedBodyFields = (importedLogin.params ?? []).filter((param) => param.in === 'body')
  expect(
    importedBodyFields.some(
      (param) => param.name === 'username' && param.type === 'string' && param.required === true,
    ) &&
      importedBodyFields.some(
        (param) => param.name === 'password' && param.type === 'string' && param.required === true,
      ),
    `OpenAPI 请求体字段类型/必填未解析：${JSON.stringify(importedBodyFields)}`,
  )
  const reimport = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: targetSpec }),
  })
  expect(
    reimport.body.imported === 0 && reimport.body.skippedExisting === 20,
    `重复导入应全部跳过：${JSON.stringify(reimport.body)}`,
  )
  const clearedBody = await api(`/tp/api/interfaces/${importedLogin.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ body: '' }),
  })
  expect(clearedBody.body.item.body === '', '清空请求体失败')
  const refill = await api('/tp/api/interfaces/import', {
    method: 'POST',
    body: JSON.stringify({ content: targetSpec }),
  })
  const refilledBody = await api(`/tp/api/interfaces/${importedLogin.id}`)
  expect(
    refill.body.imported === 0 &&
      refill.body.enriched >= 1 &&
      refilledBody.body.item.body.includes('"username": "demo"'),
    `重复导入应补全空请求体：${JSON.stringify(refill.body)}`,
  )

  const deps = await api('/tp/api/dependencies')
  expect(deps.status === 200 && deps.body.ok === true, `依赖图谱接口失败：${deps.status}`)
  const dep = deps.body
  expect(dep.stats.registeredInterfaces === 25, `依赖图谱登记接口数错误：${JSON.stringify(dep.stats)}`)
  expect(dep.stats.mappingCount >= 6, `依赖映射过少：${JSON.stringify(dep.stats)}`)
  expect(
    dep.stats.pendingCount === dep.stats.mappingCount && dep.stats.verifiedCount === 0,
    `待验证映射计数错误：${JSON.stringify(dep.stats)}`,
  )
  expect(
    dep.mappings.some(
      (item) =>
        item.sourceInterfaceId === 'API-009' &&
        item.targetInterfaceId === 'API-010' &&
        item.targetParam === 'product_id',
    ),
    `缺少商品列表→商品详情的 product_id 映射：${JSON.stringify(dep.mappings.map((item) => item.basis))}`,
  )
  expect(
    dep.mappings.some(
      (item) =>
        item.sourceInterfaceId === 'API-007' && item.targetInterfaceId === 'API-008' && item.targetParam === 'token',
    ),
    `缺少登录 token→用户信息 header 映射：${JSON.stringify(dep.mappings.map((item) => item.basis))}`,
  )
  expect(
    dep.nodes.length === 25 && dep.nodes.filter((node) => node.linked).length === dep.stats.linkedInterfaces,
    `依赖图谱节点错误：${JSON.stringify(dep.nodes)}`,
  )

  /* ---------- 生成用例（v1.1，ADR-0023） ---------- */

  const generate = await api('/tp/api/interfaces/API-006/generate-cases', {
    method: 'POST',
    body: JSON.stringify({ count: 2, focus: '优先覆盖异常与边界' }),
  })
  expect(
    generate.status === 201 &&
      generate.body.created.length === 2 &&
      generate.body.created.every(
        (item) =>
          item.interfaceId === 'API-006' &&
          item.status === 'draft' &&
          item.review === 'pending' &&
          item.testPointId === null &&
          item.kind === 'api' &&
          item.createdBy === 'ai' &&
          item.steps.length >= 2 &&
          JSON.stringify(item.caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
      ) &&
      generate.body.model === 'fake/fake-model',
    `AI 生成用例失败：${JSON.stringify(generate.body)}`,
  )
  expect(
    llmCalls.some((item) => String(item.system).includes('测试用例草稿')),
    `生成用例应使用生成提示：${JSON.stringify(llmCalls.map((item) => item.system))}`,
  )
  const generatedIds = generate.body.created.map((item) => item.id)
  expect(
    generatedIds.every((id) => /^CASE-\d{3,}$/.test(id)),
    `生成用例编号错误：${generatedIds.join(',')}`,
  )

  const scenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '健康检查节点流',
      description: '冒烟：5 步串行（前置 → 等待 → 断言 → 复核 → 收尾）',
      steps: [
        { kind: 'request', interfaceId: 'API-005', name: '前置：健康检查' },
        { kind: 'wait', waitMs: 20, name: '等待 20ms' },
        { kind: 'request', interfaceId: 'API-005', name: '断言：再查一次' },
        { kind: 'request', interfaceId: 'API-005', name: '复核：第三次' },
        { kind: 'wait', waitMs: 10, name: '收尾等待 10ms' },
      ],
    }),
  })
  expect(
    scenario.status === 200 && scenario.body.item.id === 'SCN-001',
    `节点流创建失败：${JSON.stringify(scenario.body)}`,
  )
  expect(
    scenario.body.item.steps.length === 5 && scenario.body.item.steps[0].nodeId === 'N1',
    `节点流步骤规范化错误：${JSON.stringify(scenario.body.item.steps)}`,
  )
  await api('/tp/api/scenarios/SCN-001', { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
  const scenarioRun = await api('/tp/api/scenarios/SCN-001/execute', {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(
    scenarioRun.status === 200 && /^RUN-\d{3,}$/.test(scenarioRun.body.run.id),
    `节点流执行失败：${JSON.stringify(scenarioRun.body)}`,
  )
  expect(
    scenarioRun.body.run.status === 'passed' &&
      scenarioRun.body.run.steps.length === 5 &&
      scenarioRun.body.run.steps.every((item) => item.status === 'passed') &&
      scenarioRun.body.run.steps[0].statusCode === 200,
    `节点流逐节点结果错误：${JSON.stringify(scenarioRun.body.run.steps)}`,
  )
  expect(
    scenarioRun.body.run.extracted.domain === 'testpilot',
    `节点流变量传递错误：${JSON.stringify(scenarioRun.body.run.extracted)}`,
  )

  // 单步明细：request / response 必须完整落库，供运行详情抽屉的「请求详情 / 响应详情」标签展示。
  const healthStep = scenarioRun.body.run.steps[0]
  expect(
    healthStep.request &&
      healthStep.request.method === 'GET' &&
      /^http:\/\/127\.0\.0\.1:\d+\/tp\/api\/health$/.test(healthStep.request.url) &&
      healthStep.request.headers &&
      typeof healthStep.request.headers === 'object' &&
      healthStep.request.body === null,
    `节点流单步请求明细错误：${JSON.stringify(healthStep.request)}`,
  )
  expect(
    healthStep.response &&
      healthStep.response.status === 200 &&
      /application\/json/i.test(healthStep.response.headers['content-type'] ?? '') &&
      healthStep.response.bodyPreview.includes('"ok":true'),
    `节点流单步响应明细错误：${JSON.stringify(healthStep.response)}`,
  )
  expect(
    scenarioRun.body.run.steps[1].kind === 'wait' &&
      scenarioRun.body.run.steps[1].request == null &&
      scenarioRun.body.run.steps[1].response == null,
    `等待步骤不应记录 HTTP 请求/响应明细：${JSON.stringify(scenarioRun.body.run.steps[1])}`,
  )

  const scenarioGenerate = await api('/tp/api/scenarios/SCN-001/generate-cases', {
    method: 'POST',
    body: JSON.stringify({ count: 2, focus: '覆盖主流程与失败中断' }),
  })
  expect(
    scenarioGenerate.status === 201 &&
      scenarioGenerate.body.created.length === 2 &&
      scenarioGenerate.body.created.every(
        (item) =>
          item.scenarioId === 'SCN-001' &&
          item.interfaceId === null &&
          item.status === 'draft' &&
          item.testPointId === null &&
          JSON.stringify(item.caseSpecCoveredFields) === JSON.stringify(['title', 'expected', 'cleanup']),
      ),
    `按场景生成用例失败：${JSON.stringify(scenarioGenerate.body)}`,
  )

  const interfaceRun = await api('/tp/api/interfaces/API-001/generate-and-run', {
    method: 'POST',
    body: JSON.stringify({ count: 1, environmentId: 'ENV-001' }),
  })
  expect(
    interfaceRun.status === 201 &&
      interfaceRun.body.created.length === 1 &&
      interfaceRun.body.scenario?.status === 'draft' &&
      interfaceRun.body.scenario?.steps?.[0]?.interfaceId === 'API-001' &&
      interfaceRun.body.run?.status === 'passed' &&
      interfaceRun.body.run?.kind === 'scenario',
    `接口生成并运行失败：${JSON.stringify(interfaceRun.body)}`,
  )

  const scenarioGenerateRun = await api('/tp/api/scenarios/SCN-001/generate-and-run', {
    method: 'POST',
    body: JSON.stringify({ count: 1, environmentId: 'ENV-001', focus: '主流程冒烟' }),
  })
  expect(
    scenarioGenerateRun.status === 201 &&
      scenarioGenerateRun.body.run?.status === 'passed' &&
      scenarioGenerateRun.body.created.length === 1,
    `场景生成并运行失败：${JSON.stringify(scenarioGenerateRun.body)}`,
  )

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const pollRun = async (runId) => {
    for (let i = 0; i < 50; i += 1) {
      const got = await api(`/tp/api/runs/${runId}`)
      if (got.body.item && !['queued', 'running'].includes(got.body.item.status)) return got.body.item
      await sleep(100)
    }
    throw new Error(`运行 ${runId} 轮询超时`)
  }
  const asyncScenario = await api('/tp/api/scenarios/SCN-001/execute?async=1', {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(
    asyncScenario.status === 202 && asyncScenario.body.run.status === 'queued',
    `异步节点流应 202 queued：${JSON.stringify(asyncScenario.body)}`,
  )
  const asyncScenarioDone = await pollRun(asyncScenario.body.run.id)
  expect(
    asyncScenarioDone.status === 'passed' && asyncScenarioDone.steps.length === 5,
    `异步节点流未通过：${JSON.stringify(asyncScenarioDone)}`,
  )

  const slowScenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '可取消节点流',
      steps: [
        { kind: 'wait', waitMs: 1500, name: '等待 1.5s' },
        { kind: 'request', interfaceId: 'API-005', name: '健康检查' },
      ],
    }),
  })
  expect(
    slowScenario.status === 200 && /^SCN-\d{3,}$/.test(slowScenario.body.item.id),
    `可取消节点流创建失败：${JSON.stringify(slowScenario.body)}`,
  )
  const slowScenarioId = slowScenario.body.item.id
  await api(`/tp/api/scenarios/${slowScenarioId}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
  const cancelTarget = await api(`/tp/api/scenarios/${slowScenarioId}/execute?async=1`, {
    method: 'POST',
    body: JSON.stringify({ environmentId: 'ENV-001' }),
  })
  expect(cancelTarget.status === 202, `可取消节点流异步启动失败：${JSON.stringify(cancelTarget.body)}`)
  const canceled = await api(`/tp/api/runs/${cancelTarget.body.run.id}/cancel`, { method: 'POST' })
  expect(
    canceled.status === 200 && canceled.body.item.status === 'canceled',
    `取消运行失败：${JSON.stringify(canceled.body)}`,
  )
  const canceledAgain = await api(`/tp/api/runs/${cancelTarget.body.run.id}/cancel`, { method: 'POST' })
  expect(
    canceledAgain.status === 200 &&
      canceledAgain.body.alreadyCanceled === true &&
      canceledAgain.body.item.status === 'canceled',
    `重复取消应幂等返回 200，实际 ${canceledAgain.status}`,
  )
  const canceledList = await api('/tp/api/runs?status=canceled&limit=10')
  expect(
    canceledList.body.items.some((item) => item.id === cancelTarget.body.run.id),
    `按状态筛选未返回取消运行：${JSON.stringify(canceledList.body.items.map((item) => item.id))}`,
  )
  const scenarioList = await api('/tp/api/scenarios?limit=10')
  expect(
    scenarioList.body.items.length >= 3 &&
      scenarioList.body.items.some((item) => item.id === 'SCN-001') &&
      scenarioList.body.items.some((item) => item.id === slowScenarioId),
    `节点流列表错误：${JSON.stringify(scenarioList.body)}`,
  )
  const badScenario = await api('/tp/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({ name: '坏节点流', steps: [{ kind: 'request' }] }),
  })
  expect(badScenario.status === 422, `缺少 interfaceId 应 422，实际 ${badScenario.status}`)

  const fm = await api('/tp/api/function-modules', {
    method: 'POST',
    body: JSON.stringify({ name: '账号认证', description: '注册/登录/找回密码' }),
  })
  expect(fm.status === 201 && fm.body.item.id === 'MOD-001', `功能模块创建失败：${JSON.stringify(fm.body)}`)
  const fmConfirm = await api('/tp/api/function-modules/MOD-001', {
    method: 'PATCH',
    body: JSON.stringify({ status: 'confirmed' }),
  })
  expect(fmConfirm.status === 200 && fmConfirm.body.item.status === 'confirmed', '功能模块确认失败')
  const br = await api('/tp/api/business-rules', {
    method: 'POST',
    body: JSON.stringify({ moduleId: 'MOD-001', title: '密码错误 5 次锁定 15 分钟', content: '错误次数按账号累计' }),
  })
  expect(
    br.status === 201 && br.body.item.id === 'BR-001' && br.body.item.moduleId === 'MOD-001',
    `业务规则创建失败：${JSON.stringify(br.body)}`,
  )
  const brList = await api('/tp/api/business-rules?moduleId=MOD-001')
  expect(brList.body.items.length === 1, `业务规则过滤错误：${JSON.stringify(brList.body)}`)
  const funcCase = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({
      title: '错误密码 5 次后锁定',
      moduleId: 'MOD-001',
      priority: 'P0',
      steps: ['输入错误密码', '断言锁定提示'],
    }),
  })
  expect(
    funcCase.status === 201 && funcCase.body.item.moduleId === 'MOD-001' && funcCase.body.item.review === 'pending',
    '功能用例创建失败',
  )
  const funcCasePass = await api(`/tp/api/cases/${funcCase.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ review: 'passed' }),
  })
  expect(funcCasePass.body.item.review === 'passed', '用例评审状态更新失败')
  const funcCaseLink = await api(`/tp/api/cases/${funcCase.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      testPointId: tp.body.item.id,
      title: '错误密码 5 次后锁定（已补充测试点）',
      steps: ['输入错误密码', '断言锁定提示', '检查账号解锁时间'],
    }),
  })
  expect(
    funcCaseLink.status === 200 && funcCaseLink.body.item.testPointId === tp.body.item.id,
    `用例关联测试点失败：${JSON.stringify(funcCaseLink.body)}`,
  )
  expect(
    funcCaseLink.body.item.steps.length === 3 && funcCaseLink.body.item.title.includes('已补充测试点'),
    '用例编辑内容未落库',
  )
  const funcCaseUnlink = await api(`/tp/api/cases/${funcCase.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ testPointId: null }),
  })
  expect(
    funcCaseUnlink.body.item.testPointId === null,
    `用例解除关联测试点失败：${JSON.stringify(funcCaseUnlink.body)}`,
  )
  const funcCaseLinkAgain = await api(`/tp/api/cases/${funcCase.body.item.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ testPointId: tp.body.item.id }),
  })
  expect(funcCaseLinkAgain.body.item.testPointId === tp.body.item.id, '用例重新关联测试点失败')
  const tempCase = await api('/tp/api/cases', {
    method: 'POST',
    body: JSON.stringify({ title: '待删除的功能用例', priority: 'P3' }),
  })
  const tempCaseDel = await api(`/tp/api/cases/${tempCase.body.item.id}`, { method: 'DELETE' })
  expect(
    tempCaseDel.status === 200 && tempCaseDel.body.ok === true,
    `用例删除失败：${JSON.stringify(tempCaseDel.body)}`,
  )
  const tempCaseDelAgain = await api(`/tp/api/cases/${tempCase.body.item.id}`, { method: 'DELETE' })
  expect(tempCaseDelAgain.status === 404, `重复删除用例应返回 404，实际 ${tempCaseDelAgain.status}`)
  const caseListAfterDelete = await api('/tp/api/cases')
  expect(
    caseListAfterDelete.body.items.every((item) => item.id !== tempCase.body.item.id),
    '已删除用例仍在列表中',
  )
  const fmList = await api('/tp/api/function-modules')
  const fmItem = fmList.body.items.find((item) => item.id === 'MOD-001')
  expect(fmItem && fmItem.ruleCount === 1 && fmItem.caseCount === 1, `功能模块计数错误：${JSON.stringify(fmItem)}`)

  // PRD v3.3：7 大业务模块默认全部可见。
  const settingsDefault = await api('/tp/api/settings')
  const defaultModules = settingsDefault.body.settings.modules
  expect(
    ['functional', 'api', 'web', 'app', 'perf', 'db', 'defect'].every((key) => defaultModules[key] === true),
    `默认设置错误：${JSON.stringify(settingsDefault.body.settings)}`,
  )
  const settingsDisableDefect = await api('/tp/api/settings', {
    method: 'PATCH',
    body: JSON.stringify({ modules: { defect: false } }),
  })
  expect(
    settingsDisableDefect.body.settings.modules.defect === false,
    `缺陷管理应可在设置中关闭：${JSON.stringify(settingsDisableDefect.body)}`,
  )
  const settingsEnableDefect = await api('/tp/api/settings', {
    method: 'PATCH',
    body: JSON.stringify({ modules: { defect: true } }),
  })
  expect(
    settingsEnableDefect.body.settings.modules.defect === true,
    `缺陷管理应可在设置中手动开启：${JSON.stringify(settingsEnableDefect.body)}`,
  )
  const settingsPatch = await api('/tp/api/settings', {
    method: 'PATCH',
    body: JSON.stringify({ modules: { web: true, functional: false }, submenus: { 'testsuite:overview': false } }),
  })
  expect(
    settingsPatch.status === 200 &&
      settingsPatch.body.settings.modules.functional === true &&
      settingsPatch.body.settings.modules.web === true &&
      settingsPatch.body.settings.submenus['testsuite:overview'] === false,
    `设置更新错误：${JSON.stringify(settingsPatch.body)}`,
  )
  const settingsUnknownSubmenu = await api('/tp/api/settings', {
    method: 'PATCH',
    body: JSON.stringify({ submenus: { 'testsuite:quickstart': false } }),
  })
  expect(
    settingsUnknownSubmenu.status === 422 && String(settingsUnknownSubmenu.body.error).includes('未知的子菜单键'),
    `未知子菜单键应返回 422：${JSON.stringify(settingsUnknownSubmenu.body)}`,
  )

  // 测试工作区登记清单：初始未初始化，PUT 去重落库，空清单被拒，且不随工作区头隔离。
  const registryEmpty = await api('/tp/api/workspace-registry')
  expect(
    registryEmpty.body.initialized === false && registryEmpty.body.workspaceIds.length === 0,
    `登记清单初始状态错误：${JSON.stringify(registryEmpty.body)}`,
  )
  const registryPut = await api('/tp/api/workspace-registry', {
    method: 'PUT',
    body: JSON.stringify({ workspaceIds: ['ws-a', 'ws-b', 'ws-a'] }),
  })
  expect(
    registryPut.status === 200 && registryPut.body.workspaceIds.join(',') === 'ws-a,ws-b',
    `登记清单保存错误：${JSON.stringify(registryPut.body)}`,
  )
  const registryOther = await api('/tp/api/workspace-registry', { headers: { 'x-tp-workspace': 'ws-other' } })
  expect(
    registryOther.body.initialized === true && registryOther.body.workspaceIds.join(',') === 'ws-a,ws-b',
    `登记清单应全局共享：${JSON.stringify(registryOther.body)}`,
  )
  const registryReject = await api('/tp/api/workspace-registry', {
    method: 'PUT',
    body: JSON.stringify({ workspaceIds: [] }),
  })
  expect(registryReject.status === 422, `空清单应被拒绝：${registryReject.status}`)

  const failRun = await api('/tp/api/execute', {
    method: 'POST',
    body: JSON.stringify({
      interfaceId: 'API-005',
      environmentId: 'ENV-001',
      assertions: [{ type: 'status', expected: 201 }],
    }),
  })
  expect(
    failRun.status === 200 && failRun.body.run.status === 'failed',
    `失败运行构造失败：${JSON.stringify(failRun.body.run)}`,
  )
  const llmBeforeAnalyze = llmCalls.length
  const analysis = await api(`/tp/api/runs/${failRun.body.run.id}/analyze`, { method: 'POST' })
  expect(
    analysis.status === 200 &&
      analysis.body.analysis.model === 'fake/fake-model' &&
      analysis.body.analysis.evidence.length === 2 &&
      llmCalls.length === llmBeforeAnalyze + 1 &&
      llmCalls[llmCalls.length - 1].provider === 'fake',
    `AI 失败归因错误：${JSON.stringify(analysis.body)}`,
  )
  const analyzePassed = await api(`/tp/api/runs/${scenarioRun.body.run.id}/analyze`, { method: 'POST' })
  expect(analyzePassed.status === 422, `通过的运行不应归因，实际 ${analyzePassed.status}`)
  const sourceLlmBefore = llmCalls.length
  const sourceAnalyze = await api('/tp/api/source/analyze', {
    method: 'POST',
    body: JSON.stringify({ hint: '冒烟：验证模型输出重试' }),
  })
  expect(
    sourceAnalyze.status === 200 &&
      sourceAnalyze.body.ok === true &&
      String(sourceAnalyze.body.summary).includes('冒烟') &&
      llmCalls.length === sourceLlmBefore + 2,
    `变更分析重试异常：status=${sourceAnalyze.status} calls=${llmCalls.length - sourceLlmBefore} body=${JSON.stringify(sourceAnalyze.body).slice(0, 300)}`,
  )

  const defect = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ runId: failRun.body.run.id, severity: 'critical', description: '冒烟：状态码断言不一致' }),
  })
  expect(
    defect.status === 201 &&
      defect.body.item.id === 'BUG-001' &&
      defect.body.item.runId === failRun.body.run.id &&
      defect.body.item.expected === '201' &&
      defect.body.item.steps.length >= 2 &&
      defect.body.run.defectId === 'BUG-001',
    `缺陷创建错误：${JSON.stringify(defect.body)}`,
  )
  const defectDup = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ runId: failRun.body.run.id }),
  })
  expect(defectDup.status === 409, `重复建缺陷应 409，实际 ${defectDup.status}`)
  const defectList = await api('/tp/api/defects')
  expect(
    defectList.body.items.length === 1 &&
      defectList.body.counts.open === 1 &&
      defectList.body.items[0].status === 'open',
    `缺陷列表错误：${JSON.stringify(defectList.body)}`,
  )
  const defectInProgress = await api('/tp/api/defects/BUG-001', {
    method: 'PATCH',
    body: JSON.stringify({ status: 'in_progress' }),
  })
  expect(defectInProgress.body.item.status === 'in_progress', '缺陷进入处理中失败')
  const defectSkip = await api('/tp/api/defects/BUG-001', {
    method: 'PATCH',
    body: JSON.stringify({ status: 'closed' }),
  })
  expect(defectSkip.status === 422, `in_progress → closed 应 422，实际 ${defectSkip.status}`)
  const defectResolved = await api('/tp/api/defects/BUG-001', {
    method: 'PATCH',
    body: JSON.stringify({ status: 'resolved' }),
  })
  const defectClosed = await api('/tp/api/defects/BUG-001', {
    method: 'PATCH',
    body: JSON.stringify({ status: 'closed' }),
  })
  expect(defectResolved.body.item.status === 'resolved' && defectClosed.body.item.status === 'closed', '缺陷关闭失败')
  const defectEdited = await api('/tp/api/defects/BUG-001', {
    method: 'PATCH',
    body: JSON.stringify({
      title: '冒烟：缺陷编辑验证',
      severity: 'blocker',
      description: '编辑后的描述',
      expected: '编辑后的预期',
      actual: '编辑后的实际',
      steps: ['打开页面', '点击按钮'],
      assignee: 'poco',
    }),
  })
  expect(
    defectEdited.status === 200 &&
      defectEdited.body.item.title === '冒烟：缺陷编辑验证' &&
      defectEdited.body.item.severity === 'blocker' &&
      defectEdited.body.item.description === '编辑后的描述' &&
      defectEdited.body.item.expected === '编辑后的预期' &&
      defectEdited.body.item.actual === '编辑后的实际' &&
      defectEdited.body.item.steps.length === 2 &&
      defectEdited.body.item.assignee === 'poco' &&
      defectEdited.body.item.status === 'closed',
    `缺陷编辑保存错误：${JSON.stringify(defectEdited.body)}`,
  )
  const defectEditEmpty = await api('/tp/api/defects/BUG-001', {
    method: 'PATCH',
    body: JSON.stringify({ title: '  ' }),
  })
  expect(defectEditEmpty.status === 422, `缺陷标题为空应 422，实际 ${defectEditEmpty.status}`)

  /* ---------- v1.1：运行报告导出（Markdown / JSON / HTML） ---------- */
  const reportMd = await api(`/tp/api/runs/${failRun.body.run.id}/report?format=md`)
  expect(
    reportMd.status === 200 &&
      reportMd.body.format === 'md' &&
      reportMd.body.filename === `${failRun.body.run.id}.md` &&
      String(reportMd.body.contentType).startsWith('text/markdown'),
    `报告导出（md）错误：${JSON.stringify({ status: reportMd.status, body: reportMd.body && reportMd.body.filename })}`,
  )
  const reportMdText = String(reportMd.body.content)
  for (const expected of [
    '# 运行报告',
    failRun.body.run.id,
    '## 断言（0/1 通过）',
    '## AI 失败归因',
    '## 关联缺陷',
    'BUG-001',
    '## 提取变量',
  ]) {
    expect(reportMdText.includes(expected), `Markdown 报告缺少 ${JSON.stringify(expected)}`)
  }
  const reportJson = await api(`/tp/api/runs/${failRun.body.run.id}/report?format=json`)
  const reportJsonText = String(reportJson.body.content)
  let reportParsed
  try {
    reportParsed = JSON.parse(reportJsonText)
  } catch {
    reportParsed = null
  }
  expect(
    reportJson.status === 200 &&
      reportJson.body.filename === `${failRun.body.run.id}.json` &&
      String(reportJson.body.contentType).startsWith('application/json') &&
      reportParsed !== null &&
      reportParsed.run.id === failRun.body.run.id &&
      reportParsed.defect.id === 'BUG-001',
    'JSON 报告导出错误',
  )
  const reportHtml = await api(`/tp/api/runs/${failRun.body.run.id}/report?format=html`)
  const reportHtmlText = String(reportHtml.body.content)
  expect(
    reportHtml.status === 200 &&
      reportHtml.body.filename === `${failRun.body.run.id}.html` &&
      reportHtmlText.includes('<!doctype html>') === reportHtmlText.toLowerCase().includes('<!doctype html>') &&
      reportHtmlText.includes('运行报告') &&
      reportHtmlText.includes('BUG-001') &&
      !reportHtmlText.includes('undefined'),
    'HTML 报告导出错误',
  )
  const reportDefault = await api(`/tp/api/runs/${failRun.body.run.id}/report?format=docx`)
  expect(reportDefault.status === 200 && reportDefault.body.format === 'md', '非法 format 应回退为 Markdown')
  const reportMissing = await api('/tp/api/runs/RUN-999/report')
  expect(reportMissing.status === 404, `不存在的运行导出应 404，实际 ${reportMissing.status}`)

  /* ---------- v1.1：运行汇总报告（近 N 天，Markdown/JSON/HTML） ---------- */
  const summaryMd = await api('/tp/api/reports/summary?days=7&format=md')
  expect(
    summaryMd.status === 200 &&
      summaryMd.body.format === 'md' &&
      String(summaryMd.body.filename).startsWith('runs-summary-'),
    `汇总报告（md）错误：${JSON.stringify({ status: summaryMd.status })}`,
  )
  const summaryText = String(summaryMd.body.content)
  for (const expected of [
    '# 运行汇总报告（近 7 天）',
    '## 状态分布',
    '## 类型分布',
    '## 每日趋势',
    '## 失败与取消明细（前 10 条）',
    '## 通过率'.replace('## ', ''),
  ]) {
    expect(summaryText.includes(expected), `汇总报告缺少 ${JSON.stringify(expected)}`)
  }
  const summaryJson = await api('/tp/api/reports/summary?days=30&format=json')
  let summaryParsed
  try {
    summaryParsed = JSON.parse(String(summaryJson.body.content))
  } catch {
    summaryParsed = null
  }
  expect(
    summaryJson.status === 200 &&
      summaryParsed !== null &&
      summaryParsed.days === 30 &&
      summaryParsed.stats.total >= 1 &&
      typeof summaryParsed.stats.byStatus.passed === 'number' &&
      Array.isArray(summaryParsed.daily) &&
      summaryParsed.daily.length === 30,
    '汇总报告（JSON）错误',
  )
  const summaryHtml = await api('/tp/api/reports/summary?format=html')
  expect(
    summaryHtml.status === 200 &&
      String(summaryHtml.body.content).includes('运行汇总报告') &&
      String(summaryHtml.body.content).includes('每日趋势') &&
      !String(summaryHtml.body.content).includes('undefined'),
    '汇总报告（HTML）错误',
  )
  const summaryFallback = await api('/tp/api/reports/summary?format=docx')
  expect(summaryFallback.status === 200 && summaryFallback.body.format === 'md', '汇总报告非法 format 应回退 md')

  const toolGenerateScenario = await cliJson([
    'cases',
    'generate',
    '--scenario',
    'SCN-001',
    '--data',
    JSON.stringify({ count: 1 }),
  ])
  expect(
    toolGenerateScenario.created.length === 1 && toolGenerateScenario.created[0].scenarioId === 'SCN-001',
    `CLI cases generate --scenario 失败：${JSON.stringify(toolGenerateScenario)}`,
  )

  const toolGenerateRun = await cliJson([
    'cases',
    'generate',
    '--interface',
    'API-001',
    '--data',
    JSON.stringify({ count: 1, environmentId: 'ENV-001' }),
  ])
  expect(
    toolGenerateRun.created.length === 1 && toolGenerateRun.run?.status === 'passed',
    `CLI 生成并运行失败：${JSON.stringify(toolGenerateRun)}`,
  )

  const toolGenerate = await cliJson([
    'cases',
    'generate',
    '--interface',
    'API-006',
    '--data',
    JSON.stringify({ count: 1, focus: '冒烟：CLI生成' }),
  ])
  expect(
    toolGenerate.created.length === 1 &&
      toolGenerate.created[0].interfaceId === 'API-006' &&
      toolGenerate.created[0].status === 'draft',
    `CLI cases generate --interface 失败：${JSON.stringify(toolGenerate)}`,
  )

  const toolDefect = await cliJson(['draft', 'defects', '--stdin'], {
    stdin: JSON.stringify({ title: '人工登记缺陷', severity: 'minor' }),
  })
  expect(
    toolDefect.item.id === 'BUG-002' && toolDefect.item.runId === null,
    `CLI draft defects 错误：${JSON.stringify(toolDefect)}`,
  )
  const toolDefectList = await cliJson(['query', 'defects', '--limit', '10'])
  expect(toolDefectList.items.length === 2, `CLI query defects 应返回 2 个：${JSON.stringify(toolDefectList)}`)
  const toolDefectMoved = await cliJson(['defect', 'status', 'BUG-002', '--to', 'resolved'])
  expect(toolDefectMoved.item.status === 'resolved', 'CLI defect status 错误')

  Object.assign(ctx, {
    again,
    analysis,
    asyncScenarioDone,
    blocked,
    br,
    canceled,
    cliJson,
    cliRun,
    cs,
    defect,
    defectClosed,
    dep,
    doc,
    env,
    failRun,
    fm,
    funcCase,
    generatedIds,
    importHistory,
    imported,
    interfaceRun,
    jp,
    listed,
    overview,
    pollRun,
    runsList,
    scenario,
    scenarioGenerate,
    scenarioGenerateRun,
    scenarioRun,
    settingsPatch,
    toolDefect,
    toolGenerate,
    tp,
  })
}

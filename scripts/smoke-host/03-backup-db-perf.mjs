/** smoke-host 子模块：03-backup-db-perf.mjs（从 scripts/smoke-host.mjs 拆分，保持断言顺序与隔离不变）。 */
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function runBackupDbAndPerf(ctx) {
  const { api, authBase, base, createdWorkspaces, doc, expect, makeDocx, plan, token } = ctx

  // v1.3：项目设置与数据（备份 / 恢复）
  // 先制造「非默认安全配置 + 启用中的计划 + 有效计划授权凭证」，用于验证恢复后的安全收口。
  const restoreEgressOn = await api('/tp/api/security/egress', {
    method: 'PATCH',
    body: JSON.stringify({ sqlResults: true }),
  })
  expect(
    restoreEgressOn.status === 200 && restoreEgressOn.body.workspaceSecurity?.aiEgress?.sqlResults === true,
    `备份前设置非默认 AI 外发开关失败：${JSON.stringify(restoreEgressOn.body).slice(0, 200)}`,
  )
  const restorePlanId = plan.body.item.id
  const restorePlanIssue = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_plan_auth', action: 'plan_enable', targetId: restorePlanId }),
  })
  expect(restorePlanIssue.status === 201, `恢复回归签发计划凭证失败：${JSON.stringify(restorePlanIssue.body)}`)
  const restorePlanCredId = restorePlanIssue.body.credential?.id
  const restorePlanEnable = await api(`/tp/api/plans/${restorePlanId}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true, environmentId: 'ENV-001', authCredentialId: restorePlanCredId }),
  })
  expect(
    restorePlanEnable.status === 200 && restorePlanEnable.body.item?.enabled === true,
    `恢复回归启用计划失败：${JSON.stringify(restorePlanEnable.body).slice(0, 200)}`,
  )
  const backup = await api('/tp/api/backup')
  expect(
    backup.status === 200 &&
      backup.body.formatVersion === 1 &&
      backup.body.tables.projects &&
      Object.keys(backup.body.tables.projects).length === 1,
    `备份导出异常：${JSON.stringify(backup.body).slice(0, 200)}`,
  )
  expect(
    !Object.keys(backup.body.tables?.settings ?? {}).some((key) =>
      ['cred-', 'cred:', 'security-', 'security:', 'app_profile-', 'app_profile:'].some((prefix) =>
        key.startsWith(prefix),
      ),
    ),
    '备份不得导出硬凭证、工作区安全配置或应用档案配置（cred-*/cred:*/security-*/security:*/app_profile-*/app_profile:*）',
  )
  const docsBefore = Object.keys(backup.body.tables.docs).length
  const extraDoc = await api('/tp/api/docs', { method: 'POST', body: JSON.stringify({ title: '备份恢复测试文档' }) })
  expect(extraDoc.status === 201, '备份前新增文档失败')
  const badConfirm = await api('/tp/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({ backup: backup.body, confirm: 'nope' }),
  })
  expect(badConfirm.status === 400, `错误确认口令应 400，实际 ${badConfirm.status}`)
  const unknownTable = await api('/tp/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({ backup: { tables: { not_a_table: {} } }, confirm: 'RESTORE' }),
  })
  expect(unknownTable.status === 422, `未知表应 422，实际 ${unknownTable.status}`)
  const badRecordBackup = await api('/tp/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({
      backup: {
        tables: {
          docs: {
            'DOC-BAD': { id: 'DOC-BAD', title: 123 },
          },
        },
      },
      confirm: 'RESTORE',
    }),
  })
  expect(badRecordBackup.status === 422, `非法记录备份应 422 拒绝，实际 ${badRecordBackup.status}`)
  const docsStillIntact = await api('/tp/api/docs')
  expect(
    docsStillIntact.body.items.some((item) => item.id === extraDoc.body.item.id),
    '校验失败不应删除现有数据',
  )
  // 备份后改动安全配置，制造一条应被保留的审计记录；overwrite 恢复既不能回滚安全配置，也不能清掉审计。
  const restoreEgressOff = await api('/tp/api/security/egress', {
    method: 'PATCH',
    body: JSON.stringify({ sqlResults: false }),
  })
  expect(restoreEgressOff.status === 200, `备份后关闭 AI sqlResults 外发失败：${JSON.stringify(restoreEgressOff.body)}`)
  const restoreAuditBefore = await api('/tp/api/audit?limit=200')
  const restoreAuditMark = restoreAuditBefore.body.items.find(
    (entry) => entry.action === 'security.egress.update' && String(entry.detail).includes('"sqlResults":false'),
  )
  expect(
    Boolean(restoreAuditMark),
    `恢复前应能查到 sqlResults=false 的审计记录：${JSON.stringify(restoreAuditBefore.body).slice(0, 200)}`,
  )
  const restored = await api('/tp/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({ backup: backup.body, confirm: 'RESTORE' }),
  })
  expect(
    restored.status === 200 &&
      restored.body.counts.docs === docsBefore &&
      restored.body.counts.smoke === undefined &&
      typeof restored.body.snapshotName === 'string' &&
      restored.body.snapshotName.startsWith('snapshot-') &&
      restored.body.plansPaused === true,
    `恢复失败或缺少快照：${JSON.stringify(restored.body).slice(0, 200)}`,
  )
  const restoredPlans = await api('/tp/api/plans')
  const restoredPlanItem = restoredPlans.body.items.find((item) => item.id === restorePlanId)
  expect(
    Boolean(restoredPlanItem) &&
      restoredPlanItem.enabled === false &&
      restoredPlanItem.paused === true &&
      restoredPlanItem.authCredentialId === null,
    `恢复后计划应暂停并解除凭证绑定：${JSON.stringify(restoredPlanItem)}`,
  )
  const credsAfterRestore = await api('/tp/api/credentials')
  const revokedPlanCred = credsAfterRestore.body.items.find((item) => item.id === restorePlanCredId)
  expect(
    Boolean(revokedPlanCred) && typeof revokedPlanCred.revokedAt === 'string' && revokedPlanCred.revokedAt.length > 0,
    `恢复后计划授权凭证应被作废：${JSON.stringify(revokedPlanCred)}`,
  )
  const reuseOldCred = await api(`/tp/api/plans/${restorePlanId}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true, environmentId: 'ENV-001', authCredentialId: restorePlanCredId }),
  })
  expect(
    reuseOldCred.status === 403 && reuseOldCred.body.code === 'L2_CREDENTIAL_INVALID',
    `恢复后旧计划授权凭证不应可复用：${reuseOldCred.status} ${JSON.stringify(reuseOldCred.body).slice(0, 200)}`,
  )
  const securityAfterOverwrite = await api('/tp/api/security/config')
  expect(
    securityAfterOverwrite.body.workspaceSecurity?.aiEgress?.sqlResults === false,
    `overwrite 恢复不应回滚当前安全配置：${JSON.stringify(securityAfterOverwrite.body?.workspaceSecurity?.aiEgress)}`,
  )
  const auditAfterOverwrite = await api('/tp/api/audit?limit=200')
  expect(
    auditAfterOverwrite.body.items.some((entry) => entry.id === restoreAuditMark.id),
    '恢复后应合并保留备份之后产生的审计日志',
  )
  expect(
    restored.body.missingCredentials?.some((entry) => entry.kind === 'environment' && entry.id === 'ENV-002'),
    `恢复响应应列出缺失密钥的环境 ENV-002：${JSON.stringify(restored.body.missingCredentials)}`,
  )
  const snapRes = await fetch(`${base}${restored.body.snapshotDownloadUrl}`, { headers: { 'x-tp-token': token } })
  expect(snapRes.status === 200, `恢复前快照应可下载，实际 ${snapRes.status}`)
  const snapJson = await snapRes.json()
  expect(
    snapJson.tables?.docs && Object.keys(snapJson.tables.docs).some((k) => k === extraDoc.body.item.id),
    '恢复前快照应保留操作前新增文档',
  )
  const docsAfterRestore = await api('/tp/api/docs')
  expect(
    docsAfterRestore.body.items.length === docsBefore &&
      !docsAfterRestore.body.items.some((item) => item.id === extraDoc.body.item.id),
    '恢复后数据未回到备份时状态',
  )
  // 恢复前自动快照必须可以再次导入（checksum 覆盖全部 domainSpec 表，全局表按空对象参与校验）。
  const snapRestore = await api('/tp/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({ backup: snapJson, confirm: 'RESTORE' }),
  })
  expect(
    snapRestore.status === 200 &&
      snapRestore.body.counts?.docs === docsBefore + 1 &&
      typeof snapRestore.body.snapshotName === 'string',
    `自动快照应可直接恢复：${snapRestore.status} ${JSON.stringify(snapRestore.body).slice(0, 240)}`,
  )
  const docsAfterSnapRestore = await api('/tp/api/docs')
  expect(
    docsAfterSnapRestore.body.items.some((item) => item.id === extraDoc.body.item.id),
    '恢复自动快照后应回到该快照时点（包含新增文档）',
  )
  // new_workspace：无需先手工创建工作区——后端调用宿主注册表自动建区、重映射实体 ID、
  // 重置新工作区安全配置为最严默认、暂停计划并作废旧计划凭证；源工作区数据/安全配置不受影响。
  const egressBeforeNewWorkspace = await api('/tp/api/security/egress', {
    method: 'PATCH',
    body: JSON.stringify({ sqlResults: true, screenshotsAndTraces: true }),
  })
  expect(egressBeforeNewWorkspace.status === 200, 'new_workspace 恢复前设置非默认安全配置失败')
  const restoredNewWorkspace = await api('/tp/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({ backup: backup.body, confirm: 'RESTORE', mode: 'new_workspace' }),
  })
  expect(
    restoredNewWorkspace.status === 200 &&
      restoredNewWorkspace.body.plansPaused === true &&
      restoredNewWorkspace.body.counts?.docs === docsBefore &&
      restoredNewWorkspace.body.snapshotName === undefined &&
      createdWorkspaces.length === 1 &&
      restoredNewWorkspace.body.newWorkspace?.workspaceId === createdWorkspaces[0].id &&
      typeof restoredNewWorkspace.body.newWorkspace?.title === 'string' &&
      restoredNewWorkspace.body.newWorkspace.title.length > 0 &&
      typeof restoredNewWorkspace.body.newWorkspace?.path === 'string',
    `new_workspace 应自动创建并登记新工作区：${JSON.stringify(restoredNewWorkspace.body).slice(0, 400)}`,
  )
  const importedWorkspace = restoredNewWorkspace.body.newWorkspace
  const importedHeaders = {
    'x-tp-workspace': importedWorkspace.workspaceId,
    'x-tp-workspace-name': encodeURIComponent(importedWorkspace.title),
  }
  expect(
    importedWorkspace.workspaceId !== 'PROJ-001',
    `自动创建的新工作区 ID 不应等于当前工作区：${importedWorkspace.workspaceId}`,
  )
  const importedRegistry = await api('/tp/api/workspace-registry')
  expect(
    importedRegistry.body.workspaceIds?.includes(importedWorkspace.workspaceId),
    `new_workspace 恢复应把新工作区写入登记清单：${JSON.stringify(importedRegistry.body)}`,
  )
  const securityAfterNewWorkspace = await api('/tp/api/security/config')
  const egressAfterNewWorkspace = securityAfterNewWorkspace.body.workspaceSecurity?.aiEgress ?? {}
  expect(
    egressAfterNewWorkspace.sqlResults === true && egressAfterNewWorkspace.screenshotsAndTraces === true,
    `new_workspace 恢复后源工作区不应被重置安全配置：${JSON.stringify(securityAfterNewWorkspace.body?.workspaceSecurity)}`,
  )
  const importedSecurity = await api('/tp/api/security/config', { headers: importedHeaders })
  const importedEgress = importedSecurity.body.workspaceSecurity?.aiEgress ?? {}
  expect(
    importedEgress.docsAndText === true &&
      importedEgress.redactedLogs === true &&
      importedEgress.sqlResults === false &&
      importedEgress.screenshotsAndTraces === false &&
      (importedSecurity.body.workspaceSecurity?.allowlist ?? []).length === 0,
    `new_workspace 恢复后新工作区安全配置应为最严默认值：${JSON.stringify(importedSecurity.body?.workspaceSecurity)}`,
  )
  const importedPlans = await api('/tp/api/plans', { headers: importedHeaders })
  const importedPlan = importedPlans.body.items.find((item) => item.name === plan.body.item.name)
  expect(
    Boolean(importedPlan) &&
      importedPlan.id !== restorePlanId &&
      importedPlan.enabled === false &&
      importedPlan.paused === true &&
      importedPlan.authCredentialId === null,
    `new_workspace 恢复后计划应暂停、解除凭证绑定并重映射 ID：${JSON.stringify(importedPlans.body.items)}`,
  )
  const importedCreds = await api('/tp/api/credentials', { headers: importedHeaders })
  expect(
    !importedCreds.body.items.some((item) => item.id === restorePlanCredId),
    'new_workspace 恢复不得把旧工作区的计划授权凭证带入新工作区',
  )
  const importedDocs = await api('/tp/api/docs', { headers: importedHeaders })
  const backupDocIds = Object.keys(backup.body.tables.docs)
  expect(
    importedDocs.body.items.length === docsBefore &&
      importedDocs.body.items.every(
        (item) => !backupDocIds.includes(item.id) && item.projectId === importedWorkspace.workspaceId,
      ),
    `new_workspace 恢复后文档应全部重映射 ID 并归属新工作区：${JSON.stringify(importedDocs.body.items?.slice(0, 3))}`,
  )
  const sourceDocsAfterNewWorkspace = await api('/tp/api/docs')
  expect(
    sourceDocsAfterNewWorkspace.body.items.length === docsBefore + 1 &&
      sourceDocsAfterNewWorkspace.body.items.some((item) => item.id === extraDoc.body.item.id),
    'new_workspace 导入不应改动源工作区当前文档',
  )
  const missingAfterNewWorkspace = restoredNewWorkspace.body.missingCredentials ?? []
  expect(
    missingAfterNewWorkspace.some((entry) => entry.kind === 'environment' && entry.id !== 'ENV-002'),
    `new_workspace 响应应给出重映射后的缺失密钥环境：${JSON.stringify(missingAfterNewWorkspace)}`,
  )
  const importedEnvs = await api('/tp/api/environments', { headers: importedHeaders })
  const importedDbs = await api('/tp/api/db/connections', { headers: importedHeaders })
  expect(
    missingAfterNewWorkspace.every((entry) =>
      entry.kind === 'environment'
        ? importedEnvs.body.items.some((envItem) => envItem.id === entry.id)
        : importedDbs.body.items.some((dbItem) => dbItem.id === entry.id),
    ),
    `new_workspace 缺失密钥清单应引用新工作区重映射后的 ID：${JSON.stringify(missingAfterNewWorkspace)}`,
  )
  const importedAudit = await api('/tp/api/audit?limit=200', { headers: importedHeaders })
  expect(
    !importedAudit.body.items.some((entry) => entry.id === restoreAuditMark.id),
    'new_workspace 恢复后新工作区不应包含源工作区备份之后产生的审计日志',
  )
  const backupAuditIds = Object.keys(backup.body.tables.auditlogs ?? {})
  expect(
    backupAuditIds.length > 0 &&
      importedAudit.body.items.some(
        (entry) => entry.action === 'security.egress.update' && String(entry.detail).includes('"sqlResults":true'),
      ),
    `new_workspace 恢复应导入备份内的审计日志（ID 已重映射）：${JSON.stringify(importedAudit.body.items?.slice(0, 5))}`,
  )
  expect(
    importedAudit.body.items.some(
      (entry) => entry.action === 'backup.restore' && entry.projectId === importedWorkspace.workspaceId,
    ),
    'new_workspace 恢复的 backup.restore 审计应归属新工作区',
  )
  const auditAfterNewWorkspace = await api('/tp/api/audit?limit=200')
  expect(
    auditAfterNewWorkspace.body.items.some((entry) => entry.id === restoreAuditMark.id),
    'new_workspace 恢复不应清掉源工作区的历史审计日志',
  )
  // 本块为验证保留语义把源工作区外发开关临时调高；收尾恢复最严默认，避免污染后续 #275 的默认值断言。
  const egressResetAfterV13 = await api('/tp/api/security/egress', {
    method: 'PATCH',
    body: JSON.stringify({ sqlResults: false, screenshotsAndTraces: false }),
  })
  expect(
    egressResetAfterV13.status === 200,
    `v1.3 收尾恢复默认安全配置失败：${JSON.stringify(egressResetAfterV13.body)}`,
  )
  console.log(
    `- v1.3: 备份表=${Object.keys(backup.body.tables).length} 恢复后文档=${docsAfterRestore.body.items.length} 计划暂停/凭证作废/安全配置保留/快照可用/new_workspace 自动建区+重映射已校验`,
  )

  // v1.3：知识库文档导入（txt / docx / 非法 docx）
  const txtImport = await api('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({
      fileName: '登录需求说明.txt',
      base64: Buffer.from('登录支持账号密码与短信验证码。').toString('base64'),
    }),
  })
  expect(
    txtImport.status === 201 && txtImport.body.item.format === 'txt' && txtImport.body.item.title === '登录需求说明',
    `txt 导入失败：${JSON.stringify(txtImport.body)}`,
  )
  expect(txtImport.body.item.source === 'file', '导入文档 source 应为 file')
  const docxImport = await api('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({
      fileName: '电商需求.docx',
      base64: makeDocx(['账号认证', '支持注册、登录、找回密码。']).toString('base64'),
    }),
  })
  expect(
    docxImport.status === 201 &&
      docxImport.body.item.format === 'docx' &&
      docxImport.body.item.content.includes('账号认证') &&
      docxImport.body.item.content.includes('找回密码'),
    `docx 导入失败：${JSON.stringify(docxImport.body).slice(0, 200)}`,
  )
  const badDocx = await api('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'broken.docx', base64: Buffer.from('not-a-zip').toString('base64') }),
  })
  expect(
    badDocx.status === 422 && String(badDocx.body.error ?? '').includes('DOCX'),
    `非法 docx 应 422：${JSON.stringify(badDocx.body)}`,
  )
  const dupImport = await api('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({
      fileName: '登录需求说明.txt',
      base64: Buffer.from('登录支持账号密码与短信验证码。').toString('base64'),
    }),
  })
  expect(
    dupImport.status === 409 && String(dupImport.body.error ?? '').includes(txtImport.body.item.id),
    `重复导入应 409 并指出已有文档：${JSON.stringify(dupImport.body)}`,
  )
  const badExtImport = await api('/tp/api/docs/import', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'payload.exe', base64: Buffer.from('MZ').toString('base64') }),
  })
  expect(
    badExtImport.status === 422 && String(badExtImport.body.error ?? '').includes('不支持的文件格式'),
    `非法扩展名应 422：${JSON.stringify(badExtImport.body)}`,
  )
  const delReferencedDoc = await api(`/tp/api/docs/${doc.body.item.id}`, { method: 'DELETE' })
  expect(
    delReferencedDoc.status === 409 && String(delReferencedDoc.body.error ?? '').includes('测试点引用'),
    `被测试点引用的文档删除应 409：${JSON.stringify(delReferencedDoc.body)}`,
  )
  const delDocx = await api(`/tp/api/docs/${docxImport.body.item.id}`, { method: 'DELETE' })
  expect(delDocx.status === 200, `未被引用的文档应可删除：${JSON.stringify(delDocx.body)}`)
  const delDocxAgain = await api(`/tp/api/docs/${docxImport.body.item.id}`, { method: 'DELETE' })
  expect(delDocxAgain.status === 404, `重复删除文档应 404：${JSON.stringify(delDocxAgain.body)}`)
  console.log(
    `- v1.3: 文档导入 txt=${txtImport.body.item.id} docx=${docxImport.body.item.id} 重复导入/非法格式/引用拦截/删除=ok`,
  )

  // v1.3 & #155：数据驱动异步执行（202 + 逐行进度 + 轮询终态）
  const dataDriven = await api('/tp/api/execute/data-driven', {
    method: 'POST',
    body: JSON.stringify({
      interfaceId: 'API-001',
      environmentId: 'ENV-001',
      dataRows: [
        { name: '健康检查第一行', variables: {} },
        { name: '健康检查第二行', variables: {} },
      ],
    }),
  })
  expect(
    dataDriven.status === 202 && typeof dataDriven.body.runId === 'string' && dataDriven.body.totalRows === 2,
    `数据驱动异步启动失败：${JSON.stringify(dataDriven.body).slice(0, 300)}`,
  )
  let dataDrivenRun
  for (let i = 0; i < 30; i++) {
    const polled = await api(`/tp/api/runs/${dataDriven.body.runId}`)
    dataDrivenRun = polled.body.item
    if (dataDrivenRun && dataDrivenRun.status !== 'queued' && dataDrivenRun.status !== 'running') break
    await new Promise((r) => setTimeout(r, 50))
  }
  expect(
    dataDrivenRun?.status === 'passed' &&
      Array.isArray(dataDrivenRun.steps) &&
      dataDrivenRun.steps.length === 2 &&
      dataDrivenRun.steps[0].name === '健康检查第一行' &&
      dataDrivenRun.steps[1].index === 1,
    `数据驱动异步结果异常：${JSON.stringify(dataDrivenRun)}`,
  )
  const dataDrivenEmpty = await api('/tp/api/execute/data-driven', {
    method: 'POST',
    body: JSON.stringify({ interfaceId: 'API-001', environmentId: 'ENV-001', dataRows: [] }),
  })
  expect(dataDrivenEmpty.status === 422, `空数据行应 422，实际 ${dataDrivenEmpty.status}`)
  console.log(
    `- v1.3 & #155: 数据驱动异步=${dataDrivenRun.steps.length}/${dataDriven.body.totalRows} 运行=${dataDriven.body.runId}`,
  )

  // v1.4：数据库测试（本机 SQLite 只读）
  const sqliteFile = join(tmpdir(), `testpilot-smoke-${Date.now()}.db`)
  execFileSync('sqlite3', [
    sqliteFile,
    "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, role TEXT); INSERT INTO users (name, role) VALUES ('alice','admin'),('bob','member'); CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER, total REAL); INSERT INTO orders (user_id, total) VALUES (1, 9.9);",
  ])
  const notSqliteFile = join(tmpdir(), `testpilot-smoke-not-sqlite-${Date.now()}.bin`)
  writeFileSync(notSqliteFile, 'this is not a sqlite database file, just some text content for the smoke test.')

  const dbCreated = await api('/tp/api/db/connections', {
    method: 'POST',
    body: JSON.stringify({ name: '冒烟数据库', path: sqliteFile, note: 'smoke' }),
  })
  expect(
    dbCreated.status === 201 && dbCreated.body.item.id === 'DB-001',
    `数据库连接创建失败：${JSON.stringify(dbCreated.body).slice(0, 200)}`,
  )
  const dbList = await api('/tp/api/db/connections')
  expect(dbList.body.items.length === 1 && dbList.body.items[0].path === sqliteFile, '数据库连接列表异常')
  const dbRenamed = await api('/tp/api/db/connections/DB-001', {
    method: 'PATCH',
    body: JSON.stringify({ name: '冒烟数据库（改名）' }),
  })
  expect(
    dbRenamed.status === 200 && dbRenamed.body.item.name === '冒烟数据库（改名）',
    `数据库连接改名未生效：${JSON.stringify(dbRenamed.body).slice(0, 200)}`,
  )
  const dbRenameEmpty = await api('/tp/api/db/connections/DB-001', {
    method: 'PATCH',
    body: JSON.stringify({ name: '' }),
  })
  expect(dbRenameEmpty.status === 422, `数据库连接空别名应 422，实际 ${dbRenameEmpty.status}`)
  const dbListRenamed = await api('/tp/api/db/connections')
  expect(dbListRenamed.body.items[0].name === '冒烟数据库（改名）', '数据库连接改名后列表未更新')
  const dbMapped = await api('/tp/api/db/connections/DB-001', {
    method: 'PATCH',
    body: JSON.stringify({
      fieldMappings: [
        {
          table: 'users',
          column: 'name',
          businessName: '用户名',
          description: '冒烟字段映射',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
  })
  expect(
    dbMapped.status === 200 &&
      dbMapped.body.item.fieldMappings?.length === 1 &&
      dbMapped.body.item.fieldMappings[0].businessName === '用户名',
    `数据库字段映射保存失败：${JSON.stringify(dbMapped.body).slice(0, 200)}`,
  )
  const dbMappingEmpty = await api('/tp/api/db/connections/DB-001', {
    method: 'PATCH',
    body: JSON.stringify({ fieldMappings: [{ table: 'users', column: 'name', businessName: '' }] }),
  })
  expect(dbMappingEmpty.status === 422, `空业务字段名应 422，实际 ${dbMappingEmpty.status}`)
  const dbListMapped = await api('/tp/api/db/connections')
  expect(dbListMapped.body.items[0].fieldMappings?.length === 1, '数据库字段映射未随连接列表返回')
  const dbTables = await api('/tp/api/db/connections/DB-001/tables')
  expect(
    dbTables.status === 200 &&
      dbTables.body.tables.some((t) => t.name === 'users') &&
      dbTables.body.tables.some((t) => t.name === 'orders'),
    `表清单异常：${JSON.stringify(dbTables.body).slice(0, 200)}`,
  )
  const dbTable = await api('/tp/api/db/connections/DB-001/tables/users')
  expect(
    dbTable.status === 200 &&
      dbTable.body.columns.length === 3 &&
      dbTable.body.rows.length === 2 &&
      dbTable.body.rowCount === 2,
    '表结构/示例数据异常',
  )
  const dbQuery = await api('/tp/api/db/query', {
    method: 'POST',
    body: JSON.stringify({ connectionId: 'DB-001', sql: 'SELECT name, role FROM users ORDER BY id', limit: 10 }),
  })
  expect(
    dbQuery.status === 200 && dbQuery.body.rows.length === 2 && dbQuery.body.rows[0].name === 'alice',
    `SQL 查询异常：${JSON.stringify(dbQuery.body).slice(0, 200)}`,
  )
  const dbWrite = await api('/tp/api/db/query', {
    method: 'POST',
    body: JSON.stringify({ connectionId: 'DB-001', sql: 'DELETE FROM users' }),
  })
  expect(dbWrite.status === 422, `写操作应被拒绝，实际 ${dbWrite.status}`)
  const dbMulti = await api('/tp/api/db/query', {
    method: 'POST',
    body: JSON.stringify({ connectionId: 'DB-001', sql: 'SELECT 1; SELECT 2' }),
  })
  expect(dbMulti.status === 422, `多语句应被拒绝，实际 ${dbMulti.status}`)
  const dbNotSqlite = await api('/tp/api/db/connections', {
    method: 'POST',
    body: JSON.stringify({ name: '坏文件', path: notSqliteFile }),
  })
  expect(dbNotSqlite.status === 422, `非 SQLite 文件应 422，实际 ${dbNotSqlite.status}`)
  const dbMissing = await api('/tp/api/db/connections', {
    method: 'POST',
    body: JSON.stringify({ name: '不存在', path: '/tmp/testpilot-missing-db.sqlite' }),
  })
  expect(dbMissing.status === 422, `不存在的文件应 422，实际 ${dbMissing.status}`)
  console.log(`- v1.4: 数据库表=${dbTables.body.tables.length} 查询行=${dbQuery.body.rows.length} 写操作拒绝=yes`)

  // #284：db-sql-assistant 字段业务含义映射 AI 草稿（L1 写入，不覆盖人工确认映射）
  const humanMapPatch = await api('/tp/api/db/connections/DB-001', {
    method: 'PATCH',
    body: JSON.stringify({
      fieldMappings: [
        {
          table: 'users',
          column: 'id',
          businessName: '人工确认主键',
          description: '人工维护',
          status: 'confirmed',
          createdBy: 'human',
        },
      ],
    }),
  })
  expect(humanMapPatch.status === 200, `#284 人工字段映射写入失败：${humanMapPatch.status}`)
  const aiMapDraft = await api('/tp/api/db/connections/DB-001/field-mappings/draft', {
    method: 'POST',
    body: JSON.stringify({
      mappings: [
        { table: 'users', column: 'id', businessName: 'AI 尝试覆盖主键', description: '应被跳过' },
        {
          table: 'users',
          column: 'role',
          businessName: '用户角色',
          description: '区分管理员与普通成员',
          sensitive: false,
        },
      ],
    }),
  })
  expect(
    aiMapDraft.status === 200 &&
      aiMapDraft.body.added === 1 &&
      aiMapDraft.body.skippedConfirmed === 1 &&
      aiMapDraft.body.item.fieldMappings.some((m) => m.column === 'id' && m.businessName === '人工确认主键') &&
      aiMapDraft.body.item.fieldMappings.some(
        (m) => m.column === 'role' && m.status === 'draft' && m.createdBy === 'ai',
      ),
    `#284 L1 字段映射草稿写入异常：${aiMapDraft.status} ${JSON.stringify(aiMapDraft.body)}`,
  )
  console.log('- #284: 字段映射 L1 AI 草稿写入=ok 人工确认保护=ok')

  // v1.12：公共 SQL 模板（只读查询复用 + 参数占位）
  const snippetCreated = await api('/tp/api/sqlsnippets', {
    method: 'POST',
    body: JSON.stringify({
      name: '用户角色分布',
      description: 'smoke',
      connectionId: 'DB-001',
      sql: "SELECT role, COUNT(*) AS total FROM users WHERE role = '{{role}}' GROUP BY role",
    }),
  })
  expect(
    snippetCreated.status === 201 && snippetCreated.body.item.id === 'SQL-001',
    `公共 SQL 创建失败：${JSON.stringify(snippetCreated.body).slice(0, 200)}`,
  )
  expect(
    snippetCreated.body.item.connectionId === 'DB-001' && snippetCreated.body.item.meta.createdBy === 'human',
    '公共 SQL 初始字段异常',
  )
  const snippetList = await api('/tp/api/sqlsnippets')
  expect(
    snippetList.status === 200 && snippetList.body.items.length === 1 && snippetList.body.counts.total === 1,
    '公共 SQL 列表异常',
  )
  expect(
    snippetList.body.counts.withConnection === 1 && snippetList.body.counts.withParams === 1,
    `公共 SQL 统计异常：${JSON.stringify(snippetList.body.counts)}`,
  )
  const snippetSearch = await api('/tp/api/sqlsnippets?q=' + encodeURIComponent('角色'))
  expect(snippetSearch.body.items.length === 1, '公共 SQL 关键词过滤失败')
  const snippetMiss = await api('/tp/api/sqlsnippets?connectionId=DB-999')
  expect(snippetMiss.body.items.length === 0, '公共 SQL 连接过滤失败')
  const snippetBadDb = await api('/tp/api/sqlsnippets', {
    method: 'POST',
    body: JSON.stringify({ name: '坏连接', connectionId: 'DB-999', sql: 'SELECT 1' }),
  })
  expect(snippetBadDb.status === 404, `公共 SQL 绑定不存在连接应 404，实际 ${snippetBadDb.status}`)
  const snippetPatched = await api('/tp/api/sqlsnippets/SQL-001', {
    method: 'PATCH',
    body: JSON.stringify({
      name: '用户角色分布（改）',
      sql: 'SELECT role, COUNT(*) AS total FROM users GROUP BY role',
    }),
  })
  expect(snippetPatched.status === 200 && snippetPatched.body.item.name === '用户角色分布（改）', '公共 SQL 更新失败')
  const snippetGet = await api('/tp/api/sqlsnippets/SQL-001')
  expect(snippetGet.body.item.sql.includes('GROUP BY role') && snippetGet.body.item.meta.createdAt, '公共 SQL 详情异常')
  const snippetAfterPatch = await api('/tp/api/sqlsnippets')
  expect(snippetAfterPatch.body.counts.withParams === 0, '公共 SQL 参数统计未随更新变化')
  const snippetMissing = await api('/tp/api/sqlsnippets/SQL-001', {
    method: 'PATCH',
    body: JSON.stringify({ name: '' }),
  })
  expect(snippetMissing.status === 422, `空名称应 422，实际 ${snippetMissing.status}`)
  const snippetDeleted = await api('/tp/api/sqlsnippets/SQL-001', { method: 'DELETE' })
  expect(snippetDeleted.status === 200, '公共 SQL 删除失败')
  const snippetAfter = await api('/tp/api/sqlsnippets')
  expect(snippetAfter.body.items.length === 0, '公共 SQL 删除后仍存在')
  console.log('- v1.12: 公共 SQL=SQL-001 参数统计/过滤/更新/删除=ok')

  // 最近更新的连接优先：列表排序与全站一致，SQL 工作台默认选中最近使用的连接。
  const orderSqliteFile = join(tmpdir(), `testpilot-smoke-order-a-${Date.now()}.db`)
  const orderSqliteFileB = join(tmpdir(), `testpilot-smoke-order-b-${Date.now()}.db`)
  execFileSync('sqlite3', [orderSqliteFile, 'CREATE TABLE t (id INTEGER PRIMARY KEY);'])
  execFileSync('sqlite3', [orderSqliteFileB, 'CREATE TABLE t (id INTEGER PRIMARY KEY);'])
  const orderDbA = await api('/tp/api/db/connections', {
    method: 'POST',
    body: JSON.stringify({ name: '排序A', path: orderSqliteFile }),
  })
  const orderDbB = await api('/tp/api/db/connections', {
    method: 'POST',
    body: JSON.stringify({ name: '排序B', path: orderSqliteFileB }),
  })
  expect(
    orderDbA.status === 201 && orderDbB.status === 201,
    `排序回归连接创建失败：${orderDbA.status}/${orderDbB.status}`,
  )
  const dbOrderNewest = await api('/tp/api/db/connections')
  expect(
    dbOrderNewest.body.items[0]?.id === orderDbB.body.item.id &&
      dbOrderNewest.body.items[1]?.id === orderDbA.body.item.id &&
      dbOrderNewest.body.items[2]?.id === 'DB-001',
    `数据库连接应按最近创建优先：${JSON.stringify(dbOrderNewest.body.items.map((i) => i.id))}`,
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  await api('/tp/api/db/connections/DB-001', { method: 'PATCH', body: JSON.stringify({ note: 'order-bump' }) })
  const dbOrderUpdated = await api('/tp/api/db/connections')
  expect(
    dbOrderUpdated.body.items[0]?.id === 'DB-001' && dbOrderUpdated.body.items[1]?.id === orderDbB.body.item.id,
    `修改后的数据库连接应置顶：${JSON.stringify(dbOrderUpdated.body.items.map((i) => i.id))}`,
  )
  for (const id of [orderDbA.body.item.id, orderDbB.body.item.id]) {
    await api(`/tp/api/db/connections/${id}`, { method: 'DELETE' })
  }
  rmSync(orderSqliteFile, { force: true })
  rmSync(orderSqliteFileB, { force: true })

  await api('/tp/api/db/connections/DB-001', { method: 'DELETE' })
  const dbListAfter = await api('/tp/api/db/connections')
  expect(dbListAfter.body.items.length === 0, '数据库连接删除失败')
  rmSync(sqliteFile, { force: true })
  rmSync(notSqliteFile, { force: true })

  // v1.5：Web 公共流程（可复用步骤片段）
  const flowCreated = await api('/tp/api/weflows', {
    method: 'POST',
    body: JSON.stringify({
      name: '登录准备数据',
      description: 'smoke',
      content: '1. 打开 /login\n2. 输入 demo / demo123\n3. 等待跳转',
    }),
  })
  expect(
    flowCreated.status === 201 && flowCreated.body.item.id === 'FLOW-001',
    `公共流程创建失败：${JSON.stringify(flowCreated.body).slice(0, 200)}`,
  )
  const flowList = await api('/tp/api/weflows')
  expect(flowList.body.items.length === 1 && flowList.body.items[0].name === '登录准备数据', '公共流程列表异常')
  const flowPatched = await api('/tp/api/weflows/FLOW-001', {
    method: 'PATCH',
    body: JSON.stringify({ name: '登录准备数据（改）' }),
  })
  expect(flowPatched.status === 200 && flowPatched.body.item.name === '登录准备数据（改）', '公共流程更新失败')
  const flowGet = await api('/tp/api/weflows/FLOW-001')
  expect(flowGet.body.item.content.includes('demo'), '公共流程详情内容丢失')
  await api('/tp/api/weflows/FLOW-001', { method: 'DELETE' })
  const flowAfter = await api('/tp/api/weflows')
  expect(flowAfter.body.items.length === 0, '公共流程删除失败')
  console.log(`- v1.5: 公共流程=FLOW-001 更新/删除=ok`)

  // v1.6：性能测试场景（本机 HTTP 压测）
  const perfCreated = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '健康检查基线',
      url: 'http://127.0.0.1:4173/health',
      vus: 2,
      durationSec: 1,
      description: 'smoke',
    }),
  })
  expect(
    perfCreated.status === 201 && perfCreated.body.item.id === 'PERF-001',
    `压测场景创建失败：${JSON.stringify(perfCreated.body).slice(0, 200)}`,
  )
  const perfList = await api('/tp/api/perf/scenarios')
  expect(perfList.body.items.length === 1 && perfList.body.items[0].name === '健康检查基线', '压测场景列表异常')
  const perfRun = await api('/tp/api/perf/scenarios/PERF-001/run', { method: 'POST', body: JSON.stringify({}) })
  expect(perfRun.status === 200, `压测执行失败：${JSON.stringify(perfRun.body).slice(0, 300)}`)
  expect(perfRun.body.run.kind === 'perf' && perfRun.body.run.perf.total > 0, '压测结果缺少统计')
  expect(
    perfRun.body.result.rps > 0 && perfRun.body.run.status === 'passed',
    `压测统计异常：${JSON.stringify(perfRun.body.result)}`,
  )
  const perfBad = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({ name: '非回环', url: 'https://example.com', vus: 1, durationSec: 1 }),
  })
  expect(perfBad.status === 422, `非回环压测地址应被拒绝，实际 ${perfBad.status}`)
  const perfPatched = await api('/tp/api/perf/scenarios/PERF-001', {
    method: 'PATCH',
    body: JSON.stringify({ vus: 3 }),
  })
  expect(perfPatched.status === 200 && perfPatched.body.item.vus === 3, '压测场景更新失败')
  await api('/tp/api/perf/scenarios/PERF-001', { method: 'DELETE' })
  expect((await api('/tp/api/perf/scenarios')).body.items.length === 0, '压测场景删除失败')
  console.log(
    `- v1.6: 压测场景=PERF-001 执行=${perfRun.body.run.id} 总请求=${perfRun.body.result.total} RPS=${perfRun.body.result.rps} 非回环拒绝=yes`,
  )

  // v1.13：压测数据集 + 数据驱动压测 + 压测计划
  const pdataCreated = await api('/tp/api/perf/datasets', {
    method: 'POST',
    body: JSON.stringify({ name: '搜索关键词', description: 'smoke', rows: [{ q: 'demo' }, { q: 'bad' }] }),
  })
  expect(
    pdataCreated.status === 201 && pdataCreated.body.item.id === 'PDATA-001',
    `压测数据集创建失败：${JSON.stringify(pdataCreated.body).slice(0, 200)}`,
  )
  const pdataList = await api('/tp/api/perf/datasets')
  expect(pdataList.body.items.length === 1 && pdataList.body.items[0].rows.length === 2, '压测数据集列表/行数异常')
  const pdataPatched = await api('/tp/api/perf/datasets/PDATA-001', {
    method: 'PATCH',
    body: JSON.stringify({ description: 'smoke2' }),
  })
  expect(pdataPatched.status === 200 && pdataPatched.body.item.description === 'smoke2', '压测数据集更新失败')
  const p13DataScenario = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '数据驱动搜索',
      url: 'http://127.0.0.1:4173/api/search?q={{q}}',
      vus: 1,
      durationSec: 1,
      datasetId: 'PDATA-001',
    }),
  })
  expect(
    p13DataScenario.status === 201 && p13DataScenario.body.item.datasetId === 'PDATA-001',
    `数据驱动场景创建失败：${JSON.stringify(p13DataScenario.body).slice(0, 200)}`,
  )
  const p13DataRun = await api('/tp/api/perf/scenarios/PERF-002/run', { method: 'POST', body: JSON.stringify({}) })
  expect(
    p13DataRun.status === 200 && p13DataRun.body.result.datasetRows === 2 && p13DataRun.body.run.perf.datasetRows === 2,
    `数据驱动压测未按行轮换：${JSON.stringify(p13DataRun.body).slice(0, 300)}`,
  )
  const p13PlanNoCred = await api('/tp/api/perf/plans', {
    method: 'POST',
    body: JSON.stringify({ name: '无凭证禁启用', scenarioId: 'PERF-002', cron: '0 3 * * *', enabled: true }),
  })
  expect(
    p13PlanNoCred.status === 403 && p13PlanNoCred.body.code === 'L2_CREDENTIAL_REQUIRED',
    `perfplan 无凭证禁启用应 403：${JSON.stringify(p13PlanNoCred.body)}`,
  )

  const p13PlanCreated = await api('/tp/api/perf/plans', {
    method: 'POST',
    body: JSON.stringify({ name: '夜间基线', scenarioId: 'PERF-002', cron: '0 3 * * *', enabled: false }),
  })
  expect(
    p13PlanCreated.status === 201 && p13PlanCreated.body.item.id === 'PPLAN-001',
    `压测计划创建失败：${JSON.stringify(p13PlanCreated.body).slice(0, 200)}`,
  )
  const p13PlanAuth = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_plan_auth', action: 'perf_plan_enable', targetId: 'PPLAN-001' }),
  })
  expect(p13PlanAuth.status === 201, `签发压测计划凭证失败：${JSON.stringify(p13PlanAuth.body)}`)
  const p13PlanEnabled = await api('/tp/api/perf/plans/PPLAN-001', {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true, authCredentialId: p13PlanAuth.body.credential.id }),
  })
  expect(
    p13PlanEnabled.status === 200 && p13PlanEnabled.body.item.enabled === true,
    `启用压测计划失败：${JSON.stringify(p13PlanEnabled.body)}`,
  )
  const p13PlanList = await api('/tp/api/perf/plans')
  expect(
    p13PlanList.body.items.length === 1 && typeof p13PlanList.body.items[0].nextRunAt === 'string',
    '压测计划列表/下次执行时间异常',
  )
  const p13PlanBadCron = await api('/tp/api/perf/plans', {
    method: 'POST',
    body: JSON.stringify({ name: '坏 cron', scenarioId: 'PERF-002', cron: 'bad' }),
  })
  expect(p13PlanBadCron.status === 422, `非法 cron 应 422，实际 ${p13PlanBadCron.status}`)
  const p13PlanRun = await api('/tp/api/perf/plans/PPLAN-001/run', { method: 'POST', body: JSON.stringify({}) })
  expect(
    p13PlanRun.status === 200 &&
      p13PlanRun.body.item.lastRunId === p13PlanRun.body.run.id &&
      p13PlanRun.body.result.datasetRows === 2,
    `压测计划立即执行失败：${JSON.stringify(p13PlanRun.body).slice(0, 300)}`,
  )
  const p13PlanAuth2 = await api('/tp/api/credentials/issue', {
    method: 'POST',
    body: JSON.stringify({ kind: 'l2_plan_auth', action: 'perf_plan_enable', targetId: 'PPLAN-001' }),
  })
  const p13PlanPatched = await api('/tp/api/perf/plans/PPLAN-001', {
    method: 'PATCH',
    body: JSON.stringify({ enabled: true, cron: '0 4 * * *', authCredentialId: p13PlanAuth2.body.credential.id }),
  })
  expect(p13PlanPatched.status === 200 && p13PlanPatched.body.item.enabled === true, '压测计划更新失败')
  const pdataBusy = await api('/tp/api/perf/datasets/PDATA-001', { method: 'DELETE' })
  expect(pdataBusy.status === 409, `被引用数据集删除应 409，实际 ${pdataBusy.status}`)
  const scenarioUnbind = await api('/tp/api/perf/scenarios/PERF-002', {
    method: 'PATCH',
    body: JSON.stringify({ datasetId: null }),
  })
  expect(scenarioUnbind.status === 200 && scenarioUnbind.body.item.datasetId === null, '场景解绑数据集失败')
  const pdataDeleted = await api('/tp/api/perf/datasets/PDATA-001', { method: 'DELETE' })
  expect(pdataDeleted.status === 200, '压测数据集删除失败')
  const p13PlanDeleted = await api('/tp/api/perf/plans/PPLAN-001', { method: 'DELETE' })
  expect(p13PlanDeleted.status === 200, '压测计划删除失败')
  await api('/tp/api/perf/scenarios/PERF-002', { method: 'DELETE' })
  expect((await api('/tp/api/perf/scenarios')).body.items.length === 0, '压测场景清理失败')
  console.log(
    `- v1.13: 数据集=PDATA-001 行=2 数据驱动行数=${p13DataRun.body.result.datasetRows} 计划=PPLAN-001 立即执行=${p13PlanRun.body.run.id} 引用保护=409`,
  )

  // #113：压测场景自定义请求头、请求体与环境变量注入
  const p113Env = await api('/tp/api/environments', {
    method: 'POST',
    body: JSON.stringify({
      name: '压测鉴权环境',
      baseUrl: authBase,
      variables: [
        { key: 'token', value: 'smoke-token-113', secret: true },
        { key: 'productId', value: 'P-1', secret: false },
      ],
    }),
  })
  expect(
    p113Env.status === 201 && /^ENV-\d{3,}$/.test(p113Env.body.item.id),
    '#113 环境创建失败：' + JSON.stringify(p113Env.body).slice(0, 200),
  )
  const p113EnvId = p113Env.body.item.id
  expect(p113Env.body.item.variables.find((item) => item.key === 'token').value === '', '#113 密钥变量不应明文返回')
  const p113Created = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '鉴权下单压测',
      method: 'POST',
      url: authBase + '/api/cart/items',
      headers: { Authorization: 'Bearer {{token}}', 'Content-Type': 'application/json' },
      body: '{"product_id": "{{productId}}"}',
      environmentId: p113EnvId,
      vus: 2,
      durationSec: 1,
    }),
  })
  expect(p113Created.status === 201, '#113 场景创建失败：' + JSON.stringify(p113Created.body).slice(0, 300))
  const p113ScenarioId = p113Created.body.item.id
  expect(
    p113Created.body.item.headers.Authorization === 'Bearer {{token}}' &&
      p113Created.body.item.environmentId === p113EnvId,
    '#113 场景未保存请求头/变量环境',
  )
  const p113Run = await api('/tp/api/perf/scenarios/' + p113ScenarioId + '/run', {
    method: 'POST',
    body: JSON.stringify({}),
  })
  expect(p113Run.status === 200, '#113 鉴权压测执行失败：' + JSON.stringify(p113Run.body).slice(0, 400))
  expect(
    p113Run.body.run.status === 'passed' && p113Run.body.result.success > 0,
    '#113 鉴权压测应通过：' + JSON.stringify(p113Run.body.result).slice(0, 300),
  )
  expect((p113Run.body.result.injectedHeaders ?? []).includes('Authorization'), '#113 报告应记录注入的请求头名称')
  expect(p113Run.body.run.environmentId === p113EnvId, '#113 运行记录应关联变量环境')
  expect(
    p113Run.body.run.request.headers.Authorization === '***',
    '#113 运行记录请求头应脱敏：' + JSON.stringify(p113Run.body.run.request.headers),
  )
  expect(ctx.authHits > 0 && ctx.authLastBody.includes('P-1'), '#113 目标服务未收到解析后的请求体')
  const p113RunDetail = await api('/tp/api/runs/' + p113Run.body.run.id)
  expect(JSON.stringify(p113RunDetail.body).includes('smoke-token-113') === false, '#113 运行详情不应出现明文密钥')
  const p113ScenarioDetail = await api('/tp/api/perf/scenarios/' + p113ScenarioId)
  expect(p113ScenarioDetail.body.item.headers.Authorization === 'Bearer {{token}}', '#113 场景读取应保留变量占位符')
  const p113BadCases = [
    { label: 'GET 带请求体', payload: { method: 'GET', url: authBase + '/health', body: '{"a":1}' } },
    {
      label: '非法 JSON 请求体',
      payload: {
        method: 'POST',
        url: authBase + '/api/cart/items',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json',
      },
    },
    {
      label: '明文鉴权头',
      payload: { method: 'GET', url: authBase + '/health', headers: { Authorization: 'Bearer literal' } },
    },
    { label: '非法请求头名', payload: { method: 'GET', url: authBase + '/health', headers: { 'Bad Header': 'x' } } },
    { label: '环境不存在', payload: { method: 'GET', url: authBase + '/health', environmentId: 'ENV-999' } },
  ]
  for (const p113Bad of p113BadCases) {
    const p113Rejected = await api('/tp/api/perf/scenarios', {
      method: 'POST',
      body: JSON.stringify({ name: '非法场景', vus: 1, durationSec: 1, ...p113Bad.payload }),
    })
    expect(
      p113Rejected.status === 422,
      '#113 非法场景（' +
        p113Bad.label +
        '）应 422，实际 ' +
        p113Rejected.status +
        '：' +
        JSON.stringify(p113Rejected.body).slice(0, 200),
    )
  }
  const p113Unbound = await api('/tp/api/perf/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      name: '未绑定变量环境',
      method: 'GET',
      url: authBase + '/api/cart/{{token}}',
      vus: 1,
      durationSec: 1,
    }),
  })
  expect(
    p113Unbound.status === 201,
    '#113 未绑定变量环境场景应可创建：' + JSON.stringify(p113Unbound.body).slice(0, 200),
  )
  const p113UnboundRun = await api('/tp/api/perf/scenarios/' + p113Unbound.body.item.id + '/run', {
    method: 'POST',
    body: JSON.stringify({}),
  })
  expect(
    p113UnboundRun.status === 422 && JSON.stringify(p113UnboundRun.body).includes('变量未解析'),
    '#113 未解析占位符应 422：' + JSON.stringify(p113UnboundRun.body).slice(0, 200),
  )
  await api('/tp/api/perf/scenarios/' + p113Unbound.body.item.id, { method: 'DELETE' })
  await api('/tp/api/perf/scenarios/' + p113ScenarioId, { method: 'DELETE' })
  await api('/tp/api/environments/' + p113EnvId, { method: 'DELETE' })
  expect((await api('/tp/api/perf/scenarios')).body.items.length === 0, '#113 压测场景清理失败')
  console.log(
    '- #113: 变量环境=' +
      p113EnvId +
      ' 鉴权压测=' +
      p113Run.body.run.status +
      ' 请求头=' +
      (p113Run.body.result.injectedHeaders || []).join('、') +
      ' 脱敏=ok 非法输入=422',
  )

  const ledger = await api('/tp/api/defects/export')
  expect(ledger.status === 200 && ledger.body.count >= 1, '缺陷台账导出失败')
  expect(ledger.body.content.includes('| BUG-001 |'), '缺陷台账缺少 BUG-001 行')
  expect(ledger.body.content.includes('## 明细'), '缺陷台账缺少明细段')
  const legacyNumberedDefect = await api('/tp/api/defects', {
    method: 'POST',
    body: JSON.stringify({ title: '台账步骤编号冒烟', severity: 'minor', steps: ['1. 打开接口详情', '2. 点击执行'] }),
  })
  expect(legacyNumberedDefect.status === 201, `带编号步骤缺陷创建失败：${JSON.stringify(legacyNumberedDefect.body)}`)
  const ledgerRenumbered = await api('/tp/api/defects/export')
  expect(
    ledgerRenumbered.body.content.includes('1. 打开接口详情') &&
      !ledgerRenumbered.body.content.includes('1. 1. 打开接口详情'),
    `缺陷台账步骤编号重复：${ledgerRenumbered.body.content.slice(0, 400)}`,
  )
  console.log(`- v1.6: 缺陷台账导出=${ledger.body.count} 条`)

  Object.assign(ctx, { importedDocs, importedHeaders, importedRegistry, importedWorkspace, perfList, restored })
}

/**
 * testpilot 存储域定义（由 core/entity-registry.ts 派生）。
 *
 * 表清单与 docs/architecture/data-model.md §3 一一对应（共 54 张表）；
 * smoke 表保留用于安装与存储域自检。当前域版本 30，兼容读取 v1–v29 数据。
 */

import { DOMAIN_TABLE_SPECS, settingSchema, smokeSchema } from './core/entity-registry.js'

export { settingSchema, smokeSchema }

export const domainSpec = {
  name: 'testpilot',
  version: 30,
  compatibleVersions: [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
  ],
  layout: 'per-record' as const,
  tables: DOMAIN_TABLE_SPECS,
}

// 存储域表名受宿主校验（DSH UNIT_NAME_RE：小写字母开头，后接小写字母/数字/下划线）；
// 启动即校验，避免运行时才暴露。
const TABLE_NAME_RE = /^[a-z][a-z0-9_]*$/
for (const tableName of Object.keys(domainSpec.tables)) {
  if (!TABLE_NAME_RE.test(tableName)) {
    throw new Error(`存储表名不合法（需小写字母开头、只含小写字母与数字）：${tableName}`)
  }
}

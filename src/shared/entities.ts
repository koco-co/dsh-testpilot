/**
 * TestPilot 跨端核心实体与校验契约（Host 存盘校验 / Web Client 复用）。
 * 已按业务域拆分至 ./entities/* 子模块，本文件保持统一导出入口以维持 100% 向后兼容。
 */

export * from './entities/base.js'
export * from './entities/api.js'
export * from './entities/domains.js'
export * from './entities/self-heal.js'
export * from './entities/contracts.js'
export * from './entities/platform.js'

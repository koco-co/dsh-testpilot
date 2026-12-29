# TestPilot CLI / CI 集成指南

> 状态：现行参考｜更新日期：2026-12-27｜适用版本：v1.22.0

TestPilot 采用 **CLI-first** 统一通道（全局命令 `tp` / `testpilot`，构建产物 `dist/cli/tp.cjs`），支持在本地终端、AI 测试模式与 CI/CD 流水线中无头执行测试套件、导出 JUnit XML 报告并校验发版质量门禁。

## 1. 连接与鉴权方式

| 场景 | 推荐方式 | 说明 |
|---|---|---|
| **同机 self-hosted runner（已运行 DSH Host）** | 零配置自动发现 | `tp` 自动读取 `~/.cache/dsh-testpilot/runtime.json`（权限 `0600`），并按当前工作目录自动匹配工作区 |
| **指定宿主地址与 Token** | `--base-url <url> --token <token>` | 适用于多端口宿主（如 `dsh qa-audit --port 7801`）或显式指定凭据的 CI 任务 |
| **直接调用构建产物** | `node dist/cli/tp.cjs ...` | 无需全局软链即可在任意 Node ≥ 22 环境运行 |

建议先执行健康检查确认连通性与工作区映射（CLI 原生读取 `TP_BASE_URL` / `TP_TOKEN`，下方示例中的 `TESTPILOT_*` 对应 GitHub Actions 变量名）：

```bash
tp doctor --base-url "$TESTPILOT_BASE_URL" --token "$TESTPILOT_TOKEN"
```

## 2. 常用 CI 质量门禁命令

### 2.1 无头执行套件并生成 JUnit XML

```bash
tp run suite SUITE-001 \
  --env ENV-001 \
  --browsers chromium,firefox \
  --fail-on-error \
  --junit artifacts/junit.xml
```

- `--fail-on-error`：任一用例/步骤失败或异常时返回退出码 `2`，直接阻断 CI 流水线。
- `--junit <path>`：输出标准 JUnit XML，可对接 GitHub Actions、GitLab CI、Jenkins 的测试报告展示插件。
- `--browsers <list>`：对 Web 套件按多浏览器矩阵（`chromium` / `firefox` / `webkit`）执行。

### 2.2 发版质量门禁评估

```bash
tp milestone status v1.22 \
  --markdown artifacts/release-readiness.md \
  --html artifacts/release-readiness.html \
  --fail-on-blocked
```

- 返回结构化 JSON 结论（`READY` / `CONDITIONAL` / `BLOCKED`），并可将 Markdown 报告直接追加至 `$GITHUB_STEP_SUMMARY`。
- 传入 `--fail-on-blocked`（或 `--fail-on-error`）且结论为 `BLOCKED` 时，返回退出码 `2`。

### 2.3 开放缺陷快照查询

```bash
tp defect list --open --severity critical --milestone v1.22
```

## 3. 退出码约定

| 退出码 | 含义 | 典型场景 |
|---:|---|---|
| `0` | 执行成功且通过门禁 | 套件全部通过、发版评估为 `READY` / `CONDITIONAL` |
| `1` | 命令参数错误、鉴权失败或网络/运行时错误 | 缺少必填 ID、JSON 格式非法、宿主未启动 |
| `2` | 业务门禁阻断 | `--fail-on-error` 下运行失败，或 `--fail-on-blocked` 下发版评估为 `BLOCKED` |

## 4. 可复用 GitHub Actions 示例

仓库已提供开箱即用的流水线模板：[examples/ci/testpilot-ci.yml](../../examples/ci/testpilot-ci.yml)。复制到目标仓库 `.github/workflows/` 并配置对应 Variables / Secrets 即可启用。

## 5. 本地验证 CLI 门禁

```bash
pnpm build && pnpm test:cli
```

`scripts/smoke-cli.mjs` 内置轻量模拟服务，会在无真实宿主环境下端到端验证 `dist/cli/tp.cjs` 的参数校验、退出码 `0 / 2`、JUnit XML 输出、`--browsers` 透传、发版门禁与缺陷筛选。

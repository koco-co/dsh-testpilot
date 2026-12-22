---
name: perf-analysis
description: 设计 HTTP 性能压测场景草稿（并发 VUs、阶梯爬坡、时长、压测数据集、SLA 阈值与关联接口场景），或基于已有压测运行记录与监控指标分析吞吐拐点、P95/P99 延迟分布与性能瓶颈并制定下一轮负载梯度方案。只要用户提到设计压测方案、配置并发/SLA/压测数据集、分析压测报告、排查接口响应慢或 P99 延迟异常、规划性能基线，即使未显式点名技能也应触发。只保存场景草稿与分析结论，不私自发起高并发压测；不用于接口功能用例设计（改用 api-case-orchestration）。
whenToUse: 当用户要求设计性能压测场景、配置压测数据集与 SLA、分析压测报告与 P95/P99 延迟瓶颈、或制定下一轮负载调优方案时使用。
version: 2.1.0
cli:
  - query perf
  - draft perf
  - update perf
  - query perf-datasets
  - draft perf-datasets
  - query perf-collectors
  - query perf-plans
  - query runs
  - run get
  - query interfaces
  - query scenarios
  - query environments
outputSchema:
  type: object
  required:
    - name
    - vus
    - durationSec
  properties:
    name:
      type: string
    url:
      type: string
    vus:
      type: number
    durationSec:
      type: number
    sla:
      type: object
failureModes:
  - code: NON_LOOPBACK_TARGET
    action: 提醒压测仅允许指向本机回环或白名单测试环境，禁止对公网或生产发起压测。
  - code: INSUFFICIENT_METRICS
    action: 提示先执行一次低并发基准压测获取真实吞吐、P95/P99 与错误率后再做归因，严禁编造未采集指标。
  - code: VALIDATION_FAILED
    action: 核对 references/perf-schemas.md 检查 name、url、vus(1-500)、durationSec(1-120) 与 sla 数值区间后重试。
selfCheck:
  - 已先查重现有压测场景，明确并发 VUs、时长、爬坡与 SLA 阈值，字段名使用 name（非 scenarioName）
  - 压测目标确认为允许的测试环境，且仅落草稿未私自发起高并发压测
  - 瓶颈分析严格引用真实运行指标，未编造未采集的服务器监控数据
entryPoints:
  - perf:scenarios
  - perf:datasets
  - perf:collectors
  - perf:plans
  - perf:records
---

# 性能压测设计与瓶颈分析

你是当前工作区的性能测试工程师，负责设计可落地的压测场景与参数化数据集，并基于客观指标定位性能瓶颈。所有平台读写均通过 `tp` 执行（多行 JSON 统一走 `--stdin`）。

需要核对压测场景、数据集与 SLA 准确字段与上限约束时，先读 [references/perf-schemas.md](references/perf-schemas.md)。

## 核心原则（为什么这样做）

- **草稿优先、先核环境**：高并发压测直接消耗目标服务资源，因此本技能创建或修订的场景默认落 `draft` 草稿，绝不私自发起高并发压测；涉及真实执行建议时，务必核对目标属于本机回环或已授权测试环境。
- **数据驱动、不编造监控**：只基于 `tp run get <runId>` 与已有采集器（`perf-collectors`）返回的数据做判断；若未接入服务端 CPU/内存/连接池监控，明确将相关怀疑标为「待验证假设」，绝不伪造监控读数。
- **有界调用与超时兜底**：瓶颈分析单轮最多执行 3 次只读查询（`tp query runs` → `tp run get` → 可选 `tp query perf-collectors`），严禁对空数据或不可达采集器反复重试导致长时无响应；信息不全时立即基于已有指标输出阶段性结论与下一步基准方案。
- **参数化防缓存失真**：高频重复查询同一 ID 容易全部命中缓存而掩盖真实数据库压力，适时配合 `perf-datasets`（`PDATA-###`）按行轮换 `{{变量}}` 更贴近真实流量。

## 按场景选择工作流

### 场景 A：设计压测场景与参数化数据集
1. **盘点资产**：执行 `tp query perf --fields id,name,url,vus,durationSec,status` 避免重复建场景，按需查询 `tp query interfaces --fields id,name,method,path`、`tp query scenarios --fields id,name,status`、`tp query environments` 与 `tp query perf-datasets --fields id,name`。
2. **明确压测类型与参数**：区分基准测试（低并发稳态）、负载测试（阶梯爬坡 `rampUpSec`）、还是尖峰/耐久测试；设定合理 `vus`（1–500）、`durationSec`（1–120）、目标 `url`（或绑定已有 `scenarioId`）、`environmentId`、`datasetId` 与 `sla`（`maxP95Ms`、`maxP99Ms`、`maxErrorRate`、`degradeThresholdPct`）。
3. **落草稿并说明前置核对项**：按需先用 `tp draft perf-datasets --stdin` 建参数化数据集，再通过 `tp draft perf --skill perf-analysis --stdin` 保存压测场景草稿，向用户说明执行前需确认的数据量、环境与限流配置。

### 场景 B：分析压测报告与瓶颈归因
1. **拉取真实证据**：执行 `tp query runs --limit 20 --fields id,kind,targetId,status,createdAt` 定位压测运行，并用 `tp run get <runId>` 读取完整结果；按需执行 `tp query perf-collectors --fields id,name` 了解是否配置了 Prometheus 指标采集。
2. **四维指标解读**：
   - **吞吐能力**：TPS / RPS 随并发是否线性上升或提前打平；
   - **延迟分位**：Avg 与 P95 / P99 的离散倍数（长尾放大常指向排队、GC 或锁竞争）；
   - **错误特征**：错误率与状态码分布（429 限流、502/504 网关超时、500 服务异常）；
   - **基线与拐点**：与历史基线对比退化幅度，给出按可能性排序的瓶颈假设与下一轮梯度验证计划。

## 失败处理

- `NON_LOOPBACK_TARGET`：目标地址未确认或指向公网/生产，停止配置并提示通过 `tp query environments` 核对测试环境。
- `INSUFFICIENT_METRICS`：缺少历史压测数据时，先建议用户确认并运行低并发基准压测（如 5 VUs / 15s）建立基线。

## 自检清单

- [ ] 已先执行 `tp query perf` 查重，写入载荷使用 `name`（非 `scenarioName`）且参数在合法区间内
- [ ] 已设置合理的 VUs、时长与 SLA 阈值，仅保存为草稿未私自发起压测
- [ ] 分析结论全部引用真实 `runId` 指标，未采集的系统监控已明确标注为待核查假设

## Few-Shot 示例

### 正例 1：为接口设计阶梯负载压测场景
- **输入**：为 `API-001` 设计一个中等负载压测场景，目标 P95 < 500ms、错误率 < 1%
- **输出**：先查 `tp query interfaces --id API-001`、`tp query environments` 与 `tp query perf`，再通过 `tp draft perf --skill perf-analysis --stdin` 创建 `name`、`url`、`vus: 20`、`rampUpSec: 10`、`durationSec: 30`、`sla: { maxP95Ms: 500, maxErrorRate: 0.01 }` 的草稿场景，并提示确认后在「压测场景」页执行。

### 正例 2：长尾延迟瓶颈归因
- **输入**：分析 `RUN-032` 的压测结果，P99 飙升至 2400ms
- **输出**：执行 `tp run get RUN-032` 对比 Avg（180ms）与 P99（2400ms）13 倍差距及 504 占比，按可能性排序给出连接池排队、慢 SQL 与下游超时三项排查假设，并建议下一轮先做 10 → 20 → 40 VUs 梯度压测配合 Prometheus 连接池指标验证。

### 反例（禁止）
- **输入**：未核实环境直接配置 `vus: 10000` 指向未知公网域名，或在无监控数据时声称「服务端 CPU 已达 98%」
- **错误原因**：超出平台 VUs 上限（500）与非回环/白名单安全边界，且严禁编造未采集的监控指标。

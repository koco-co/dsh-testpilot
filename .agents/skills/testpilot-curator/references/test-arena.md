# 测试靶场切换规范

## 首选公共测试站点（shop.mstest.vip）

验证 **接口自动化、功能测试、Web 自动化、性能测试、缺陷管理** 时，默认优先使用以下公共测试站点；仅当站点不可访问或需隔离造数/破坏性测试时，降级到下方的本地 Docker 靶场。

| 项目 | 值 |
| --- | --- |
| 站点地址 | <https://shop.mstest.vip/> |
| 接口文档 | <https://shop.mstest.vip/docs> |
| 演示账号 | `user01` / `Test@1234` |
| 适用模块 | 接口自动化、功能测试（Web 轨）、Web 自动化、性能测试、缺陷管理 |
| 压测红线 | 允许简单压测：默认并发 ≤ 10、单次时长 ≤ 60 秒；出现大量错误或明显变慢时立即停止。**禁止任何破坏性操作**（批量删库/脏数据轰炸/改公共账号密码等）。 |
| 降级策略 | 执行前先做健康检查：`curl -sS -o /dev/null -w '%{http_code}' --max-time 5 https://shop.mstest.vip/`（期望 `200`）；超时、非 `200` 或网络受限时，降级到下方对应本地 Docker 靶场。 |

> **数据库配置**与 **APP 自动化**无公共直连入口，仍固定使用本地靶场：`db-pagila`（PostgreSQL）与 `func-app-my-demo-app`（Android 模拟器 + APK）。

---

## 本地靶场目录（降级与 DB/APP 专用）

靶场目录在仓库之外。需要启用本地靶场前先确认它存在；不存在就停下来告诉用户，不要临时找替代项目。

**目录**：[核心规则](#核心规则) · [对照表](#模块--靶场对照表) · [两条联动轨道](#两条联动轨道) · [操作流程](#标准操作流程) · [边界](#边界)

本仓库的插件用于测试自身与测试对象，被测系统统称**靶场**。所有靶场放在：

```text
~/Projects/dsh-plugins/testpilot-ws/test-range/
```

同名项目工作区为 `~/Projects/dsh-plugins/testpilot-ws`（插件里登记测试工作区时使用这个路径）。

## 核心规则

1. **首选站点 + 本地降级**：接口、功能测试（Web 轨）、Web、性能、缺陷优先用 `https://shop.mstest.vip/`；无法访问或做 DB/APP 测试时，按模块固定绑定下表中的唯一本地靶场，不得临时改用其他项目。
2. **功能测试两条轨道互斥**：「功能测试 + Web 自动化」首选 `shop.mstest.vip`（降级 Juice Shop），「功能测试 + APP 自动化」用 My Demo App；两条轨道同一时间只能启用一条。
3. **一次只起一个**：本机资源有限，同一时间只允许运行一个本地靶场；起新靶场前必须先停旧靶场。
4. **优先 Docker**：除 APP 轨道外，本地靶场一律用 `docker compose up -d` 启动；APP 轨道的模拟器在插件「APP 自动化 → 环境与模拟」内启停，不在插件外手工装 SDK、开模拟器。
5. **用完即释放**：每次验证/调试结束（包括中途放弃），必须执行 `docker compose down`，或在「环境与模拟 → 虚拟设备」停止模拟器；确认无 `arena-*` 容器残留，并向用户报告已释放。
6. **只动自己的容器**：清理时只操作 `name=arena-*` 的容器；不得停止或删除本机其他容器（如 k8s 辅助组件）。
7. **联动不换靶场**：轨道内的两个模块（功能测试 ↔ Web 自动化、功能测试 ↔ APP 自动化）之间来回操作时**不要重启靶场**；只有切到其他模块的靶场才执行停止命令。
8. **地址白名单边界**：使用公共站点 `https://shop.mstest.vip/` 时须通过工作区白名单放行；本地靶场地址均为 `127.0.0.1`。

## 模块 → 靶场对照表

| 平台模块 | 首选测试对象 | 本地降级/专用靶场 | 目录 | 访问地址 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 功能测试（Web 轨） | `shop.mstest.vip`（`user01` / `Test@1234`） | OWASP Juice Shop | `func-web-juice-shop/` | <http://127.0.0.1:18082> | 电商业务闭环；降级时管理员 `admin@juice-sh.op` / `admin123` |
| Web 自动化 | `shop.mstest.vip`（同一站点） | OWASP Juice Shop（同一实例） | `func-web-juice-shop/` | <http://127.0.0.1:18082> | 脚本以功能测试已确认用例为输入 |
| 功能测试（APP 轨） | Sauce Labs My Demo App | （仅本地） | `func-app-my-demo-app/` | Android 模拟器 | 移动端电商闭环；APK 在 `MyDemoApp.apk`，账号 `standard_user` / `10203040` |
| APP 自动化 | Sauce Labs My Demo App（同一实例） | （仅本地） | `func-app-my-demo-app/` | Android 模拟器 | 唯一不用 Docker 的靶场；环境、镜像、AVD 在「环境与模拟」页管理 |
| 接口自动化 | `shop.mstest.vip/docs` | Swagger Petstore v3 | `api-petstore/` | <http://127.0.0.1:18081> | 首选 OpenAPI 文档 `/docs`（OpenAPI JSON 按站点实际路径导入）；降级时 `/api/v3/openapi.json` |
| 性能测试 | `shop.mstest.vip`（≤10 并发、≤60s） | Grafana QuickPizza | `perf-quickpizza/` | <http://127.0.0.1:18083> | 公共站点压测严守 ≤10 并发 / ≤60s 且无破坏性操作；降级 QuickPizza 可 ≤50 并发 / ≤120s |
| 数据库配置 | Pagila（PostgreSQL 18 + pgvector） | （仅本地） | `db-pagila/` | `127.0.0.1:15432` | 库名 `pagila`，用户 `postgres` / `arena_pass`；`film` 表 1000 行；首次先跑 `./db-pagila/fetch.sh` |
| 缺陷管理 | 复用 `shop.mstest.vip` 失败运行 | 复用当前在跑靶场 | — | — | 缺陷来自失败运行的证据，不需要独立被测系统 |


## 两条联动轨道

### 轨道 A：功能测试 + Web 自动化

1. 启动 `func-web-juice-shop`，在「功能测试」模块按电商六模块（账号、商品、购物车、结算、订单、交互反馈）登记需求文档、业务规则、测试点与手工用例；AI 只提交草稿，人工确认后用例才可被引用。
2. 切到「Web 自动化」模块，**不重启容器**，读取已确认用例，按用例标题/前置条件/步骤生成 Playwright 脚本，并关联回对应用例。
3. 执行脚本后把结果落到运行记录；失败时用 `tp run analyze <runId>` 归因，必要时一键建缺陷。
4. 脚本 `baseUrl` 固定为 `http://127.0.0.1:18082`，登录态通过页面注册或管理员账号建立。

### 轨道 B：功能测试 + APP 自动化

1. 在「APP 自动化 → 环境与模拟」完成 Android 运行环境准备：点「安装运行环境」自动下载并安装 `cmdline-tools`、`platform-tools`、`emulator`（需要 JDK 17+，页面会引导）；在「系统镜像」下载一个镜像；在「虚拟设备」创建并启动 AVD，等状态变为「已连接」。本机已有 Android Studio 的 SDK/AVD 时插件会直接复用。
2. 用插件自管 adb 安装靶场 APK（`func-app-my-demo-app/MyDemoApp.apk`，已随目录提供），或在用例前置条件中写明安装命令。
3. 在「功能测试」模块按移动端业务（登录、商品列表、购物车、结算、订单/菜单）登记规则与手工用例，人工确认。
4. 切到「APP 自动化」模块，以已确认用例为输入生成 Appium / adb 脚本；执行后结果落运行记录，完成后在「虚拟设备」停止模拟器。

两条轨道之间切换：先释放旧轨道（Web 轨 `docker compose down`；APP 轨在「虚拟设备」停止模拟器），再启动新轨道。

## 标准操作流程

### 1. 启动前检查

```bash
docker ps --filter "name=arena-" --format '{{.Names}}\t{{.Ports}}'
adb devices 2>/dev/null                                 # APP 轨道看模拟器/真机是否在线
```

有 `arena-*` 在跑且不是本次要用的靶场 → 先执行第 3 步的停止命令。

### 2. 启动目标靶场

```bash
cd ~/Projects/dsh-plugins/testpilot-ws/test-range/<目录>
docker compose up -d
docker compose ps
```

数据库靶场首次启动前：

```bash
~/Projects/dsh-plugins/testpilot-ws/test-range/db-pagila/fetch.sh
```

### 3. 切换靶场（先停后起）

```bash
# 首选：进入旧靶场目录执行 docker compose down。不知道目录时用下面的兜底（无匹配容器也不报错）
docker ps -q  --filter "name=arena-" | while read -r id; do docker stop "$id"; done
docker ps -aq --filter "name=arena-" --filter "status=exited" | while read -r id; do docker rm "$id"; done
```

然后再执行第 2 步启动新靶场。**禁止**两个 `arena-*` 容器组同时运行，也禁止模拟器与 Web 轨道同时启用。

### 4. 健康检查（启动后必做）

| 靶场 | 检查命令 | 期望 |
| --- | --- | --- |
| Juice Shop（Web 轨） | `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18082` | `200` |
| Petstore（接口） | `curl -s http://127.0.0.1:18081/api/v3/pet/findByStatus?status=available \| head -c 120` | 返回 JSON 数组 |
| QuickPizza（性能） | `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18083` | `200` |
| Pagila（数据库） | `docker exec arena-pagila psql -U postgres -d pagila -c "select count(*) from film;"` | 返回 1000 |
| My Demo App（APP） | `"$HOME/.cache/dsh-testpilot/android-sdk/platform-tools/adb" shell dumpsys window \| grep mCurrentFocus`（复用 Studio SDK 时换成其 `platform-tools/adb`） | 含 `com.saucelabs.mydemoapp.android` |

### 5. 在插件里配置被测地址

- 接口/Web/性能模块：在「环境」中把 `baseUrl` 设为上表地址，变量与密钥用 DSH `credentials` 引用，不写明文。
- 数据库配置模块：登记连接时选 PostgreSQL，`127.0.0.1:15432`，库 `pagila`，用户 `postgres`；密码走 credentials。
- APP 模块：模拟器与 AVD 在「环境与模拟」内选择；用例前置条件写清 AVD 名称、APK 路径与启动/安装命令。
- 工作区：选择已登记的 `testpilot-ws` 工作区，保证各靶场数据隔离。

### 6. 结束后释放（强制）

```bash
cd ~/Projects/dsh-plugins/testpilot-ws/test-range/<目录>
docker compose down            # 默认：保留数据卷，下次启动更快
# docker compose down -v       # 需要重置靶场数据时才加 -v
docker ps -a --filter "name=arena-"   # 必须为空

# APP 轨道：在「环境与模拟 → 虚拟设备」停止模拟器（兜底 adb emu kill）
```

释放后必须向用户说明：哪个靶场已启动、是否已停止、是否保留数据卷。

## 边界

- 不修改靶场源码，只使用其公开能力；需要造数据时通过页面/接口创建，不直接改库。
- 性能压测红线：公共站点 `https://shop.mstest.vip/` 默认并发 ≤ 10、时长 ≤ 60 秒（出现大量错误或明显变慢立即停止，禁止破坏性操作）；本地 `127.0.0.1` 靶场并发 ≤ 50、时长 ≤ 120 秒；报告中记录压测参数。
- 靶场数据受损时优先 `docker compose down -v` 重建，而不是手工修表。
- APP 轨道所需的 SDK、系统镜像与 AVD 一律在插件「环境与模拟」内安装与创建，不要在插件外手工装 SDK；不得用 Web 靶场冒充 APP 被测对象。

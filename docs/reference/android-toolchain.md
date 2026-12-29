# Android 运行环境探测与引导安装

> 状态：现行（v1.22.0，原 #108 / #109 / #110 / #111）｜更新日期：2026-12-28

APP 自动化的「环境与模拟」页通过「运行环境能力」面板展示本机 Android 工具链的真实状态，并在缺失时提供官方命令行工具的一键引导安装。本文说明探测顺序、安装流程、接口契约与故障排查方式。

## 1. 适用范围

- 覆盖：JDK 探测与选择、Android SDK 根目录、`cmdline-tools`（`sdkmanager` / `avdmanager`）、`platform-tools`（`adb`）、`emulator`、`scrcpy`，系统镜像目录（稳定渠道）的浏览、下载安装、占用查看与删除（#109，第 5 节），虚拟设备（AVD）的创建、选择、改名与删除（#110，第 6 节），以及 AVD 的启动、停止、会话状态与孤儿进程处理（#111，第 7 节），设备工作台的 adb 截图轮询投屏、点击/滑动/文本/按键与截图留证（#43，第 8 节）。
- 不覆盖：Android Studio 的完整安装与内置 JDK（注：高帧率 scrcpy 实时镜像流与 Appium 托管执行已在 `src/host/android/stream.ts` 与 `src/host/android/appium.ts` 独立实现，本文聚焦 JDK/SDK 工具链引导与 AVD/设备基础契约）。
- 安装的 SDK 由插件自管于 `~/.cache/dsh-testpilot/android-sdk`，不写入系统目录，也不需要 `sudo`。

## 2. 探测顺序

### JDK

1. 环境变量 `JAVA_HOME`
2. 插件设置中保存的 `javaPath`（「安装指引」抽屉可一键切换）
3. Homebrew keg-only JDK：`/opt/homebrew/opt/openjdk*` 与 `/usr/local/opt/openjdk*`（取最高版本）
4. `/Library/Java/JavaVirtualMachines/*/Contents/Home`
5. `PATH` 中的 `java`

执行 `java -version` 解析主版本；低于 17 视为不兼容（`emulator` 与新版 `sdkmanager` 要求 JDK 17+）。兼容的候选优先、同兼容性下版本高者优先。macOS 系统自带的 `java` 1.8 通常会被识别为不兼容，页面会列出本机 Homebrew JDK 候选并支持一键切换。

### Android SDK 根目录

1. `TP_ANDROID_SDK_ROOT`
2. `ANDROID_HOME`
3. `ANDROID_SDK_ROOT`
4. 插件设置中保存的 `androidSdkRoot`
5. `~/Library/Android/sdk`（Android Studio 默认位置）
6. 插件自管目录 `~/.cache/dsh-testpilot/android-sdk`

优先选择已含 `cmdline-tools/*/bin/sdkmanager` 的目录；否则选择已存在的目录；都不存在时由插件自管目录承接。探测结果会标注来源（环境变量 / 插件设置 / Android Studio / 插件自管），安装完成后仍显示「插件自管」。

## 3. 引导安装流程

用户在页面勾选「已阅读并同意 Android SDK 许可协议」后才能开始安装。宿主按 6 个阶段执行，页面抽屉实时展示阶段、百分比与日志，可随时取消：

| 阶段 | 内容 |
|---|---|
| 检查本机 Java 与 SDK 目录 | 校验 JDK 兼容性与磁盘余量（≥ 2 GB），确定 SDK 根目录 |
| 下载 Android 命令行工具 | 读取 `https://dl.google.com/android/repository/repository2-3.xml` 取最新 `commandlinetools-mac-<build>_latest.zip`，失败时回退内置常量地址；流式写入插件下载目录 |
| 解压并校验 cmdline-tools | 解压到 `<sdk>/cmdline-tools/latest` 并校验 `bin/sdkmanager` |
| 接受 Android SDK 许可 | 向 `sdkmanager --licenses` 写入确认（仅此前用户已勾选许可时） |
| 安装 platform-tools 与 emulator | `sdkmanager --sdk_root=<sdk> platform-tools emulator`，逐行解析进度 |
| 校验并保存运行环境配置 | 复核 `sdkmanager` / `adb` / `emulator` 并写入插件设置 |

安装命令的 `JAVA_HOME` 指向探测到的兼容 JDK；所有命令行参数固定、资源 ID 白名单校验，不接受任意用户输入拼接。

## 4. 接口契约

所有接口仅监听 `127.0.0.1` 并强制校验 `x-tp-token`（与其他 `/tp/api/*` 一致）。

| 方法与路径 | 说明 |
|---|---|
| `GET /tp/api/android/toolchain` | 同步探测并返回 `{ ok, toolchain }`：平台、架构、JDK 候选、SDK 组件、scrcpy、磁盘余量、许可时间、中文提示 |
| `POST /tp/api/android/toolchain/preferences` | 保存 `javaPath` / `androidSdkRoot`（仅接受绝对路径，路径必须存在且包含 `bin/sdkmanager`） |
| `POST /tp/api/android/sdk/bootstrap` | 启动安装任务，`{ acceptLicense: true, javaPath?, sdkRoot? }`，返回 `202 { ok, job }`；未确认许可、JDK 不兼容、磁盘不足或已就绪时返回 422，已有任务进行中返回 409 |
| `GET /tp/api/android/jobs/:id` | 查询任务：`status`（pending / running / succeeded / failed / canceled）、`stage`、`percent`、`message`、`logs`（最多 400 行）、`stages`、`result` |
| `POST /tp/api/android/jobs/:id/cancel` | 取消任务并清理本次安装产生的半成品 `cmdline-tools/latest` 与下载临时文件 |
| `GET /tp/api/android/images` | 返回系统镜像目录 `{ ok, images }`：`sdkReady`、平台 ABI、磁盘余量、`installed` / `available` / `hints`；`?refresh=1` 跳过 30 秒缓存 |
| `POST /tp/api/android/images/:id/install` | 启动镜像安装任务，返回 `202 { ok, job }`（任务 kind 为 `image-install`）；镜像标识非法 / ABI 不匹配 / 磁盘不足返回 422，同镜像安装中返回 409 |
| `DELETE /tp/api/android/images/:id` | 删除已安装镜像并释放空间，返回 `{ ok, result: { removed, imageId, freedBytes, usedFallback } }`；正被 AVD 引用返回 409（消息含 AVD 名称），未安装返回 404 |
| `GET /tp/api/android/avds` | 返回虚拟设备列表 `{ ok, avds }`：`sdkReady`、`avdHome`、`avds`（名称/镜像/机型/内存/磁盘/来源/运行中/默认）、`hints`、`defaultAvd` 与 `projectId` |
| `POST /tp/api/android/avds` | 创建虚拟设备，`{ name, imageId, deviceProfile, ramMb, diskGb }`，返回 201 `{ ok, avd }`；名称非法 / 重名 / 镜像未安装 / 机型或资源越界返回 422 |
| `PATCH /tp/api/android/avds/:name` | 改名，`{ name }` 为新名称；运行中 409、重名 422、不存在 404，成功后同步目录与 `AvdId` |
| `DELETE /tp/api/android/avds/:name` | 删除虚拟设备（含数据分区），返回 `{ ok, result: { removed } }`；运行中 409、不存在 404 |
| `POST /tp/api/android/avds/:name/default` | 将指定设备设为当前测试工作区的默认虚拟设备（存于全局 `settings` key `android-default-avd`，按 `projectId` 分键） |
| `GET /tp/api/android/device-profiles` | 返回 `avdmanager list device` 的机型档案 `{ ok, sdkReady, profiles: [{ id, label }] }` |
| `GET /tp/api/android/sessions` | 返回当前模拟器会话 `{ ok, sessions }`：名称、序列号、端口、进程号、状态（`booting` / `online` / `offline` / `orphan`）、开机完成标记、日志路径与启动耗时 |
| `GET /tp/api/android/sessions/:name/log` | 返回该虚拟设备最新启动日志 `{ ok, path, tail }`（最多 200 行）；无日志返回 404 |
| `POST /tp/api/android/avds/:name/start` | 启动虚拟设备，返回 `202 { ok, job }`（任务 kind 为 `avd-start`，阶段「准备中 → 等待开机 → 已连接」，可取消）；不存在 / 缺少 emulator 或 adb / 关联镜像未安装返回 422，已在运行或启动中返回 409 |
| `POST /tp/api/android/avds/:name/stop` | 停止虚拟设备并清理 adb 会话，返回 `{ ok, result: { stopped, forced, serial } }`；未运行返回 409、不存在返回 404 |
| `GET /tp/api/android/screen?serial=` | 设备画面（#43）：`{ ok, screen }`；可用时 `available:true` 并携带 PNG base64、宽高、来源与采集时间；设备未连接 / 未授权 / adb 缺失时仍返回 200 `available:false` 与中文原因，便于前端轮询；缺少 serial 或序列号非法返回 422 |
| `POST /tp/api/android/input` | 设备输入（#43）：`{ serial, action }`；`tap` 需 `{ x, y }`，`swipe` 需 `{ x1, y1, x2, y2, durationMs? }`，`text` 需 `{ text }`（仅 ASCII 可见字符，中文等返回 422 并提示 ADBKeyboard），`key` 需 `{ key }`（back / home / recents / enter / delete / power / volume_up / volume_down）；设备不可用 409，参数越界 422 |
| `POST /tp/api/android/screenshot` | 设备截图落盘（#43）：`{ serial }`，成功返回 `{ ok, screenshot: { path, serial, source, width, height, capturedAt } }`，PNG 写入 `<artifactsRoot>/android/screenshots`（`TP_ARTIFACTS_DIR` 可覆盖）；设备不可用 409 |
| `POST /tp/api/android/apps/install` | APK 安装（#147）：支持 `{ serial, apkPath }`（本地绝对路径，同步 120s 上限返回 `200 { ok, result }`）、`{ serial, fileName, base64 }`（拖拽上传临时落盘后安装，完成即删）或 `{ serial, url }`（仅 `https://`，下载到 `~/.cache/dsh-testpilot/android/apps/` 并返回 `202 { ok, job }`，支持轮询与取消） |
| `POST /tp/api/android/apps/uninstall` | APK 卸载（#147）：`{ serial, packageName }`，执行 `adb -s <serial> uninstall <packageName>`，返回 `{ ok, result: { uninstalled, serial, packageName, durationMs } }` |

任务记录保存在宿主内存（最多 20 条，重启后过期），SDK 配置与许可时间持久化在全局 `settings` 表 key `android-toolchain` 中，随 DSH storageDomain 保存。

## 5. 系统镜像目录

「Android 系统镜像」面板以本机 `sdkmanager --list --channel=0`（稳定渠道）的真实输出为准，只列出与当前平台匹配的系统镜像：

- 平台 ABI：macOS / Linux 的 arm64 机器只列 `arm64-v8a`，其余列 `x86_64`；镜像标识白名单为 `system-images;android-<30–36>;<google_apis|google_apis_playstore|default>;<abi>`。
- 列表分「可下载 / 已安装 / 全部」三档，支持按 API 级别或镜像类型搜索；面板头部展示稳定渠道、平台 ABI、磁盘剩余与已安装数量，30 秒缓存。
- 下载安装：行内「下载」打开确认弹窗（镜像名、镜像标识、ABI、预计占用、磁盘剩余、安装路径、许可勾选），勾选许可后开始；任务抽屉实时展示百分比与 `sdkmanager` 日志，可取消；完成后自动切到「已安装」，展示占用大小与安装时间。
- 删除：已安装行可「删除」（二次确认，提示数据不可恢复）；若该镜像正被虚拟设备引用（读取 `$ANDROID_AVD_HOME` / `~/.android/avd/*.avd/config.ini` 的 `image.sysdir.1`），接口与页面均以 409 拒绝并列出 AVD 名称，避免 AVD 变成不可启动的坏状态；未被引用时删除并释放空间。
- 磁盘余量低于 8 GB、镜像标识非法、ABI 不匹配或 API 越界时拒绝安装并给出中文原因；未安装 SDK 时面板显示引导空态，不报错。

## 6. 虚拟设备（AVD）

「虚拟设备」面板列出本机 `$ANDROID_AVD_HOME`（缺省为 `~/.android/avd`）下的全部 AVD，并识别 Android Studio 创建的历史设备：

- 来源识别：插件创建的 AVD 在 `.avd` 目录内写入标记文件 `dsh-tp-avd.json`，据此显示「本插件」；其余显示「Android Studio」，两类设备都可改名、删除与设为默认。
- 创建向导分三步：名称（行内校验，仅允许字母、数字、点、下划线与短横线，1–48 字符，重名即时提示）→ 系统镜像（仅列出已安装镜像，无可用镜像时引导先去下载）与机型档案（`avdmanager list device`）→ 内存（2/4/6/8 GB）与数据分区（2/4/8 GB）及摘要确认。宿主执行 `avdmanager create avd -n <name> -k <imageId> -d <profile> --force`，成功后把 `hw.ramSize`、`disk.dataPartition.size`、`AvdId` 写回 `config.ini`；失败时清理半成品目录。
- 列表分「全部 / 运行中 / 来自 Android Studio」三档并支持按名称、镜像或机型搜索；行内展示镜像、机型、内存/磁盘、来源与运行状态，可设为当前工作区默认设备（列表头显示默认项）。
- 改名通过文件级同步完成：先移动 `<name>.ini` 与 `.avd` 目录、更新 `AvdId` 与 `ini.path`，失败回滚；运行中的设备拒绝改名与删除并提示先停止。删除前二次确认并提示数据分区不可恢复，删除后同步清理列表与磁盘目录；被删除设备若是工作区默认设备，会一并清除默认偏好。
- 运行状态来自 `ps` 中 `emulator -avd <name>` 进程匹配，不依赖 AVD 是否可启动；启动、连接与停止能力见第 7 节。

## 7. 启动、连接与停止

「虚拟设备」面板的每一行都提供「启动 / 停止 / 日志」入口，启动过程以宿主任务呈现阶段、百分比与日志，可随时取消：

- 启动命令固定为 `emulator -avd <name> -port <port> -netdelay none -netspeed full -no-snapshot-save`，以独立会话（detached）拉起，stdout/stderr 写入 `~/.cache/dsh-testpilot/android/logs/<name>-<时间戳>.log`；不要求图形窗口存在，也不会复用快照造成状态污染。
- 端口默认从 `5554` 起按偶数为该设备分配，跳过已被 `adb devices` 占用的序列号（最多尝试 4 个候选），避免多开模拟器时端口冲突。
- 就绪判定：每秒执行 `adb -s emulator-<port> shell getprop sys.boot_completed`，读回 `1` 视为开机完成；任务阶段为「准备中 → 等待开机 → 已连接」，百分比 10% → 95% → 100%，整体上限 180 秒；超时或进程提前退出则任务失败并返回日志尾部。
- 状态合并：`GET /tp/api/android/sessions` 同时读取 `ps` 中的 `emulator -avd <name>` 进程与 `adb devices`，给出 `booting` / `online` / `offline` / `orphan` 四种状态。进程存活但 adb 无记录标记为「孤儿进程」（可强制结束，避免残留进程占住端口）；adb 有记录但进程缺失也会补一条便于排查。
- 停止：先向同设备的启动任务发出取消，再执行 `adb -s emulator-<port> emu kill`；20 秒内轮询确认进程与 adb 序列号消失，超时升级为 `SIGTERM` → `SIGKILL` 并标记强制结束，仍无法退出则返回 500 引导查看日志。
- 运行中的模拟器会以「模拟器 · 名称」出现在「设备工作台」的设备选择器中，标注为临时设备（不计入设备资产），可一键「登记为资产」；`/tp/api/devices/detect` 的探测结果新增 `source`（`emulator` / `physical`），设备管理与工作台据此显示来源徽章。
- 失败原因以中文返回：虚拟设备不存在（422）、缺少 emulator / adb（422）、关联系统镜像未安装（422）、已在运行（409）、启动中重复启动或停止（409）、端口冲突自动换端口后仍失败（失败任务 + 日志）。

## 8. 设备工作台：投屏、触控与截图

设备工作台的「人工操作」页签把已连接模拟器或真机的画面拉进浏览器，用于人工排查与操作留证；它不替代 Appium 控件级自动化，也不伪造画面或证据：

- 画面链路：低帧率预览按选中序列号每约 1.5 秒轮询 `GET /tp/api/android/screen?serial=`，宿主执行 `adb -s <serial> exec-out screencap -p` 取 PNG 并以 base64 返回；本机已配置 `scrcpy-server` 时可经 `src/host/android/stream.ts` 自动升级为高帧率镜像流，不可用时自动降级为 adb 轮询。
- 空态与重试：设备未连接、未授权或 adb 未安装时接口返回 HTTP 200 与 `available:false` 及中文原因，页面展示原因并自动重试，不会伪造画面。
- 点击与滑动：页面把浏览器坐标按画面原始分辨率换算为设备坐标，单击发送 `tap`，按住拖动发送 `swipe`（默认 300 ms）；坐标限定 0–100000 整数。
- 文本与按键：文本经 `adb shell input text` 下发，仅支持 ASCII 可见字符（空格按 adb 约定转义为 `%s`），中文等需要 IME 的输入返回 422 并在页面提示安装 ADBKeyboard；按键提供返回、主页、最近任务与回车，按白名单映射到 keyevent。
- 截图留证：每次下发操作后页面自动调用 `POST /tp/api/android/screenshot` 落盘 PNG，在「逐步证据」中展示操作名称、序列号、来源、尺寸、截图时间与绝对路径；证据只记录操作与画面，不读取设备内应用数据。
- 来源标注：序列号以 `emulator-` 开头或为 `IP:端口` 视为模拟器，其余为真机；iOS 设备不提供 adb 画面，页面给出说明。

## 9. 应用安装与卸载（#147）

「环境与模拟」页提供「安装应用（APK）」面板，并在整个插件面板内支持 `.apk` 文件拖拽安装：

- **本地路径安装**：选择在线目标设备后输入完整 `.apk` 绝对路径，宿主校验文件可读性与扩展名后执行 `adb -s <serial> install -r`，120 秒超时，回显包名、版本（优先 `aapt2`/`aapt`，不可用时回退 `adb shell pm list packages -f`）与耗时；失败时保留 `adb` 关键错误行（如 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`）。
- **HTTPS 下载安装**：仅允许 `https://` 地址，流式下载到 `~/.cache/dsh-testpilot/android/apps/` 后串接 `adb install -r`；复用 `/tp/api/android/jobs/:id` 展示阶段、百分比与日志，支持随时取消并清理 `.part`/临时 `.apk` 文件。
- **全局拖拽安装**：拖入 `.apk` 时呈现全窗口半透明投放层（提示「松手安装到 <设备名>」或未选设备提示），拖入非 `.apk` 文件提示「仅支持 .apk」且松手不发起安装；拖动经过但不松手不产生任何请求。
- **卸载入口**：支持输入包名或直接对刚安装的应用执行 `adb -s <serial> uninstall <packageName>`。

## 10. 安全边界

- 不引入原生编译模块，全部通过子进程调用官方 `sdkmanager` 与系统 `unzip`/`ditto`。
- 下载地址固定为 Google 官方域名，文件名与资源 ID 经白名单正则校验。
- 不在仓库、日志或页面中出现密钥材料；Android SDK 安装本身不涉及凭据。
- 取消与失败时清理半成品，避免留下不可用的 `cmdline-tools/latest`。
- 设备输入接口对序列号、动作类型、坐标、文本长度与按键白名单逐项校验；截图仅写入本机插件数据目录，所有请求仍走 `127.0.0.1` + `x-tp-token`。

## 11. 故障排查

| 现象 | 处理 |
|---|---|
| 页面提示「未检测到 Java」或「版本过低」 | 安装 JDK 17+（如 `brew install openjdk@21`），在「安装指引」中选择候选 JDK |
| 下载失败 | 检查本机网络与代理；可先手动配置 `ANDROID_HOME` 复用已有 SDK 后刷新 |
| 安装成功但页面仍显示缺失 | 点击面板「刷新」重新探测；检查 SDK 根目录是否被其他任务占用 |
| 创建虚拟设备提示「镜像尚未安装」 | 先在「Android 系统镜像」面板下载与平台 ABI 匹配的镜像 |
| 删除虚拟设备提示运行中 | 先停止该设备（启动/停止能力见 #111）后重试 |
| `emulator` 无法启动 | 确认 `kern.hv_support`（Apple Silicon 需开启虚拟化）与 AVD 系统镜像架构匹配；查看该行「日志」中的 stderr 尾部 |
| 启动长期停在「等待开机」 | 打开该行「日志」查看 emulator 输出；确认系统镜像已安装、端口 5554 起未被占用，必要时重启 adb server 后重试 |
| 停止后仍有 emulator 进程 | 状态列显示「孤儿进程」时点其「强制结束」；仍残留可在终端 `ps -ax | grep emulator` 后手动结束 |
| 设备列表看不到运行中的模拟器 | 点面板「刷新」；确认 `adb devices` 中存在 `emulator-5554` 等序列号，必要时执行 `adb kill-server` 后重新启动 |
| 设备工作台画面一直显示「正在连接设备画面…」 | 确认设备已连接且状态为「已连接」；点「刷新设备」后重试；画面不可用时页面会给出具体中文原因（未找到 adb / 设备未连接 / 未授权） |
| 设备工作台提示「截图失败」或「无法输入」 | 确认 adb 可用且设备未息屏；文本输入仅支持 ASCII，中文需在设备安装 ADBKeyboard；必要时重启 adb server 后重试 |

安装完成后 `~/.cache/dsh-testpilot/android-sdk` 内应包含 `cmdline-tools/latest/bin/sdkmanager`、`platform-tools/adb` 与 `emulator/emulator`；`~/.cache/dsh-testpilot/downloads` 存放下载的压缩包缓存。

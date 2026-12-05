# 课屿 · Keyu Desktop

工作区版本 0.1.6（开发预览，最新已发布预览版为 0.1.5；当前保留一个仅用于隔离实课检查的免安装候选，不含安装器，真实课程与完整首版验收未完成）。当前应用窗口、安装包与本地数据标识仍沿用“网课助手 / CampusCourseDesktop”，以保持升级兼容。

原仓库规划完整保留在 [PRODUCT_PLAN.md](PRODUCT_PLAN.md)；它是历史规划，不是已实现功能清单。实际范围以本 README、使用说明及真实平台兼容性报告为准。

面向大学生的本地学习桌面应用。Electron + Vue 3 + TypeScript + Pinia + SQLite。

> **重要：这是可运行的开发预览版，不是已经通过三平台真实课程验收的正式版。**
> 三个平台的候选适配器已经接入同一任务引擎，但真实账号、课程目录、播放器、切章和完成状态仍需要本机逐项验证。模拟测试不代表真实平台兼容。不要用于无人值守的重要课程任务。

当前保留的章节复测候选是 `release/candidate-0.1.6-chapter-diagnostics-20261202-r2/win-unpacked`，绑定源码提交 `6b238db58aa2d5bd7ac6b1023f655e0ddef16a8d`。可按下述步骤采集该版本的章节读取诊断。当前 `main` 的账号会话清理、AI 草稿保护、异步密钥存储，以及 2026-12-05 的学习通完成图标识别和任务暂停 / 恢复修复均不包含在候选二进制中；不要用该候选验收这些改动，也不要把它称为当前源码的完整构建。本机章节诊断仍按绑定版本和脱敏步骤进行，不需要为此重建候选。从任意 PowerShell 目录运行下面的命令，脚本会核对候选文件摘要并创建隔离测试配置：

```powershell
& 'D:\Projects\web项目\campus-course-desktop\scripts\start-local-acceptance.ps1'
```

首次启动会打印恢复命令。真实课程复测顺序和脱敏回报格式见 [本机实测步骤](docs/本机实测步骤.md)。在平台原页打开“章节/目录”并看到章节名称后，再回助手点击“选择章节”。

## 0.1.6 AI 学习助手

左侧新增“AI 学习助手”，可用你填写的笔记解释概念、整理复习提纲或生成自测题。支持 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 和 DeepSeek。每种协议独立保存地址、模型与密钥，切换后即可使用。配置步骤见 [AI 学习助手](docs/AI学习助手.md)。

页面检查候选还增加了 **学习工作台 → 检查当前页面**。课程或章节读取失败时可复制不含课名、账号或网址的检查结果。当前保留的免安装候选由 `reports/manual-acceptance-candidate.json` 绑定精确源码提交和摘要；按 [本机实测步骤](docs/本机实测步骤.md) 使用隔离配置运行，不复用日常账号和登录会话。安装包则供独立测试机按 [干净 Windows 验收](docs/干净Windows验收.md) 验证。

如果浏览器要求手动播放，先在学习工作台点 **准备手动播放**，再点下方平台视频的播放按钮。应用确认当前章节的视频实际开始播放后才继续跟踪。

做真实两小时验收时，可从 **记录与设置 → 应用设置 → 稳定性记录** 保存脱敏的播放观察和资源用量。本机文件由你选择保存位置，记录和播放操作相互独立。

2026-11-27，0.1.6 稳定性候选的三通道**合成**测试通过：持续 2 小时 1 秒，记录 1,421 次采样，取消任务后 Electron 页面数从 4 降至 1。测试使用的六个编译输出与候选包逐字节一致，摘要见 [候选验证记录](reports/stability-candidate.json)。此结果不替代三平台实课、真实两小时或干净 Windows 安装验收。

## 0.1.5 个人课程读取修复

2026-11-13 第八候选在开发机完成独立测试目录安装、0.1.4 → 0.1.5 升级、同版本重装和卸载；测试账号备注、设置及卸载后的数据库保留均通过。旧版安装包与 GitHub v0.1.4 附件摘要一致，新版安装包与 r8 构建一致性报告绑定。38 项交付脚本离线回归通过。以下候选开发记录保留各轮当时的状态；本次结果只解除开发机安装与预览分发门槛，不代表真实课程、两小时或干净 Windows 验收完成。

0.1.5 下载与源码附件见 [GitHub 开发预览版](https://github.com/lihe-he/keyu-desktop/releases/tag/v0.1.5)。本地交付目录为 `release/candidate-0.1.5-r8`，同级 `SHA256SUMS.txt` 和 `manifest.json` 绑定安装包与源码 ZIP。安装包内说明保留构建时记录，本次新增安装证据及最新验收状态以源码 ZIP 和仓库文档为准。

0.1.4 扫码登录已获用户确认，但个人空间首先显示的是周课表，并非网课目录。进入平台自己的“课程 → 我学的课”后，复现了助手读取不到课程的问题。0.1.5 补充嵌套课程页的标题链接识别，避免把封面、教师或“课程已结束”状态当作课程名；小房子按钮改名为“打开学习通个人空间”，补充明确操作提示。

修复以脱敏结构和跨域 iframe 夹具回归验证；2026-11-05 第二候选在本机已导入 20 门真实课程，**课程打开与章节读取仍失败，真实播放尚未验证**。本机已有用户正式安装，不能为了安装测试卸载它或覆盖会话。0.1.5 完成安装校验前不创建版本标签、源码交付 ZIP 或 Release；0.1.4 的已发布附件保持不变。详情见 `docs/学习通课程读取修复.md`。

2026-11-05 第一候选复测仍无法导入另一套 v24 目录，且用户反馈扫码两次才进入。第二候选补充 `#stuCourseList` 识别及不保存签名的课程定位，打开时从当前账号可见目录取得临时入口；增加“手机已确认，核对登录”及更明确的跳转失败提示。用户确认一次扫码后点击该按钮可进入，随后已成功导入课程。课程打开时仍见加载失败和 HTTP 跳转拦截；自动登录跳转、重启登录保持、章节及播放未通过，不宣称问题全部解决。

第三候选已定位一处真实课程跳转：v24 入口返回 `mooc1.chaoxing.com/visit/stucoursemiddle` 的旧 HTTP 地址。第四候选对这一条主页面服务端重定向尝试一次同站点 HTTPS 访问；只有刚从当前目录取得的签名入口可触发，其他 HTTP 地址仍阻止，再次失败即停止。签名地址仅在内存中使用。HTTPS 公开端点能响应不等于已通过认证课程验收，真实章节与播放仍待核对。

2026-11-11 恢复开发，第五候选修复导航超时和取消后的旧请求、章节顺序和父分组误识别、隐藏或矛盾的完成标记，以及同名章节的目标核对。源码打包改为核对完整桌面测试结果，不再固定要求历史上的 5 项测试。以上为代码审查和受控回归范围，真实课程结果仍以兼容性报告为准。

第五候选本地程序位于 `release/candidate-0.1.5-r5/win-unpacked`，候选安装包位于同级 `CampusCourseDesktop-Setup-0.1.5-x64.exe`。225 项单元、9 项桌面、21 项离线交付回归、122061ms 短时合成运行及生产包启动 / 公开入口检查通过；安装包内容与已测程序和锁文件摘要一致。该安装包供独立环境验收，安装 / 重装 / 卸载和认证实课仍未通过，不是已发布版本。

2026-11-12 第七候选补齐第六候选的页面代次核对：同地址刷新、嵌套页面导航、账号或任务替换后拒绝旧读取结果；主页面内跳转释放旧课程绑定；本次读取中的任一允许框架失败时不再返回部分页面结果，避免漏掉播放器或平台验证要求。244 项单元、10 项桌面流程、21 项离线交付回归、122694ms 短时合成运行及最终代码生产包启动 / 三个官方公开入口检查通过。候选目录为 `release/candidate-0.1.5-r7`，旧候选保留；安装、重装、卸载及认证实课仍未完成。

本轮还修复“打开原页”后再点“选择章节”会重复解析目录入口的问题。章节按钮交由主进程判断当前课程是否已打开，已绑定的课程直接读取章节；不再要求已离开目录的页面重新提供临时入口。桌面回归覆盖实际按钮流程，真实课程结果仍待用户反馈。

2026-11-12 用户反馈第七候选打开课程 A 后再打开 B 仍回到 A。第八候选保留当前账号的 v24 目录文档，每次切换从该目录重新读取对应入口；普通课程新窗口进入当前账号页面，只有认证站点使用登录弹窗。跳转后的学习通课程编号与所选课程不符时停止，不把 A 的章节绑定到 B；打开失败时留在助手课程列表显示原因。同一课程已经打开时直接显示已核对页面。277 项单元与 13 项完整桌面流程通过，包含 A → B → A、签名更新、独立章节、错误跳转和页面释放。第八候选目录为 `release/candidate-0.1.5-r8`，仍需用户在真实课程上复测。

第八候选最终代码还通过生产包启动、三个官方公开入口及 122362ms 短时合成资源检查；运行时保持 4 个页面，取消后为 1 个。免安装程序与候选安装包分别位于同目录的 `win-unpacked` 和 `CampusCourseDesktop-Setup-0.1.5-x64.exe`；安装、重装、卸载和完整真实平台验收仍未完成。

本轮由用户操作真实界面，具体按钮和回报格式见 [本机实测步骤](docs/本机实测步骤.md)。第七候选存在上述课程切换问题；2026-11-13 安装检查前未检测到运行中的程序或项目安装项。三平台认证课程、真实两小时与干净 Windows 验收仍未完成。

## 0.1.4 扫码登录修复

学习通默认登录返回 HTTP 地址，被应用的 HTTPS 限制拦截；现在明确传入官方 HTTPS 个人空间入口。没有放开 HTTP 或修改登录凭据。官方公开页和受控导航测试通过；2026-11-04 用户已确认本次账号扫码登录成功，登录持久化与真实课程仍待验证。详情见 `docs/学习通扫码登录修复.md`。此为发布后验收记录，不改写既有 v0.1.4 标签或附件。

## 已实现

- 七个页面：学习首页、账号管理、我的课程、学习工作台、任务中心、AI 学习助手、记录与设置。
- 学习通 / 中国大学 MOOC / 智慧树三个候选页面适配器；无可靠结构时停止并提示。
- 同平台多账号独立持久化会话；每个平台一个执行通道，最多三个任务同时运行。
- 可见网页课程 / 章节读取、真实 HTML 媒体播放、章节身份核对、允许时顺序切章。
- 暂停 / 恢复 / 取消 / 排序、重启与休眠检查点、有限失败重试、单平台音频选择。
- 本地 SQLite、学习与休息提醒、托盘、脱敏诊断导出；无遥测、云端服务或自动更新。
- 严格分离本地播放结束与平台确认完成；累计播放时间和重叠去重时间分开展示。

## 已发布 0.1.4 的交付位置（不是 0.1.5）

项目根目录：D:/Projects/web项目/campus-course-desktop

- 安装包：D:/Projects/web项目/campus-course-desktop/release/CampusCourseDesktop-Setup-0.1.4-x64.exe
- 源码压缩包：D:/Projects/web项目/campus-course-desktop/release/CampusCourseDesktop-Source-0.1.4.zip
- 文件校验值：D:/Projects/web项目/campus-course-desktop/release/SHA256SUMS.txt
- 免安装目录：D:/Projects/web项目/campus-course-desktop/release/build-0.1.4/win-unpacked（整个目录一起保留）
- 用户说明：D:/Projects/web项目/campus-course-desktop/docs/使用说明.md
- 兼容性报告：D:/Projects/web项目/campus-course-desktop/docs/真实平台兼容性报告.md
- 测试报告：D:/Projects/web项目/campus-course-desktop/docs/测试报告.md
- 开发说明：D:/Projects/web项目/campus-course-desktop/docs/开发与架构.md

## 开发

以下命令仅供源码开发；使用安装包不需要先配置开发环境。本机开发验证使用 Node 24.18 与 pnpm 12.4.1。

在项目根目录运行。依赖版本已固定，提交的 pnpm-lock.yaml 不应丢弃。该文件包含两个 YAML 文档：工具链锁定与应用依赖锁定；不要只保留第一段。

```powershell
pnpm install --frozen-lockfile
pnpm dev
pnpm check
pnpm dist
```

Windows CI 在每次 `main` 推送、面向 `main` 的 PR 和手动触发时运行类型检查、单元测试、发布脚本检查、生产构建及 `desktop` 桌面回归。桌面测试使用隔离配置、本地合成平台页面和本机 AI 服务，单 worker 执行、零重试，禁止 `test.only`；失败时保留 7 天的 Playwright 报告、截图和 trace，不上传账号会话或测试数据库。它不执行两小时 `soak`、安装器或真实课程验收，首次远端运行结果以该提交的 Actions 作业为准。

如 Electron 下载受网络影响，可使用项目中的 scripts/ensure-electron.cjs。它仅从 Electron 官方 GitHub 发布下载固定版本，并按安装的 electron 包内 SHA-256 校验，再解压；不关闭 TLS 校验。

## 重建交付证据（开发者）

先完成构建，再运行各项检查；源码打包脚本会检查当前版本、安装包摘要、完整依赖锁文件和编译文件的一致性，拒绝拿旧版安装校验结果为新版打包。

```powershell
pnpm typecheck
pnpm exec vitest run --reporter=default --reporter=json --outputFile=reports/unit-results.json
pnpm build
$env:PLAYWRIGHT_JSON_OUTPUT_NAME='reports/e2e-results.json'
pnpm exec playwright test --project=desktop '--reporter=list,json'
# 短时合成检查；如需两小时合成检查，先移除 CAMPUS_SOAK_MS
$env:CAMPUS_SOAK_MS='120000'
pnpm exec playwright test --project=soak --reporter=list
$deliveryVersion = (Get-Content -Raw -LiteralPath package.json | ConvertFrom-Json).version
$deliveryCandidate = "release/candidate-$deliveryVersion-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
if (Test-Path -LiteralPath $deliveryCandidate) { throw '候选目录已存在，请选择新的目录，不覆盖已有产物。' }
pnpm exec electron-builder --win nsis --x64 --config.directories.output=$deliveryCandidate
node scripts/packaged-smoke.cjs "$deliveryCandidate/win-unpacked/CampusCourseDesktop.exe"
# 访问官方未登录入口，不自动登录；打包校验使用独立临时目录
node scripts/public-entry-smoke.cjs "$deliveryCandidate/win-unpacked/CampusCourseDesktop.exe"
node scripts/verify-release.cjs "$deliveryCandidate/win-unpacked"
if ($LASTEXITCODE -ne 0) { throw '交付一致性校验未通过，停止安装校验与发布。' }
node scripts/install-smoke.cjs --installer "$deliveryCandidate/CampusCourseDesktop-Setup-$deliveryVersion-x64.exe"
# 任意校验失败时停止，不执行源码打包与发布
if ($LASTEXITCODE -ne 0) { throw '安装校验未通过，停止发布。' }
python scripts/source-bundle.py
```

构建、桌面回归或安装校验失败后，如果不再保留任何候选，运行 `pnpm clean:generated` 清理 `out`、测试结果、测试夹具和 `release` 产物；它不会删除源码、依赖或用户数据。清理脚本会先预检全部目标，发现非法候选路径或目录树内的重解析点时停止且不删除，并支持 `-WhatIf` 预演。需要保留一个候选时，可执行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/cleanup-generated.ps1 -KeepCandidate release/candidate-版本-名称`。安全回归运行 `python -B -m unittest tests.release.test_cleanup_generated -v`。

打包和安装校验使用专用临时账号目录，先核对隔离路径再操作，绝不使用日常登录会话。安装校验仍会创建并卸载临时安装，发现已有正式安装或运行程序会拒绝运行。此前预检拒绝记录保留在历史提交；2026-11-13 无已有安装和运行程序时，r8 的开发机安装、0.1.4 → 0.1.5 升级、同版本重装与卸载通过，详见 `reports/install-smoke.json`。0.1.3 → 0.1.4 跨版本升级未验收；0.1.3 的历史报告验证了 0.1.2 → 0.1.3，不可替代新版结果。0.1.3 及更早版本不识别隔离校验参数，不可传给当前安装脚本作旧版升级起点。

无开发工具的独立 Windows 10/11 x64 验收步骤见 [干净 Windows 验收](docs/干净Windows验收.md)。`scripts/prepare-acceptance-kit.ps1` 对照构建报告核对候选安装包和 `app.asar`，再生成安装验收材料。随包的取证脚本在测试机记录安装前、首次安装、重装、跨版本升级和卸载的机器事实；窗口启动、快捷方式和测试备注与设置的保留仍需人工确认。

`reports/release-integrity.json` 记录依赖锁及程序文件摘要；它只证明构建文件一致，不证明真实平台或干净系统兼容。真实课程仍按兼容性报告人工验收。

收到 [本机实测](docs/本机实测步骤.md) 保存的两小时记录后，在仓库根目录用 Python 离线核验，并将 `--version` 改为实际候选版本：

```powershell
python -B scripts/check-stability-evidence.py 'D:\验收记录\keyu-stability.jsonl' --version 0.1.6
```

脚本按 [JSON Lines](https://jsonlines.org/) 读取原文件，不修改或上传记录。输出含原文件 SHA-256、三通道观察时长、两次进度之间的最长间隔、章节结束与平台完成标记、页面数和内存摘要。`needs-evidence`（退出码 1）会标出夹具、异常停止、采样缺口、观察时长不足或未看到页面释放；`invalid`（退出码 2）意味着记录格式损坏或包含意外字段。采样或进度缺口超过 20 秒、任一通道观察时长低于两小时的 95%，都会提示核查。`ready-for-manual-review`（退出码 0）仅说明机器记录可入人工复核，仍须对照实际候选构建和实课事实，不能单凭 `fixture:false` 或日志判断真实验收通过。

多个候选可以使用同一个开发版本号。`verify-release.cjs` 默认核对传入 `win-unpacked` 相邻的同版本安装包，也可以用第三个参数显式指定本项目 `release` 内的对应安装包；报告记录具体安装包路径和摘要，避免误取根目录的旧候选安装包。通过此核对仍不能替代安装器实际执行验收。

`install-smoke.cjs` 默认使用当前一致性报告的 `installerPath` 与摘要，显式 `--installer` 也必须与已验证候选的字节一致。使用 `--upgrade-from` 指定本项目 `release` 内的 0.1.4 或更新安装包作为升级起点；原有单个位置参数仍表示升级起点。安装、重装和最终记录前重新检查当前安装包，已有应用或安装项仍会阻止执行。候选选择的离线测试只读取假文件，不安装应用。

安装验收通过后，`source-bundle.py` 从同一份报告读取候选安装包，将源码 ZIP、manifest、SHA256SUMS 和交付说明生成在该候选安装包目录中；已有输出会拒绝覆盖。发布使用 `python scripts/github-release.py --publish --artifacts-dir <候选交付目录>`，例如 `release/candidate-0.1.5-r8`。根目录历史附件和校验清单无需复制或覆盖。

2026-11-12 交付脚本补充检查通过 38 项离线回归；实际只读选择确认当前安装包为 r8，而非根目录的旧同版本候选。记录分别为 `reports/release-script-results.json` 和 `reports/installer-input-selection.json`，源码打包会一并保留已有记录。这些检查没有执行安装器，不改变 r8 的应用代码、真实课程或安装验收结论。

## 明确不做

不自动答题、提交作业、代操作考试、伪造进度、绕过验证码 / 人脸验证 / 付费 / 平台限制。不支持学校云 / SPOC、智慧树特殊校内课、资料下载、云同步、会员支付、远程适配器更新。

## 数据与账号

正式版数据位于当前 Windows 用户的 AppData/Roaming/CampusCourseDesktop。SQLite 不保存密码、完整 Cookie 或访问令牌；网页登录由 Electron 的本地会话管理。课程地址中的明显凭据参数会被拒绝保存。数据目录仍属于敏感本机数据，不应打包上传。

请先阅读兼容性报告；只有完成真实课程验收并记录证据后，才能更改平台“待实测”标识。

## Git 版本交付

后续版本保留版本记录、测试证据和完整锁文件，以普通提交和版本标签推送到本仓库；不强制推送、不覆盖已有版本附件。Windows 安装包与源码 ZIP 作为 GitHub Release 附件，不进入 Git 源码历史。预览版使用 prerelease 标识，不自动安装更新。

发布前按开发说明完成校验，并执行 `python -B -m unittest discover -s tests/release -v` 检查候选选择、源码输出、上传文件与远端摘要校验边界。提交并推送后创建匹配 package.json 的 `v<版本号>` 标签。`python scripts/github-release.py --check` 只检查访问权限；`--publish --artifacts-dir <候选交付目录>` 要求干净工作区、远端标签对应当前提交、所有交付文件摘要匹配，先上传草稿并核验附件摘要，再发布预览版。凭据由 Git 凭据管理器提供，不写入源码、日志或发布文件。

## 许可证

沿用仓库既有 MIT License，完整条款见 [LICENSE](LICENSE)。第三方依赖与平台内容仍适用各自条款。

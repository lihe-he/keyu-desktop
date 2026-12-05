# 网课助手 0.1.6 · 干净 Windows 人工验收

开发、日常使用和项目验收都不需要虚拟机。按用户的资源要求，不创建、不启动虚拟机或 Windows Sandbox。发布前需要在现有、授权有效的专用实体测试机上的干净 Windows 10 / Windows 11 x64 环境中验证安装、启动、升级和卸载，避免开发机上已有的工具、依赖或旧数据掩盖安装包问题。没有合适实体测试环境时，保留验收为待测，不用虚拟机替代。

验收材料准备成功仅表示安装包已复制且摘要一致，不表示安装、启动或升级通过；不能替代 `install-smoke`、真实课程、真实两小时或账号隔离验收记录。

本轮分别在现有的专用实体测试机上验收 Windows 10 与 Windows 11；缺少其中任一环境时，该系统验收保持待测。

截至 2026-12-05，本机仅保留 `chapter-diagnostics-20261202-r2` 免安装候选，没有当前安装器或干净 Windows 验收材料。历史 `release/acceptance-0.1.6-stability` 及其候选已删除；`reports/clean-windows-kit.json` 和 `reports/release-integrity.json` 分别保留旧材料准备与 0.1.5 r8 的记录，不能作为当前安装验收输入。待同一候选的安装器及一致性报告就绪后，按本文末尾步骤准备新材料，再执行下列测试。

新材料中的 `record-clean-windows.ps1` 用系统自带的 **64 位 Windows PowerShell** 记录各阶段的系统、文件摘要、安装项和测试数据库是否存在。安装、启动界面、检查数据保留和卸载仍由测试者操作。

## 准备测试环境

1. 仅使用现有的、授权有效且可专用于测试的实体测试机，记录 Windows 版本、构建号和 x64 架构。环境不合格时记录原因并暂停，不重装系统、还原快照或反复准备环境。不要在日常电脑或用户正式安装上执行安装、升级、卸载。
2. 环境中没有 Node.js、Java、独立数据库或项目开发工具；确认“已安装应用”以及可用命令，记录实际检查结果。应用应该只依赖安装包自带运行时。命令不在 PATH 中不能单独证明未安装。
3. 确认没有“网课助手 / CampusCourseDesktop”安装项和运行进程。发现已有应用时记录并暂停，或改用另一台现有的专用实体测试机；不卸载来历不明的安装，不结束用户进程，不还原系统。
4. 将验收目录复制到测试环境，例如 `C:\KeyuAcceptance\Materials`。测试机自行操作，宿主的日常安装和 AppData 不参与验收；不要映射宿主账号数据目录。
5. 对当前候选安装包运行以下只读命令，将输出与同目录 `SHA256SUMS.txt` 对照。两者相同只证明拿到了同一文件。

```powershell
Get-FileHash -LiteralPath 'C:\KeyuAcceptance\Materials\CampusCourseDesktop-Setup-0.1.6-x64.exe' -Algorithm SHA256
```

保持正常系统安全配置；若系统阻止运行，记录具体提示和候选摘要，不关闭安全功能来取得“通过”。本说明不要求真实网课账号、密码、扫码或验证码。

开始前在 Windows 的“激活”设置中确认系统状态。评估版可用微软文档中的[只读到期查询](https://learn.microsoft.com/en-us/windows-server/get-started/activation-slmgr-vbs-options)，它不执行激活：

```powershell
cscript.exe //NoLogo "$env:windir\System32\slmgr.vbs" /xpr
```

桌面提示许可证过期或查询显示通知模式时，先记录系统版本和许可状态，暂停安装验收。微软说明[未激活或过期的评估版可能每小时关机](https://www.microsoft.com/en-us/evalcenter/download-windows-11-enterprise)。请按官方流程处理许可，或使用已有的正常授权测试机；不要修改系统时间或关闭安全功能。报告不包含产品密钥、完整设备标识或账户信息。

## 记录安装前基线

在测试机上打开 **Windows PowerShell**，进入材料目录。先生成这次测试的 UUID，再记录空白系统。后续同一轮重装和卸载须继续使用这个 UUID、同一台测试机和同一安装目录。

```powershell
Set-Location -LiteralPath 'C:\KeyuAcceptance\Materials'
$testProfileId = [guid]::NewGuid().ToString()
$testProfileRoot = Join-Path -Path $env:TEMP -ChildPath ('CampusCourseDesktop-verification\' + $testProfileId)
$keyuRecord = @{ Scenario = 'Fresh'; ProfileId = $testProfileId; InstallDirectory = 'C:\KeyuAcceptance\Installed' }
.\record-clean-windows.ps1 @keyuRecord -Stage Baseline
```

基线若列出 `Machine mismatches`，保留该结果并暂停。例如 `registered-installation-present` 表示已发现课屿安装项，应改用另一台现有的专用实体测试机，或将结果保留为待测；不要通过卸载来历不明的安装或重置系统来清除提示。取证脚本用 [Windows 产品类型与构建号](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-operatingsystem) 区分 Windows 客户端和 Server，并用 [处理器架构](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-processor) 排除 ARM64、32 位环境。工具检测覆盖常用命令和安装项，仍需人工确认环境干净。

## 首次安装与实际启动

1. 双击当前候选 NSIS 安装包，按当前用户安装到测试专用目录，例如 `C:\KeyuAcceptance\Installed`。记录安装过程、最终目录、快捷方式和卸载项。关闭安装向导的立即启动选项，先准备独立测试会话。
2. 使用基线的 UUID 和本地启动参数打开已安装程序。普通快捷方式可单独核对启动，但它不会携带测试会话标识。

```powershell
Start-Process -FilePath 'C:\KeyuAcceptance\Installed\CampusCourseDesktop.exe' -ArgumentList ('--campus-verification-profile=' + $testProfileId) -WindowStyle Normal
```

3. 确认出现实际应用窗口，版本为 `0.1.6`，七个本地页面可打开，没有缺失 Node、Java、SQLite 原生模块或其他运行时的错误。在“AI 学习助手”核对四种协议选项，在“记录与设置 → 应用设置”核对“稳定性记录”入口。无需填写密钥或启动记录。平台未登录页面的网络错误应单独记录，不当成已通过真实平台验收。
4. 在应用“账号管理”中添加一个仅作本地测试的备注，例如“干净安装临时账号”；即使打开平台登录页，也不要登录。返回设置，改变一个普通偏好，例如“全部静音”，记录改变前后的值。不要创建学习任务、播放课程或提交平台内容。
5. 从应用自己的“完全退出应用 → 保存并退出”正常退出。确认窗口及托盘进程已退出，再执行 `Installed` 记录已安装版本、当前用户卸载项、包内容和测试数据库存在状态。

```powershell
.\record-clean-windows.ps1 @keyuRecord -Stage Installed
```

## 同版本重装

1. 确认应用已完整退出后，再运行同一个 `0.1.6` 候选安装包，安装到同一测试目录，不先卸载。
2. 使用前面保存的 UUID 再次启动程序。若重新打开了 PowerShell，请手工恢复事实表中的值，不运行 `NewGuid()`。

```powershell
$testProfileId = '在此填入之前保存的 UUID'
$testProfileRoot = Join-Path -Path $env:TEMP -ChildPath ('CampusCourseDesktop-verification\' + $testProfileId)
Start-Process -FilePath 'C:\KeyuAcceptance\Installed\CampusCourseDesktop.exe' -ArgumentList ('--campus-verification-profile=' + $testProfileId) -WindowStyle Normal
```

3. 核对实际版本、临时账号备注、设置值及卸载项。原备注和设置仍在才记录保留通过；不要以窗口出现或目录存在代替数据核对。
4. 正常保存退出，执行 `.\record-clean-windows.ps1 @keyuRecord -Stage Reinstalled`。若安装器或程序出错，记录原样结果，不强制结束进程、不删除数据库来继续测试。

## 0.1.4 → 0.1.6 跨版本升级

这一项必须在尚未安装 `0.1.6` 的干净实体测试环境中开始，避免把已装 `0.1.6` 的降级当作升级验收。不要为获得干净环境而创建虚拟机、重装系统或还原快照；如没有现成的合适实体环境，将升级验收保留为待测。

1. 从项目的 [v0.1.4 官方 Release](https://github.com/lihe-he/keyu-desktop/releases/tag/v0.1.4) 取得 `CampusCourseDesktop-Setup-0.1.4-x64.exe`，放在这次测试的材料目录。保留本轮 `SHA256SUMS.txt`；旧版摘要已经单独写入 `candidate-evidence.json`，基线会核对两份安装包。
2. 在干净环境中重新执行基线步骤，生成新的 UUID，将 `$keyuRecord` 的 `Scenario` 改为 `Upgrade`、`InstallDirectory` 改为 `C:\KeyuAcceptance\UpgradeInstalled`，执行 `Baseline` 后再安装 `0.1.4`。`0.1.4` 已支持该测试参数，不使用 `0.1.3` 或更早版本作为此流程起点。
3. 使用同样的 `--campus-verification-profile=<UUID>` 参数启动 `0.1.4`，记录实际显示的版本，添加纯测试账号备注“升级临时账号”，改变并记录普通设置，正常保存退出。执行 `.\record-clean-windows.ps1 @keyuRecord -Stage LegacyInstalled`。
4. 确认应用已退出后，运行当前 `0.1.6` 候选安装包，选同一安装目录，不先卸载旧版。
5. 复用升级测试 UUID 启动已安装程序，确认版本从 `0.1.4` 变为 `0.1.6`，临时账号备注和设置仍在。记录旧安装包、新候选各自摘要以及实际起止版本。两个版本号不同且保留检查通过，才认定本项升级通过。
6. 正常保存退出，执行 `.\record-clean-windows.ps1 @keyuRecord -Stage Upgraded`，再按下节卸载。整个流程只使用测试备注及测试临时会话，不复制日常数据库、Cookie、账号或课程。

## 卸载与测试数据保留

首次安装/重装场景与升级场景分别记录，不相互代替。

1. 完整退出测试应用，从测试环境“已安装应用”中卸载本次测试安装。确认选中的是唯一的测试安装，且其目录与事实表一致。
2. 等卸载结束，检查测试安装目录中的 `CampusCourseDesktop.exe` 已不存在，卸载注册项已消失；不能只看卸载窗口关闭。
3. 执行 `.\record-clean-windows.ps1 @keyuRecord -Stage Uninstalled`。其中 `isolatedDatabaseExists` 应为 `true`，`registrations` 应为空并且 `executableExists` 为 `false`。安装目录和测试会话目录是两处路径。
4. 如果数据被删除、卸载项残留或程序仍在，记录失败以及具体文件/窗口现象。不要删除、搬移、清理或伪造文件来让检查变成通过。
5. 保存事实记录后停止测试。不要为了清理验收状态而重置系统；不要把测试数据库或完整 AppData 放进 Git、验收材料或 Release。

## 每个系统单独填写事实记录

复制以下表格，分别保存 Windows 10 与 Windows 11 的记录。空白保持“待测”；每项填写“通过 / 失败 / 未执行”及依据，不填写账号、姓名、学校、真实课名、Cookie 或鉴权 URL。

| 基本事实 | 实际值 |
|---|---|
| 测试日期与测试者 | 待填写 |
| Windows 产品、版本、构建号、x64 | 待填写 |
| 专用实体测试机及干净环境来源 | 待填写 |
| Node / Java / 数据库 / 开发工具检查方式与结果 | 待填写 |
| 测试前无日常安装、无运行进程的确认 | 待填写 |
| 当前候选文件名与 SHA-256 | 待填写 |
| 安装目录 | 待填写 |
| 首次安装测试 UUID 与临时目录 | 待填写 |
| 升级旧包文件名与已发布 SHA-256 | 待填写 |
| 升级实际起止版本、UUID 与目录 | 待填写 |

| 验收项目 | 结果 | 事实依据或错误现象 |
|---|---|---|
| 首次当前用户安装、快捷方式、卸载项 | 待测 | 待填写 |
| 无开发环境下实际窗口启动、显示正确版本 | 待测 | 待填写 |
| 七个本地页面可用，无运行时/原生模块错误 | 待测 | 待填写 |
| 固定 UUID 下创建纯测试备注与改变普通设置 | 待测 | 待填写 |
| 正常保存退出、测试数据库存在 | 待测 | 待填写 |
| 0.1.6 同版本重装保留测试备注与设置 | 待测 | 待填写 |
| 0.1.4 → 0.1.6 升级、版本变化与测试数据保留 | 待测 | 待填写 |
| 首次安装场景卸载后 EXE / 注册项消失 | 待测 | 待填写 |
| 首次安装场景卸载后同 UUID 数据库保留 | 待测 | 待填写 |
| 升级场景卸载后 EXE / 注册项消失 | 待测 | 待填写 |
| 升级场景卸载后同 UUID 数据库保留 | 待测 | 待填写 |
| 测试期间未登录真实账号、未触碰日常安装 | 待测 | 待填写 |

附图只保留纯测试窗口、版本和错误信息。人工记录可以作为所述测试环境的证据，但不能改写为本机 `install-smoke.json` 自动通过结果，也不能证明三平台真实课程或两小时运行已通过。

交回每个系统两组 `evidence/*.json`（`Fresh` 和 `Upgrade`）及人工事实表。JSON 不写 UUID 原文、用户名、完整路径或数据库内容，报告只有机器观察，`machineMismatches` 为空仍需核对人工表。已有记录保留；若需重测，使用新材料副本和新 UUID 在干净环境重做。事实表中的 UUID 和本地路径只需留在测试机，提交反馈时可省略。

## 开发者准备验收材料

在项目根目录完成安装器构建并运行 `verify-release.cjs` 后，从刚生成的一致性报告中取得该候选的安装包路径。下例先核对报告通过且版本与工作区相同，再准备一个新材料目录；旧版报告、缺少安装器的免安装候选不能用于此流程。

```powershell
$keyuRoot = $PWD.Path
$keyuVersion = (Get-Content -LiteralPath (Join-Path $keyuRoot 'package.json') -Raw | ConvertFrom-Json).version
$keyuProofPath = Join-Path $keyuRoot 'reports/release-integrity.json'
$keyuProof = Get-Content -LiteralPath $keyuProofPath -Raw | ConvertFrom-Json
if ($keyuProof.passed -ne $true -or $keyuProof.version -ne $keyuVersion -or
    [string]::IsNullOrWhiteSpace($keyuProof.installerPath)) {
  throw '请先为本次候选构建安装器并通过 verify-release.cjs。'
}
$keyuMaterials = Join-Path $keyuRoot ('release/acceptance-' + $keyuVersion + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
& './scripts/prepare-acceptance-kit.ps1' `
  -InstallerPath (Join-Path $keyuRoot $keyuProof.installerPath) `
  -IntegrityReportPath $keyuProofPath `
  -OutputDirectory $keyuMaterials
```

省略 `-IntegrityReportPath` 时使用项目的 `reports/release-integrity.json`；若另存了候选报告，应显式传入该报告的绝对路径。准备脚本还会对照报告核对安装包及同目录候选的 `win-unpacked/resources/app.asar` 摘要和实际路径，然后复制安装包、说明、取证脚本和摘要。输入和目标均保持在本项目内；已有材料不会被覆盖。这个步骤只准备文件，机器验收从专用测试机的 `Baseline` 开始。

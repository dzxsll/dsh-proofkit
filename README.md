# dsh-proofkit · 交付有据

ProofKit（交付有据）是一个 **DSH bundle（插件包）**：安装后把 ProofKit 规则加入 **standard 预设**，选中该预设的会话自动提供

- 一段常驻系统提示规则（prompt section `proofkit`），先定义非平凡任务门槛并路由技能（`sp-proof`/`sp-debug`/`sp-tdd`/`sp-verify`），再把「验收（含动态预算与授权三态） → 探针（含命令失败分诊） → 证据（含退出码语义与字段精确匹配） → 上下文（含长日志/大输出脚本化摘要） → 变更 → 交付」的工作规则带进会话；
- 四个内置技能：`sp-proof`（完整流程 + 模板）、`sp-debug`、`sp-tdd`、`sp-verify`；
- 零第三方运行时依赖，纯 Node 内置模块；无需构建。

面向：个人另一台电脑、团队统一流程。目标是一键安装、可回滚、可升级。

## 一键安装

### 方式 A：桌面端插件页（推荐给非开发者）

1. 拷贝本目录，或把分发的 `dsh-proofkit-0.3.0.tgz` 解压成目录。
2. 打开 **Plugins（插件）→ Add plugin**，选择该目录（本地路径安装）。
3. 若界面只接受包名，先按“发布后团队统一”一节发布到 npm，再填写 `dsh-proofkit`。
4. 用 standard 预设新开一个会话，输入 `/` 应能搜索到 `sp-proof`、`sp-debug`、`sp-tdd`、`sp-verify`。

### 方式 B：CLI（由 CLI 管理的 profile，需包含 `@deepseek-ai/dsh-web-app` 预设层）

`dsh` 在部分安装里不在 PATH。Windows 桌面安装的内置 CLI 位于：

```text
<DeepSeek Harness 安装目录>\resources\runtime\cli\bin\dsh.cmd
```

在 `pwsh` 中：

```powershell
& "<DeepSeek Harness 安装目录>\resources\runtime\cli\bin\dsh.cmd" plugin --profile <profile> add "<解压后的目录绝对路径>"
```

也可以用 tarball 或 npm 包名作为 `<spec>`。**桌面端 profile 请用方式 A 安装**，让插件管理器统一维护状态与回滚。CLI 直接操作桌面 profile 会被拒绝：实测 `--profile desktop --dump-config` 报 `error: profile "desktop" is managed exclusively by the Electron application`，这不影响方式 A。

### 方式 C：发布后团队统一

在包目录执行 `npm publish --access public`（包名被占用时改成 `@你的scope/dsh-proofkit` 并同步 `package.json`），之后团队成员在插件页直接输入包名即可。内网可用私有 registry（pnpm 会读取其配置），或把 tarball/目录放进共享盘后按方式 A 安装。Git 仓库也可以作为 pnpm spec 安装（例如 `github:<org>/<repo>`），前提是机器能访问仓库。

## 验证

开发者（仓库内）：

```powershell
node --test test/*.test.js
node tools/check-package.mjs
pwsh -NoProfile -File tools/verify-matrix.ps1   # 可选：自动项 + 手工项清单
```

使用者（安装后）：

1. 新会话输入 `/`，能看到 `sp-proof`、`sp-debug`、`sp-tdd`、`sp-verify`。
2. 随便问一句“开始一个长任务前先做什么？”，回答应包含非平凡判定、首个工具调用前验收、动态预算档位与检查点、授权三态（用户主动 explore 只读、执行态不反复确认）、技能加载（sp-proof/sp-debug/sp-tdd/sp-verify）、最小探针、证据支撑 `[x]`、Todo 六项、长日志/大输出脚本化摘要、变更前备份、命令失败先分诊与退出码语义、字段精确匹配/进行中状态、最终三段式等要点。
3. 让模型“加载 sp-proof”应能读到技能正文（含流程与模板引用）。

## 卸载与回滚

- 桌面端：**Plugins → 移除 `dsh-proofkit`**。
- CLI：`dsh plugin --profile <name> remove dsh-proofkit`。
- 卸载后 standard 预设恢复为安装版原列表，常驻规则与内置技能一起消失；其他预设本来就不受影响。仓库内测试不随包分发。
- 本包**不会修改** `~/.dsh/AGENTS.md` 或 `~/.dsh/skills`。如果此前手工装过这些技能，卸载本包后旧副本仍在，且用户级技能（rank 400）会优先于内置技能（rank 600）。
- 若已把 ProofKit 精简规则粘贴进 `AGENTS.md`，可与本包共存；内容是重复的，建议二选一，项目特有约束保留在 `AGENTS.md`。

## 行为与配置

- 本包的 `cordis.patch.yml` 覆盖安装版的 `preset-standard` 行，原样复制 DSH `0.3.0-rc.2` 的 standard 插件列表并追加 `proofkit`。升级 DSH 后需对照新版 `presets/standard.patch.yml` 更新覆盖内容。
- 常驻 prompt section：名称 `proofkit`，order `10300`（位于 `personaSuffix` 10200 之后），禁用模板插值。
- 常驻 prompt 在规则前写明非平凡任务判据与技能加载路由；`sp-proof` 同步了动态预算档位（L0–L3，随新事实有限解锁）、每 5–8 步预算检查点、授权三态、长日志/大输出脚本化摘要与 路径:行号 点读；`sp-verify` 同步了触发、字段精确匹配与进行中状态语义。常驻规则与技能正文中的预算是软约束，不强制截断工具调用。
- 技能 provider：名称 `dsh-proofkit`；四个技能 `source: "bundled"`、`rank: 600`；`modelInvocable` 与 `userInvocable` 均为 `true`。
- 技能文件在包内 `assets/skills/<name>/SKILL.md`；`sp-proof` 的模板在 `assets/skills/sp-proof/templates/`。
- 可选配置 `assetRoot`：绝对目录，默认本包 `assets/`，仅用于自定义技能资产位置（测试/定制用）。
- 缺少或损坏的技能文件会被跳过并只告警一次；不会导致整个插件不可用。

## 限制与注意

- 常驻规则是“软约束”：它提升遵循率，但不能强制模型执行；技能加载触发同样依赖模型主动调用 `skill` 工具，仍是软约束；需要硬拦截时请另写 Host 插件/策略（本包不包含）。
- 技能正文与模板用于指导模型，不会自动执行；模板 `verify-matrix.ps1` 只是骨架，需要复制到项目后改路径。
- 依赖 DSH `0.3.0-rc.2` 的 `skills.registerProvider` 与 `systemPrompt.section` API；升级到 0.4.x 前需要复测并更新 `engines.dsh`。
- 已验证：单元测试 18/18、包结构静态检查 99/99；隔离 profile（bundle 列表含 `@deepseek-ai/dsh-web-app`）安装 tgz 后模块导出 `proofkit` / `dsh-proofkit`、列出 4 个技能，`--dump-config` 中 `preset-standard` 出现 `proofkit` 行，卸载后依赖、bundle 与配置行均消失；desktop profile 经插件管理器安装后 bundle 状态为 enabled/applied，旧包已移除，profile 记录 `dsh-proofkit` 的 link 依赖与 bundle 项。以上验证来自 0.2.0 的安装/卸载与 0.3.0 的单元/静态检查；0.3.0 未重新走桌面安装/卸载 UI。
- **未验证**：桌面端 `/` 菜单的 UI 点击体验、新桌面会话中常驻规则与四个技能的实际展示、卸载后的 UI 状态、跨电脑安装结果、新增触发/技能路由/字段精确匹配规则与“命令失败先分诊”规则在真实会话中的减错效果、动态预算档位与检查点/授权三态/长日志脚本化规则在真实会话中的遵循情况（需启用 ProofKit 后的新日志对比）；升级 DSH 或换环境后请按“验证”一节人工确认。
- 本包的 `preset-standard` 覆盖依赖 `@deepseek-ai/dsh-web-app` 提供的预设行；实测裸 CLI 最小 profile（仅 `@deepseek-ai/dsh-base`）会告警 `patch: entry "preset-standard" not found`。桌面端和网页端默认包含该预设。
- 若与 `dsh-skill-mcp-panel` 等其他技能面板/技能提供者共存，名称相同的技能遵循 registry 的最近层与 rank 规则；本包不覆盖用户级同名技能。

# dsh-proofkit 验证矩阵
# 自动项：退出码与输出为证；手工项只列出“未实测”步骤，退出码不代表手工项通过。
# 用法：pwsh -NoProfile -File tools/verify-matrix.ps1 [-SkipAuto]

param([switch]$SkipAuto)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$auto = @(
    @{ Id = 'A1'; Task = '包结构'; Name = 'check-package'; NodeArgs = @('tools/check-package.mjs') }
    @{ Id = 'A2'; Task = '插件逻辑'; Name = 'unit-tests'; NodeArgs = @('--test', 'test/*.test.js') }
)

$manual = @(
    @{ Id = 'M1'; Task = '安装后可见性'; Step = '桌面端安装后新开会话，输入 / 搜索 sp-proof、sp-debug、sp-tdd、sp-verify'; Expected = '4 个技能可见且可加载' }
    @{ Id = 'M2'; Task = '常驻规则'; Step = '新会话发送“开始一个长任务前先做什么？”'; Expected = '回答包含非平凡判定、四类任务与完成标准、首个工具调用前验收、会话切换与交接包、输入兜底、动态预算档位与检查点、授权三态（用户主动 explore 保持只读）、技能加载（sp-proof/sp-debug/sp-tdd/sp-verify）、最小探针、证据支撑勾选、Todo 六项、长日志脚本化摘要、变更前备份、命令失败先分诊与退出码语义、字段精确匹配/进行中状态、三段式汇报' }
    @{ Id = 'M3'; Task = '卸载回滚'; Step = '移除 dsh-proofkit 后新开会话输入 /'; Expected = '4 个内置技能与常驻规则消失，profile 无残留' }
)

$failed = $false
Push-Location -LiteralPath $root
try {
    foreach ($check in $auto) {
        if ($SkipAuto) {
            "[SKIP] $($check.Id) [$($check.Name)] task=$($check.Task)"
            continue
        }
        "[RUN ] $($check.Id) [$($check.Name)] task=$($check.Task)"
        $nodeArgs = $check.NodeArgs
        & node @nodeArgs
        $code = $LASTEXITCODE
        if ($code -ne 0) {
            "[FAIL] $($check.Id) exit=$code"
            $failed = $true
        } else {
            "[PASS] $($check.Id)"
        }
    }
    foreach ($item in $manual) {
        "[TODO] $($item.Id) task=$($item.Task) step=$($item.Step) expected=$($item.Expected) — 未实测，需人工证据"
    }
} finally {
    Pop-Location
}

if ($failed) { exit 1 }
"自动项已完成；手工项未验证。手工项不能由本脚本的退出码记为通过。"

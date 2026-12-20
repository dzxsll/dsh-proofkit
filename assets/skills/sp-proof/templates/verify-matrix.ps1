# 验证矩阵骨架：复制到项目 tools/verify-matrix.ps1 后按需修改。
# 自动项由退出码与输出证明；手工项只打印“待验证”，不要用本脚本的退出码代替手工验证。
# 用法：pwsh -NoProfile -File tools/verify-matrix.ps1 [-SkipAuto]

param([switch]$SkipAuto)

$ErrorActionPreference = 'Stop'

# 在项目根运行：把下面的路径改成实际的项目根或脚本探测逻辑。
$projectRoot = Split-Path -Parent $PSScriptRoot

$checks = @(
    @{ Id = 'auto-1'; Task = '1.1'; Run = { node --test test/*.test.js } }
    @{ Id = 'auto-2'; Task = '1.2'; Run = { node tools/check-package.mjs } }
)

$manual = @(
    @{ Id = 'manual-1'; Task = '3.4'; Step = '打开目标界面，执行关键点击流程'; Expected = '符合验收场景' }
)

$failed = $false
Push-Location -LiteralPath $projectRoot
try {
    foreach ($check in $checks) {
        if ($SkipAuto) {
            "[SKIP] $($check.Id) task=$($check.Task)"
            continue
        }
        "[RUN ] $($check.Id) task=$($check.Task)"
        $global:LASTEXITCODE = 0
        & $check.Run
        if ($LASTEXITCODE -ne 0) {
            "[FAIL] $($check.Id) exit=$LASTEXITCODE"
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
"自动项已完成；手工项未验证。"
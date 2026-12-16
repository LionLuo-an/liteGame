$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Write-Info([string]$Message) { Write-Host "[信息] $Message" }
function Write-Warn([string]$Message) { Write-Host "[警告] $Message" }
function Write-Err([string]$Message) { Write-Host "[错误] $Message" }

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
$manifestFile = Join-Path $projectRoot 'lite.game\manifest'
$fnpack = Join-Path $projectRoot 'lite.game\fnpack.exe'

try {
    if (-not (Test-Path -LiteralPath $fnpack)) {
        Write-Err '请将 fnpack.exe 放入 lite.game 目录。'
        exit 1
    }

    Write-Host '========================================'
    Write-Host '         轻游戏 一键打包工具'
    Write-Host '========================================'
    Write-Host ''

    Write-Host '[1] x86 (默认)'
    Write-Host '[2] arm'
    Write-Host ''
    $platformInput = Read-Host '请输入 1 或 2 (直接回车默认为 x86)'
    $targetPlatform = if ($platformInput -eq '2') { 'arm' } else { 'x86' }
    Write-Host ''
    Write-Info "最终打包平台将使用: $targetPlatform"
    Write-Host ''

    Write-Info '更新 manifest platform 字段...'
    $manifestText = [System.IO.File]::ReadAllText($manifestFile, [System.Text.UTF8Encoding]::new($false))
    $manifestText = [regex]::Replace($manifestText, '(?m)^platform=.*', "platform=$targetPlatform")
    [System.IO.File]::WriteAllText($manifestFile, $manifestText, [System.Text.UTF8Encoding]::new($false))
    Write-Info "manifest platform 字段已更新为 $targetPlatform"
    Write-Host ''

    $currentVersion = '1.0.0'
    if ($manifestText -match '(?m)^version=([^\r\n]+)') { $currentVersion = $Matches[1].Trim() }
    if ([string]::IsNullOrWhiteSpace($currentVersion)) {
        Write-Warn '无法从 manifest 读取当前版本号，使用默认值 1.0.0'
        $currentVersion = '1.0.0'
    }
    Write-Info "当前版本: $currentVersion"
    Write-Host ''
    $newVersion = Read-Host "请输入新版本号 (直接回车保持 $currentVersion)"
    if ([string]::IsNullOrWhiteSpace($newVersion)) { $newVersion = $currentVersion }
    Write-Host ''
    Write-Info "将使用版本号: $newVersion"
    Write-Host ''

    Write-Host '[1] 完整兼容版（默认，全部核心可切换 WebGL2）'
    Write-Host '[2] 精简版（保留全部平台，仅 NDS、N64、PS1 可切换 WebGL2）'
    $modeInput = Read-Host '请选择打包模式 1 或 2'
    $fpkMode = if ($modeInput -eq '2') { 'lite' } else { 'full' }
    Write-Info "打包模式: $fpkMode"
    Write-Host ''

    Write-Info '更新 manifest 版本号...'
    $manifestText = [System.IO.File]::ReadAllText($manifestFile, [System.Text.UTF8Encoding]::new($false))
    $manifestText = [regex]::Replace($manifestText, '(?m)^version=.*', "version=$newVersion")
    [System.IO.File]::WriteAllText($manifestFile, $manifestText, [System.Text.UTF8Encoding]::new($false))
    Write-Info "manifest 版本号已更新为 $newVersion"
    Write-Host ''

    $packageJson = Join-Path $projectRoot 'frontend\package.json'
    if (Test-Path -LiteralPath $packageJson) {
        Write-Info '同步更新 frontend/package.json 版本号...'
        $pkg = Get-Content -LiteralPath $packageJson -Raw -Encoding UTF8 | ConvertFrom-Json
        $pkg.version = $newVersion
        $pkgText = $pkg | ConvertTo-Json -Depth 10
        [System.IO.File]::WriteAllText($packageJson, $pkgText, [System.Text.UTF8Encoding]::new($false))
    }

    $routerFile = Join-Path $projectRoot 'server\internal\api\router.go'
    if (Test-Path -LiteralPath $routerFile) {
        Write-Info '同步更新后端 Go 代码版本号...'
        $routerText = [System.IO.File]::ReadAllText($routerFile, [System.Text.UTF8Encoding]::new($false))
        $routerText = [regex]::Replace($routerText, '"version": "[^"]*"', '"version": "' + $newVersion + '"')
        [System.IO.File]::WriteAllText($routerFile, $routerText, [System.Text.UTF8Encoding]::new($false))
    }

    $androidScript = Join-Path $projectRoot 'scripts\update_android_version.ps1'
    $androidGradle = Join-Path $projectRoot 'frontend\android\app\build.gradle'
    if (Test-Path -LiteralPath $androidGradle) {
        Write-Info '同步更新 Android build.gradle 版本号...'
        & powershell -NoProfile -ExecutionPolicy Bypass -File $androidScript -NewVersion $newVersion
        if ($LASTEXITCODE -ne 0) { throw '更新 Android 版本号失败。' }
    }
    Write-Host ''

    Write-Info '步骤 1: 检查前端依赖...'
    $frontendDir = Join-Path $projectRoot 'frontend'
    if (Test-Path -LiteralPath (Join-Path $frontendDir 'package.json')) {
        if (Test-Path -LiteralPath (Join-Path $frontendDir 'node_modules')) {
            Write-Info '前端依赖已存在。跳过安装。'
        } else {
            Write-Info '正在安装前端依赖...'
            Push-Location -LiteralPath $frontendDir
            try { & npm.cmd install } finally { Pop-Location }
            if ($LASTEXITCODE -ne 0) { throw '前端依赖安装失败。' }
        }
    } else {
        Write-Warn '未找到 frontend/package.json。'
    }

    Write-Info '步骤 2: 执行构建脚本...'
    $buildScript = Join-Path $projectRoot 'scripts\build.js'
    if (-not (Test-Path -LiteralPath $buildScript)) { throw '未找到 scripts\build.js！' }
    $env:TARGET_PLATFORM = $targetPlatform
    & node $buildScript
    if ($LASTEXITCODE -ne 0) { throw '构建脚本执行失败。' }

    Write-Info '步骤 3: 导入开发者证书用于签名...'
    $parentDir = Split-Path -Parent $projectRoot
    $keyFile = Join-Path $parentDir 'developer.key'
    $crtFile = Join-Path $parentDir 'developer.crt'
    $certStore = Join-Path $env:APPDATA 'fnpack\certificates'
    $storedKey = Join-Path $certStore 'developer.key'
    $storedCrt = Join-Path $certStore 'developer.crt'
    $certReady = $false
    if ((Test-Path -LiteralPath $keyFile) -and (Test-Path -LiteralPath $crtFile) -and
        (Test-Path -LiteralPath $storedKey) -and (Test-Path -LiteralPath $storedCrt)) {
        try {
            $sameKey = (Get-FileHash -LiteralPath $keyFile -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $storedKey -Algorithm SHA256).Hash
            $sameCrt = (Get-FileHash -LiteralPath $crtFile -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $storedCrt -Algorithm SHA256).Hash
            $certReady = $sameKey -and $sameCrt
        } catch { $certReady = $false }
    }
    if ($certReady) {
        Write-Info '开发者证书已是最新，跳过重复导入。'
    } else {
        & $fnpack 'cert' 'import' '-key' $keyFile '-crt' $crtFile
        if ($LASTEXITCODE -ne 0) { throw '开发者证书导入失败，终止打包。' }
    }

    Write-Info '步骤 4: 使用临时目录打包...'
    & node (Join-Path $projectRoot 'scripts\fpk.js') $fpkMode
    if ($LASTEXITCODE -ne 0) { throw '打包失败，请查看上方详细信息。' }

    Write-Host '[成功] 打包完成！'
    exit 0
} catch {
    $message = $_.Exception.Message
    Write-Err $message
    try {
        $log = Join-Path $projectRoot 'pack-error.log'
        $detail = "时间: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`r`n错误: $message`r`n$($_.ScriptStackTrace)"
        [System.IO.File]::WriteAllText($log, $detail, [System.Text.UTF8Encoding]::new($false))
        Write-Host "错误日志: $log"
    } catch {}
    exit 1
}

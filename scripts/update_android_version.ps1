param (
    [string]$NewVersion = "",
    [int]$NewCode = 0
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
$GradlePath = Join-Path $RootDir "frontend\android\app\build.gradle"
$PackageJsonPath = Join-Path $RootDir "frontend\package.json"
$ManifestPath = Join-Path $RootDir "lite.game\manifest"

if (-not (Test-Path $GradlePath)) {
    Write-Host "[WARN] Android build.gradle not found, skip." -ForegroundColor Yellow
    exit 0
}

$gradleContent = Get-Content $GradlePath -Raw -Encoding UTF8
$currentCodeMatch = [regex]::Match($gradleContent, 'versionCode\s+(\d+)')
$currentNameMatch = [regex]::Match($gradleContent, 'versionName\s+"([^"]+)"')

$currentCode = if ($currentCodeMatch.Success) { [int]$currentCodeMatch.Groups[1].Value } else { 1 }
$currentName = if ($currentNameMatch.Success) { $currentNameMatch.Groups[1].Value } else { "1.0.0" }

$isInteractive = [string]::IsNullOrWhiteSpace($NewVersion)

if ($isInteractive) {
    Write-Host "==================================================" -ForegroundColor Cyan
    Write-Host "      LiteGame Android Version Updater" -ForegroundColor Cyan
    Write-Host "==================================================" -ForegroundColor Cyan
    Write-Host "Current Android Version: $currentName (versionCode: $currentCode)" -ForegroundColor Yellow

    $inputVersion = Read-Host "Enter new version (Press Enter to keep $currentName)"
    if (-not [string]::IsNullOrWhiteSpace($inputVersion)) {
        $NewVersion = $inputVersion.Trim()
    } else {
        $NewVersion = $currentName
    }
}

if ($NewCode -le 0) {
    $vParts = $NewVersion.Split('.')
    $p0 = if ($vParts.Length -gt 0) { [int]$vParts[0] } else { 1 }
    $p1 = if ($vParts.Length -gt 1) { [int]$vParts[1] } else { 0 }
    $p2 = if ($vParts.Length -gt 2) { [int]$vParts[2] } else { 0 }
    $suggestedCode = $p0 * 10000 + $p1 * 100 + $p2
    if ($suggestedCode -le $currentCode) {
        $suggestedCode = $currentCode + 1
    }

    if ($isInteractive) {
        $inputCode = Read-Host "Enter new versionCode (Press Enter for $suggestedCode)"
        if (-not [string]::IsNullOrWhiteSpace($inputCode) -and [int]::TryParse($inputCode, [ref]$suggestedCode)) {
            $NewCode = $suggestedCode
        } else {
            $NewCode = $suggestedCode
        }
    } else {
        $NewCode = $suggestedCode
    }
}

Write-Host "[Sync] Updating Android to $NewVersion (versionCode: $NewCode)..." -ForegroundColor Cyan

# 1. Update build.gradle (Must save as UTF-8 WITHOUT BOM for Groovy/Gradle parser)
$gradleContent = [regex]::Replace($gradleContent, 'versionCode\s+\d+', "versionCode $NewCode")
$gradleContent = [regex]::Replace($gradleContent, 'versionName\s+"[^"]+"', ('versionName "' + $NewVersion + '"'))
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($GradlePath, $gradleContent, $utf8NoBom)
Write-Host "[Sync] build.gradle updated successfully" -ForegroundColor Green

# 2. Update frontend package.json
if (Test-Path $PackageJsonPath) {
    $pkg = Get-Content $PackageJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $pkg.version = $NewVersion
    $newJson = $pkg | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($PackageJsonPath, ($newJson + "`n"), [System.Text.Encoding]::UTF8)
    Write-Host "[Sync] frontend/package.json updated successfully" -ForegroundColor Green
}

# 3. Update manifest if needed
if (Test-Path $ManifestPath) {
    $manifestContent = Get-Content $ManifestPath -Raw -Encoding UTF8
    $manifestContent = [regex]::Replace($manifestContent, '(?m)^version=.*$', ('version=' + $NewVersion))
    [System.IO.File]::WriteAllText($ManifestPath, $manifestContent, [System.Text.Encoding]::UTF8)
    Write-Host "[Sync] lite.game/manifest updated successfully" -ForegroundColor Green
}

Write-Host "[Sync] Android version updated to $NewVersion!" -ForegroundColor Green

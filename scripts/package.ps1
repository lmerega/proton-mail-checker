$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$manifest = Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'manifest.json') | ConvertFrom-Json
$artifactDir = Join-Path $projectRoot 'artifacts'
$stageDir = Join-Path $artifactDir '.chrome-stage'
$zipPath = Join-Path $artifactDir ("libremail-for-proton-{0}-chrome.zip" -f $manifest.version)

New-Item -ItemType Directory -Force -Path $artifactDir | Out-Null
$resolvedArtifacts = (Resolve-Path -LiteralPath $artifactDir).Path
if (-not $stageDir.StartsWith($resolvedArtifacts + [IO.Path]::DirectorySeparatorChar,
  [StringComparison]::OrdinalIgnoreCase)) {
  throw "Unsafe staging path: $stageDir"
}

if (Test-Path -LiteralPath $stageDir) {
  Remove-Item -LiteralPath $stageDir -Recurse -Force
}
New-Item -ItemType Directory -Path $stageDir | Out-Null

$runtimeDirs = @('background','captcha','fido2','icons','lib','offscreen','options','popup','preview')
$rootFiles = @('manifest.json','service_worker.js','LICENSE','NOTICE.md','README.md')

foreach ($dir in $runtimeDirs) {
  Copy-Item -LiteralPath (Join-Path $projectRoot $dir) -Destination $stageDir -Recurse
}
foreach ($file in $rootFiles) {
  Copy-Item -LiteralPath (Join-Path $projectRoot $file) -Destination $stageDir
}

# Development-only source maps are not needed by Chrome and needlessly expose
# build internals in the Web Store package.
Get-ChildItem -LiteralPath $stageDir -Recurse -File -Filter '*.map' |
  Remove-Item -Force

if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
Compress-Archive -Path (Join-Path $stageDir '*') -DestinationPath $zipPath -CompressionLevel Optimal
Remove-Item -LiteralPath $stageDir -Recurse -Force

Write-Output $zipPath

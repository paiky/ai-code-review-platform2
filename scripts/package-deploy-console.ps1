[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$output = Join-Path $repo '.local\docker-deploy'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$npm = (Get-Command npm.cmd -CommandType Application | Select-Object -First 1).Source
$nodeVersion = & $node -p 'process.version'
$arch = & $node -p 'process.arch'
if ($nodeVersion -notmatch '^v\d+\.\d+\.\d+$' -or $arch -notin 'x64','arm64','ia32') {
  throw 'Could not identify the Windows Node.js runtime.'
}

New-Item -ItemType Directory -Force -Path $output | Out-Null
$stage = Join-Path $output ('console-build-' + [guid]::NewGuid().ToString('N'))
$archive = Join-Path $output "deploy-console-win-$arch.zip"
$runtime = Join-Path $stage 'runtime'
$deploy = Join-Path $stage 'deploy'
$scripts = Join-Path $stage 'scripts'
$tempZip = "$stage.zip"
try {
  New-Item -ItemType Directory -Path $runtime,$deploy,$scripts | Out-Null
  Copy-Item -LiteralPath $node -Destination (Join-Path $runtime 'node.exe')
  $license = Join-Path (Split-Path -Parent $node) 'LICENSE'
  if (Test-Path -LiteralPath $license -PathType Leaf) {
    Copy-Item -LiteralPath $license -Destination (Join-Path $runtime 'LICENSE')
  } else {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 -Uri "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile (Join-Path $runtime 'LICENSE')
  }
  # ssh2 supports its pure JS implementation; the receiving PC needs no C++ toolchain.
  & $npm install --prefix $runtime --prefer-offline --omit=optional --ignore-scripts --no-save --no-package-lock --no-audit --no-fund ssh2@1.17.0
  if ($LASTEXITCODE) { throw 'Could not prepare ssh2 for distribution.' }
  $ssh2Tests = Join-Path $runtime 'node_modules\ssh2\test'
  if (Test-Path -LiteralPath $ssh2Tests -PathType Container) {
    Remove-Item -LiteralPath $ssh2Tests -Recurse -Force
  }
  Push-Location -LiteralPath $runtime
  try {
    & (Join-Path $runtime 'node.exe') -e "const ssh = require('./node_modules/ssh2'); if (typeof ssh.Client !== 'function' || require('./node_modules/ssh2/package.json').version !== '1.17.0') process.exit(1)"
    if ($LASTEXITCODE) { throw 'The packaged runtime could not load ssh2.' }
  } finally { Pop-Location }

  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'deploy-console.ps1') -Destination $scripts
  foreach ($name in 'deploy-console.xaml','deploy-console.cjs','console-runtime.py','remote-deploy-client.cjs') {
    Copy-Item -LiteralPath (Join-Path $repo "deploy\$name") -Destination $deploy
  }
  $launcher = @(
    '@echo off'
    '"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0scripts\deploy-console.ps1"'
    'if errorlevel 1 pause'
  )
  [IO.File]::WriteAllLines((Join-Path $stage 'Start-Deploy.cmd'), $launcher, [Text.Encoding]::ASCII)
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory($stage, $tempZip)
  if ([IO.File]::Exists($archive)) {
    [IO.File]::Replace($tempZip, $archive, [NullString]::Value)
  } else { [IO.File]::Move($tempZip, $archive) }
  Write-Host "Created $archive (Node.js $nodeVersion, ssh2 1.17.0)"
} finally {
  if (Test-Path -LiteralPath $stage) {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $resolved) -eq (Resolve-Path -LiteralPath $output).Path -and
        (Split-Path -Leaf $resolved) -match '^console-build-[a-f0-9]{32}$') {
      Remove-Item -LiteralPath $resolved -Recurse -Force
    }
  }
  if (Test-Path -LiteralPath $tempZip) { Remove-Item -LiteralPath $tempZip -Force }
}

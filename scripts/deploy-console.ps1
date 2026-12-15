[CmdletBinding()]
param([string]$ProjectRoot)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
$toolRoot = Split-Path -Parent $PSScriptRoot
$deploy = Join-Path $toolRoot 'deploy'
$portableNode = Join-Path $toolRoot 'runtime\node.exe'
$repo = if ($ProjectRoot) { (Resolve-Path -LiteralPath $ProjectRoot).Path } else { $toolRoot }
if (!$ProjectRoot -and !(Test-Path -LiteralPath (Join-Path $repo 'scripts\package-docker-deploy.ps1'))) {
  Add-Type -AssemblyName System.Windows.Forms
  $folder = New-Object System.Windows.Forms.FolderBrowserDialog
  try {
    $folder.Description = '选择要打包部署的审查平台源码根目录'
    $folder.ShowNewFolderButton = $false
    if ($folder.ShowDialog() -ne 'OK') { return }
    $repo = $folder.SelectedPath
  } finally { $folder.Dispose() }
}
if (!(Test-Path -LiteralPath (Join-Path $repo 'scripts\package-docker-deploy.ps1') -PathType Leaf)) {
  throw "请选择含有 scripts\package-docker-deploy.ps1 的项目根目录：$repo"
}
$store = Join-Path $repo '.local\docker-deploy'
$defaultSsh2 = if (Test-Path -LiteralPath $portableNode) {
  Join-Path $toolRoot 'runtime\node_modules\ssh2'
} else { Join-Path $store 'ssh\node_modules\ssh2' }
$profilePath = Join-Path $store 'console-profile.json'
[xml]$layout = Get-Content -Raw -Encoding UTF8 (Join-Path $deploy 'deploy-console.xaml')
$window = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $layout))
$ui = @{}
foreach ($element in $layout.SelectNodes('//*[@Name]')) {
  $ui[$element.Name] = $window.FindName($element.Name)
}
$profileKeys = 'Server','Port','User','Workers','DeployRoot','PrivateKeyPath','HostKeyFingerprint','Ssh2ModulePath'
$local = Join-Path $repo 'scripts\deploy-remote.local.ps1'
if (Test-Path -LiteralPath $local) {
  # Read saved literal settings without invoking the local deployment script.
  $ast = [Management.Automation.Language.Parser]::ParseFile($local, [ref]$null, [ref]$null)
  $assignment = $ast.Find({param($n) $n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$DeployParameters'}, $true)
  if ($assignment) {
    $table = $assignment.Right.Find({param($n) $n -is [Management.Automation.Language.HashtableAst]}, $true)
    if ($table) {
      foreach ($pair in $table.KeyValuePairs) {
        try {
          $key = $pair.Item1.SafeGetValue()
          if ($key -in $profileKeys) { $ui[$key].Text = [string]$pair.Item2.PipelineElements[0].Expression.SafeGetValue() }
        } catch { continue }
      }
    }
  }
}
$localSsh2Path = $ui.Ssh2ModulePath.Text
if (Test-Path -LiteralPath $profilePath) {
  try {
    $saved = Get-Content -Raw -Encoding UTF8 $profilePath | ConvertFrom-Json
    foreach ($key in $profileKeys) {
      if ($key -eq 'Ssh2ModulePath' -and [string]::IsNullOrWhiteSpace($saved.$key)) { continue }
      if ($null -ne $saved.$key) { $ui[$key].Text = [string]$saved.$key }
    }
  } catch { $ui.Status.Text = '上次部署配置读取失败，请核对表单。' }
}
$savedSsh2Paths = @($ui.Ssh2ModulePath.Text, $localSsh2Path)
if ((Test-Path -LiteralPath $defaultSsh2 -PathType Container) -and
    (!$saved.Ssh2ModulePath -or !(Test-Path -LiteralPath $saved.Ssh2ModulePath -PathType Container))) {
  $ui.Ssh2ModulePath.Clear()
}
$window.Title += "  ·  $repo"
$updateRuntime = { $ui.Runtime.Text = '运行目录  ' + $ui.DeployRoot.Text.TrimEnd('/') + '/runtime' }
& $updateRuntime
$ui.DeployRoot.Add_TextChanged($updateRuntime)
$ui.Fresh.Add_Checked({ $ui.Install.Visibility = 'Visible' })
$ui.Fresh.Add_Unchecked({ $ui.Install.Visibility = 'Collapsed' })
$ui.BuiltinMysql.Add_Checked({ $ui.ExternalDatabase.Visibility = 'Collapsed' })
$ui.BuiltinMysql.Add_Unchecked({ $ui.ExternalDatabase.Visibility = 'Visible' })
$ui.Browse.Add_Click({
  $picker = New-Object Microsoft.Win32.OpenFileDialog
  if ($picker.ShowDialog($window)) { $ui.PrivateKeyPath.Text = $picker.FileName }
})
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(120)
$script:jobState = $null

function Set-Busy([bool]$busy) {
  $ui.Check.IsEnabled = !$busy
  $ui.Deploy.IsEnabled = !$busy
  $ui.Fields.IsEnabled = !$busy
}

function Start-ConsoleAction([string]$action) {
  try {
    $p = @{}
    foreach ($key in $profileKeys) { $p[$key] = $ui[$key].Text.Trim() }
    foreach ($key in 'Server','User','DeployRoot','PrivateKeyPath','HostKeyFingerprint') {
      if (!$p[$key]) { $ui[$key].Focus() | Out-Null; throw "请填写 $key" }
    }
    $p.Port = [int]$p.Port
    $p.Workers = [int]$p.Workers
    if (!$p.Ssh2ModulePath -and !(Test-Path -LiteralPath $defaultSsh2 -PathType Container)) {
      $p.Ssh2ModulePath = $savedSsh2Paths | Where-Object {
        $_ -and (Test-Path -LiteralPath $_ -PathType Container)
      } | Select-Object -First 1
    }
    $profile = $p.Clone()
    $p.ProjectRoot = $repo
    $p.SourceRoot = $ui.SourceRoot.Text.Trim()
    $p.Fresh = $ui.Fresh.IsChecked -eq $true
    $p.BuiltinMysql = $p.Fresh -and $ui.BuiltinMysql.IsChecked -eq $true
    $p.DatabaseUrl = if ($p.Fresh -and -not $p.BuiltinMysql) { $ui.Database.Password } else { '' }
    $p.PublicUrl = $ui.PublicUrl.Text.Trim()
    $p.PublicPort = if ($p.Fresh) { [int]$ui.PublicPort.Text } else { 8090 }
    $p.Action = $action
    $node = if (Test-Path -LiteralPath $portableNode -PathType Leaf) { $portableNode }
      else { (Get-Command node -CommandType Application | Select-Object -First 1).Source }
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $node
    $psi.Arguments = '"' + (Join-Path $deploy 'deploy-console.cjs') + '"'
    $psi.WorkingDirectory = $repo
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
    $logs = New-Item -ItemType Directory -Force -Path (Join-Path $store 'logs')
    $file = Join-Path $logs.FullName ('console-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + "-$PID.log")
    $process = [Diagnostics.Process]::Start($psi)
    $json = [regex]::Replace(($p | ConvertTo-Json -Compress), '[^\x00-\x7f]', {param($m) '\u{0:x4}' -f [int][char]$m.Value})
    $process.StandardInput.WriteLine($json)
    $process.StandardInput.Close()
    $script:jobState = @{ Process=$process; Reads=@{}; File=$file; Action=$action; Profile=$profile }
    foreach ($stream in 'StandardOutput','StandardError') {
      $jobState.Reads[$stream] = $process.$stream.ReadLineAsync()
    }
    $ui.Log.Clear()
    $ui.LogPath.Text = "日志  $file"
    $ui.Status.Text = '进行中'
    Set-Busy $true
    $timer.Start()
  } catch { $ui.Status.Text = $_.Exception.Message }
}

$timer.Add_Tick({
  $state = $script:jobState
  foreach ($stream in @($state.Reads.Keys)) {
    $reader = $state.Process.$stream
    $lines = New-Object 'System.Collections.Generic.List[string]'
    while ($state.Reads[$stream].IsCompleted -and $lines.Count -lt 120) {
      $line = $state.Reads[$stream].GetAwaiter().GetResult()
      if ($null -eq $line) { $state.Reads.Remove($stream); break }
      $lines.Add($line)
      $state.Reads[$stream] = $reader.ReadLineAsync()
    }
    if ($lines.Count) {
      [IO.File]::AppendAllLines($state.File, $lines)
      $ui.Log.AppendText(($lines -join [Environment]::NewLine) + [Environment]::NewLine)
      if ($ui.Log.Text.Length -gt 100000) { $ui.Log.Text = $ui.Log.Text.Substring(50000) }
      $ui.Log.ScrollToEnd()
    }
  }
  if (!$state.Reads.Count -and $state.Process.HasExited) {
    $timer.Stop()
    $ok = $state.Process.ExitCode -eq 0
    $ui.Status.Text = if (!$ok) { '操作失败，请查看检测或部署日志' } elseif ($state.Action -eq 'check') { '检测完成' } else { '部署完成' }
    if ($ok -and $state.Action -eq 'deploy') {
      try { $state.Profile | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath $profilePath }
      catch { $ui.Status.Text = '部署完成，本机配置保存失败' }
    }
    $state.Process.Dispose()
    $script:jobState = $null
    Set-Busy $false
  }
})
$ui.Check.Add_Click({ Start-ConsoleAction 'check' })
$ui.Deploy.Add_Click({ Start-ConsoleAction 'deploy' })
$window.Add_Closing({ param($sender,$eventArgs)
  if ($script:jobState) { $eventArgs.Cancel = $true; $ui.Status.Text = '请等待当前操作结束后关闭窗口' }
})
$null = $window.ShowDialog()

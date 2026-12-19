[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$output = [IO.Path]::GetFullPath($OutputDirectory).TrimEnd('\')
$electron = Join-Path $repo 'node_modules\electron\dist'
$exe = Join-Path $electron 'electron.exe'
if ($output -notmatch '^[a-z]:\\' -or (Test-Path -LiteralPath $output)) { throw 'Use a new, local Windows staging directory.' }
# Derive the packaged runtime architecture rather than assuming it matches the PowerShell process.
$file = [IO.File]::OpenRead($exe)
$pe = [IO.BinaryReader]::new($file)
try {
  $file.Position = 60
  $file.Position = $pe.ReadInt32()
  if ($pe.ReadUInt32() -ne 17744) { throw 'Electron runtime is not a Windows executable.' }
  $cpu = switch ($pe.ReadUInt16()) {
    332 { 'ia32' }
    34404 { 'x64' }
    43620 { 'arm64' }
    default { throw 'Unsupported Electron Windows architecture.' }
  }
} finally { $pe.Dispose() }
$deps = @{ 'zod'='zod'; 'ws'='ws'; 'koffi'='koffi'; "@koromix\koffi-win32-$cpu"="@koromix\koffi-win32-$cpu" }
foreach ($required in ('dist\main\index.cjs', 'dist\preload\index.cjs', 'dist\renderer\index.html', 'dist\renderer\assets')) {
  if (!(Test-Path -LiteralPath (Join-Path $repo $required))) { throw 'Build Minima before staging: npm ci; npm run build.' }
}
foreach ($dependency in $deps.Keys) {
  if (!(Test-Path -LiteralPath (Join-Path $repo "node_modules\$dependency") -PathType Container)) { throw "Missing runtime dependency: $dependency" }
}
$runtime = Join-Path $output 'resources\app'
[void][IO.Directory]::CreateDirectory($runtime)
# Copy only this Electron distribution's runtime artifacts, never a checkout or user profile.
Copy-Item -LiteralPath $exe -Destination (Join-Path $output 'Minima.exe')
foreach ($asset in (Get-ChildItem -LiteralPath $electron -File | Where-Object {
  $_.Extension -in '.dll','.pak','.bin','.dat','.json' -or $_.Name -in 'LICENSE','LICENSES.chromium.html','version'
})) { Copy-Item -LiteralPath $asset.FullName -Destination $output }
Copy-Item -LiteralPath (Join-Path $electron 'locales') -Destination $output -Recurse
[void][IO.Directory]::CreateDirectory((Join-Path $runtime 'dist'))
foreach($target in ('main','preload','renderer')) {
  Copy-Item -LiteralPath (Join-Path $repo "dist\$target") -Destination (Join-Path $runtime "dist\$target") -Recurse
}
foreach ($dependency in $deps.Keys) {
  $target = Join-Path $runtime "node_modules\$dependency"
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
  Copy-Item -LiteralPath (Join-Path $repo "node_modules\$dependency") -Destination $target -Recurse
}
$project = Get-Content -LiteralPath (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json
$manifest = @{name='minima-board';productName='Minima Board';version=$project.version;private=$true;type='module';main='dist/main/index.cjs'}
[IO.File]::WriteAllText((Join-Path $runtime 'package.json'), ($manifest | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
& (Join-Path $PSScriptRoot 'Build-FocusHost.ps1') -OutputFile (Join-Path $output 'resources\native-host\MinimaFocusHost.exe')

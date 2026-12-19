[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputFile)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$compilerRoot = if ([Environment]::Is64BitOperatingSystem) {'Framework64'} else {'Framework'}
$compiler = Join-Path $env:WINDIR "Microsoft.NET\$compilerRoot\v4.0.30319\csc.exe"
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) { throw '.NET Framework 4 compiler not found.' }
$target = [IO.Path]::GetFullPath($OutputFile)
if (!$target.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase)) { throw 'Output must be an executable path.' }
[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
& $compiler '/nologo' '/target:exe' '/platform:anycpu' '/optimize+' '/reference:System.Web.Extensions.dll' "/out:$target" (Join-Path $PSScriptRoot 'MinimaFocusHost.cs')
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $target -PathType Leaf)) { throw 'Native messaging host build failed.' }

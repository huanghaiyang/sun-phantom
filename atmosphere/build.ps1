# 大气引擎构建脚本（PowerShell 7）
# 用法：pwsh -File atmosphere\build.ps1 [-Run]
param(
  [switch]$Run,
  [switch]$Test
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$proj = Split-Path -Parent $root
$gxx = 'D:\msys64\mingw64\bin\g++.exe'
if (-not (Test-Path $gxx)) { throw "g++ not found at $gxx" }

$buildDir = Join-Path $root 'build'
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null

$srcs = @('core.cpp', 'mie.cpp', 'profile.cpp', 'optics.cpp', 'bodies.cpp') | ForEach-Object { Join-Path $root "src\$_" }
$common = @('-std=c++17', '-O2', '-ffast-math', '-I', (Join-Path $root 'include'), '-Wall', '-Wextra', '-Wno-unused-parameter')

Write-Host '== compile engine =='
& $gxx @common @srcs (Join-Path $root 'src\bake.cpp') -o (Join-Path $buildDir 'atmo.exe')
if ($LASTEXITCODE -ne 0) { throw 'engine build failed' }

Write-Host '== compile tests =='
& $gxx @common @srcs (Join-Path $root 'tests\test.cpp') -o (Join-Path $buildDir 'atmo-test.exe')
if ($LASTEXITCODE -ne 0) { throw 'test build failed' }

if ($Test -or $Run) {
  Write-Host '== run tests =='
  & (Join-Path $buildDir 'atmo-test.exe')
  if ($LASTEXITCODE -ne 0) { throw 'tests failed' }
}

if ($Run) {
  Write-Host '== bake =='
  Push-Location $proj
  try {
    New-Item -ItemType Directory -Force -Path (Join-Path $proj 'public\data') | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $proj 'src\generated') | Out-Null
    & (Join-Path $buildDir 'atmo.exe') `
      --json (Join-Path $proj 'public\data\atmospheres.json') `
      --inc (Join-Path $proj 'src\generated\atmo_profiles.inc')
    if ($LASTEXITCODE -ne 0) { throw 'bake failed' }
  } finally {
    Pop-Location
  }
}

Write-Host "done -> $buildDir"
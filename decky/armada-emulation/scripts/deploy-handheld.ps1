param(
  [string]$HandheldHost = "odin3",
  [string]$User = "armada",
  [string]$RemotePath = "/var/home/armada/homebrew/plugins",
  [string]$ZipPath = "build/armada-emulation.zip",
  [string]$PluginDirName = "armada-emulation",
  [switch]$SkipPackage = $true,
  [switch]$NoSudo
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Invoke-CheckedExternal {
  param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath,
    [Parameter(Mandatory = $true)]
    [string[]]$Arguments
  )

  & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$FilePath failed with exit code $LASTEXITCODE"
  }
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $repoRoot

if (-not $SkipPackage) {
  Write-Host "Packaging plugin..."
  npm run package
}

$resolvedZipPath = Join-Path $repoRoot $ZipPath
if (-not (Test-Path -LiteralPath $resolvedZipPath)) {
  throw "Package not found at '$resolvedZipPath'. Run npm run package first or use -SkipPackage with a valid -ZipPath."
}

$remotePluginPath = "$RemotePath/$PluginDirName"
$remoteTarget = "$User@$HandheldHost"
$localExtractRoot = Join-Path $env:TEMP ("$PluginDirName-extract-" + [Guid]::NewGuid().ToString("N"))
$uploadFolderName = "$PluginDirName-upload-" + [Guid]::NewGuid().ToString("N").Substring(0, 8)
$localPluginFolder = Join-Path $localExtractRoot $PluginDirName
$localUploadFolder = Join-Path $localExtractRoot $uploadFolderName
$remoteUploadFolder = "/tmp/$uploadFolderName"

try {
  Write-Host "Extracting package locally..."
  New-Item -ItemType Directory -Path $localExtractRoot -Force | Out-Null
  Expand-Archive -LiteralPath $resolvedZipPath -DestinationPath $localExtractRoot -Force

  if (-not (Test-Path -LiteralPath $localPluginFolder)) {
    throw "Expected extracted folder '$localPluginFolder' was not found in package."
  }

  Copy-Item -LiteralPath $localPluginFolder -Destination $localUploadFolder -Recurse -Force

  Write-Host "Uploading extracted plugin folder to ${remoteTarget}:/tmp ..."
  Invoke-CheckedExternal -FilePath "scp" -Arguments @(
    "-r",
    "$localUploadFolder",
    "$remoteTarget`:/tmp/"
  )

  Write-Host "Deploying package on handheld..."
  if ($NoSudo) {
    Invoke-CheckedExternal -FilePath "ssh" -Arguments @(
      "$remoteTarget",
      "set -e; mkdir -p '$RemotePath'; rm -rf '$remotePluginPath'; mv '$remoteUploadFolder' '$remotePluginPath'"
    )
  } else {
    Invoke-CheckedExternal -FilePath "ssh" -Arguments @(
      "-tt",
      "$remoteTarget",
      "sudo sh -lc 'set -e; mkdir -p ''$RemotePath''; rm -rf ''$remotePluginPath''; mv ''$remoteUploadFolder'' ''$remotePluginPath'''"
    )
  }
}
finally {
  if (Test-Path -LiteralPath $localExtractRoot) {
    Remove-Item -LiteralPath $localExtractRoot -Recurse -Force
  }
}

Write-Host "Deploy complete: $remotePluginPath"

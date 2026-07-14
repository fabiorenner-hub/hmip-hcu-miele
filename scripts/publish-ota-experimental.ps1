# Publishes the experimental OTA payload to the rolling `experimental` prerelease.
#
#   pwsh -File scripts/publish-ota-experimental.ps1
#
# Builds the experimental assets, then creates/updates the `experimental`
# GitHub prerelease and uploads the assets with --clobber.
#
# IMPORTANT (steering): experimental NEVER bumps the version number and NEVER
# touches the stable `latest` release. No `git push` happens here.

$ErrorActionPreference = "Stop"
$repo = "fabiorenner-hub/hmip-hcu-miele"
$root = Split-Path -Parent $PSScriptRoot
$otaDir = Join-Path $root "AB\ota"

Write-Host "== Building experimental OTA assets =="
node (Join-Path $root "scripts\build-ota.mjs") experimental
if ($LASTEXITCODE -ne 0) { throw "build-ota experimental failed" }

$bundle = Join-Path $otaDir "hmip-hcu-miele-ota-exp.json"
$sha    = "$bundle.sha256"
$manifest = Join-Path $otaDir "ota-manifest-exp.json"

foreach ($f in @($bundle, $sha, $manifest)) {
	if (-not (Test-Path $f)) { throw "missing expected asset: $f" }
}

Write-Host "== Ensuring rolling 'experimental' prerelease exists =="
$exists = $true
gh release view experimental -R $repo *> $null
if ($LASTEXITCODE -ne 0) { $exists = $false }

if (-not $exists) {
	gh release create experimental -R $repo `
		--prerelease `
		--title "Experimental (rolling)" `
		--notes "Rolling experimental OTA channel. Do not install manually; the plugin pulls it via the experimental update channel."
	if ($LASTEXITCODE -ne 0) { throw "gh release create experimental failed" }
} else {
	gh release edit experimental -R $repo --prerelease *> $null
}

Write-Host "== Uploading experimental assets (clobber) =="
gh release upload experimental -R $repo $bundle $sha $manifest --clobber
if ($LASTEXITCODE -ne 0) { throw "gh release upload failed" }

Write-Host "Done. Experimental payload published (version stays $((Get-Content (Join-Path $root 'package.json') | ConvertFrom-Json).version))."

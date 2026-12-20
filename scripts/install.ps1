#Requires -Version 5.1
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2024-present Palash Debnath and VoiceStudio contributors.
# Adapted for VoiceCheap Local by VoiceCheap contributors.
[CmdletBinding()]
param([string]$Version, [switch]$Yes, [switch]$Help)

$ErrorActionPreference = 'Stop'
# electron-builder NSIS UUIDv5 for ai.voicecheap.local (see NsisTarget.js).
$appGuid = '50c12b02-5807-5e09-9261-508999b81d44'
$repository = 'VoiceCheap/voicecheap-local'
$sourceBuild = "https://github.com/$repository/blob/main/docs/desktop-installer.md#source-build"
$manifestName = 'SHA256SUMS.txt'
$versionPattern = '[0-9]+\.[0-9]+\.[0-9]+(?:-beta\.[0-9]+)?'

function Get-DesktopArchitecture {
    # Query the native OS, including when PowerShell itself runs under emulation.
    $cpu = Get-ItemPropertyValue -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment' -Name PROCESSOR_ARCHITECTURE
    switch ($cpu) {
        'ARM64' { return 'arm64' }
        'AMD64' { return 'x64' }
        default { throw 'No supported Windows desktop package for this CPU.' }
    }
}

function Get-ReleaseFile([string]$Url, [string]$Path, [long]$Limit) {
    # No automatic redirects, proxy settings, credentials, cookies or CLI login.
    $uri = [Uri]$Url
    for ($i = 0; $i -le 5; $i++) {
        $allowed = @('github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com')
        if ($i -eq 0) { $allowed += 'api.github.com' }
        if ($uri.Scheme -ne 'https' -or $uri.UserInfo -or !$uri.IsDefaultPort -or $uri.Host -notin $allowed) {
            throw 'Unexpected release redirect.'
        }
        try {
            $response = $client.GetAsync($uri, [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        } catch { throw 'GitHub release request failed.' }
        try {
            $status = [int]$response.StatusCode
            if ($status -in 301, 302, 303, 307, 308) {
                if (!$response.Headers.Location) { throw 'Missing release redirect.' }
                $uri = [Uri]::new($uri, $response.Headers.Location)
                continue
            }
            if ($status -ne 200) { throw "Release unavailable (HTTP $status)." }
            $inputStream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
            if ($inputStream.CanTimeout) { $inputStream.ReadTimeout = 60000 }
            $outputStream = [IO.File]::Open($Path, 'CreateNew', 'Write', 'None')
            $downloads.Add($Path)
            try {
                $buffer = [byte[]]::new(1048576)
                while (($count = $inputStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
                    if ($outputStream.Length + $count -gt $Limit) { throw 'Unexpected download size.' }
                    $outputStream.Write($buffer, 0, $count)
                }
            } finally { $outputStream.Dispose() }
            return
        } finally { $response.Dispose() }
    }
    throw 'Too many release redirects.'
}

function Select-DesktopAssets($Release, [string]$Requested, [string]$Architecture) {
    $tag = $Release.tag_name
    if ($tag -isnot [string] -or $tag -cnotmatch "\Av?$versionPattern\z" -or
        ($Requested -and $tag -cne $Requested) -or
        $Release.draft -isnot [bool] -or $Release.draft -or
        $Release.prerelease -isnot [bool] -or $Release.prerelease -ne $tag.Contains('-beta.') -or
        ($Release.prerelease -and !$Requested)) {
        throw 'Expected a matching published release. Pin beta versions explicitly.'
    }
    $number = [regex]::Escape($tag.TrimStart('v'))
    $pattern = "\AVoiceCheap[-_]?Local[-_]v?$number[-_]win[-_]$Architecture\.exe\z"
    $packages = @($Release.assets | Where-Object {
        $_.name -is [string] -and $_.name -match $pattern -and $_.name -cmatch '\A[A-Za-z0-9._-]+\z'
    })
    $manifests = @($Release.assets | Where-Object { $_.name -is [string] -and $_.name -ceq $manifestName })
    if ($packages.Count -ne 1 -or $manifests.Count -ne 1) {
        throw 'Missing or ambiguous VoiceCheap Local package or SHA256SUMS.txt.'
    }
    foreach ($asset in @($packages[0], $manifests[0])) {
        if ($asset.state -cne 'uploaded' -or [long]$asset.size -le 0) { throw 'Incomplete release asset.' }
    }
    return @{ Package = $packages[0]; Manifest = $manifests[0] }
}

function Assert-ReleaseFile($Asset, [string]$Path) {
    if ((Get-Item -LiteralPath $Path).Length -ne [long]$Asset.size) { throw 'Incomplete download.' }
    $hash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    if ($null -ne $Asset.digest -and $Asset.digest -ne "sha256:$hash") { throw 'GitHub digest mismatch.' }
    return $hash
}

function Get-PackageChecksum([string]$Path, $Asset) {
    $checksums = @(
        foreach ($line in [IO.File]::ReadLines($Path)) {
            if (!$line.Trim()) { continue }
            if ($line -cmatch '\A([A-Fa-f0-9]{64})[ \t]+\*?(.+)\z') {
                if ($Matches[2] -ceq $Asset.name) { $Matches[1] }
            } else { throw 'Malformed SHA256SUMS.txt.' }
        }
    )
    if ($checksums.Count -ne 1) { throw 'Missing or duplicate package checksum.' }
    if ($null -ne $Asset.digest -and $Asset.digest -ne "sha256:$($checksums[0])") {
        throw 'GitHub digest mismatch.'
    }
    return $checksums[0]
}

function Install-DesktopRelease([string]$Requested, [string]$Architecture, [string]$Work, [string]$Destination) {
    $endpoint = if ($Requested) { "tags/$Requested" } else { 'latest' }
    $metadata = Join-Path $Work 'release.json'
    Get-ReleaseFile "https://api.github.com/repos/$repository/releases/$endpoint" $metadata 4MB
    $release = [IO.File]::ReadAllText($metadata) | ConvertFrom-Json
    $assets = Select-DesktopAssets $release $Requested $Architecture
    $package = $assets.Package
    $base = "https://github.com/$repository/releases/download/$($release.tag_name)"
    $sums = Join-Path $Work $manifestName
    Get-ReleaseFile "$base/$manifestName" $sums 2MB
    $null = Assert-ReleaseFile $assets.Manifest $sums
    $expected = Get-PackageChecksum $sums $package
    Write-Output "$($package.name) ($($package.size) bytes) -> $Destination"
    if (!$Yes) {
        Write-Output 'Preview only. Repeat with -Yes to verify and open the current-user setup wizard.'
        return
    }
    $path = Join-Path $Work $package.name
    Get-ReleaseFile "$base/$($package.name)" $path $package.size
    if ((Assert-ReleaseFile $package $path) -ne $expected) { throw 'Package SHA-256 mismatch.' }
    # Preserve Windows Internet-zone checks on the downloaded installer.
    Set-Content -LiteralPath $path -Stream Zone.Identifier -Value "[ZoneTransfer]$([Environment]::NewLine)ZoneId=3" -Encoding ASCII
    if ((Get-AuthenticodeSignature -LiteralPath $path).Status -ne 'Valid') {
        throw 'A trusted Authenticode signature is required.'
    }
    if (Test-Path -LiteralPath $Destination) { throw 'Destination already exists.' }
    Write-Output 'Keep the current-user destination. Cancel if prompted to elevate or replace anything.'
    $setup = Start-Process -FilePath $path -ArgumentList "/currentuser /D=$Destination" -Wait -PassThru
    if ($setup.ExitCode -ne 0 -or !(Test-Path -LiteralPath (Join-Path $Destination 'VoiceCheap Local.exe') -PathType Leaf)) {
        throw 'Setup canceled or the expected app was not found. Check Installed apps.'
    }
    Write-Output 'VoiceCheap Local installed.'
}

function Invoke-DesktopInstaller {
    if ($env:OS -ne 'Windows_NT') { throw 'Windows is required.' }
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run this script from a non-elevated PowerShell session.'
    }
    $requested = ''
    if ($Version) {
        if ($Version -cnotmatch "\A$versionPattern\z") { throw 'Version must be X.Y.Z or X.Y.Z-beta.N.' }
        $requested = "v$Version"
    }
    $architecture = Get-DesktopArchitecture
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    $programs = Join-Path $local 'Programs'
    $destination = Join-Path $programs 'VoiceCheap Local'
    foreach ($parent in @($local, $programs)) {
        if ((Test-Path -LiteralPath $parent) -and ((Get-Item -LiteralPath $parent -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Refusing a linked installation directory.'
        }
    }
    if ($Yes -and ((Test-Path -LiteralPath "HKCU:\Software\$appGuid") -or
        (Test-Path -LiteralPath "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$appGuid") -or
        (Test-Path -LiteralPath $destination))) {
        throw 'VoiceCheap Local or its destination already exists. Review it before reinstalling.'
    }
    Add-Type -AssemblyName System.Net.Http
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseDefaultCredentials = $false
    $handler.UseCookies = $false
    $handler.UseProxy = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $client.DefaultRequestHeaders.UserAgent.ParseAdd('voicecheap-local-installer')
    $directory = Join-Path ([IO.Path]::GetTempPath()) ("voicecheap-local-" + [Guid]::NewGuid().ToString('N'))
    $downloads = [Collections.Generic.List[string]]::new()
    $work = New-Item -ItemType Directory -Path $directory
    try {
        Install-DesktopRelease $requested $architecture $work.FullName $destination
    } finally {
        $client.Dispose()
        foreach ($download in $downloads) { [IO.File]::Delete($download) }
        [IO.Directory]::Delete($work.FullName, $false)
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    if ($PSBoundParameters.ContainsKey('Version') -and !$Version) { throw 'A release version is required.' }
    if ($Help) {
        Write-Output 'VoiceCheap Local: .\scripts\install.ps1 [-Version X.Y.Z] [-Yes] (preview by default)'
    } else {
        try { Invoke-DesktopInstaller }
        catch { throw "VoiceCheap Local: $($_.Exception.Message) Source build: $sourceBuild" }
    }
}

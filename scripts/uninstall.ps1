#Requires -Version 5.1
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2024-present Palash Debnath and VoiceStudio contributors.
# Adapted for VoiceCheap Local by VoiceCheap contributors.
[CmdletBinding()]
param([switch]$Yes, [switch]$Help)

$ErrorActionPreference = 'Stop'
# electron-builder NSIS UUIDv5 for ai.voicecheap.local (see NsisTarget.js).
$appGuid = '50c12b02-5807-5e09-9261-508999b81d44'

function Get-VerifiedUninstaller([string]$Local) {
    $programs = Join-Path $Local 'Programs'
    $folder = Join-Path $programs 'VoiceCheap Local'
    $app = Join-Path $folder 'VoiceCheap Local.exe'
    $uninstaller = Join-Path $folder 'Uninstall VoiceCheap Local.exe'
    foreach ($path in @($Local, $programs, $folder, $app, $uninstaller)) {
        $item = Get-Item -LiteralPath $path -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Refusing a linked app or directory. Review it in Installed apps.'
        }
    }
    if ((Get-Item -LiteralPath $app).VersionInfo.ProductName -cne 'VoiceCheap Local') {
        throw 'Unexpected application identity.'
    }
    $appSignature = Get-AuthenticodeSignature -LiteralPath $app
    $removeSignature = Get-AuthenticodeSignature -LiteralPath $uninstaller
    if ($appSignature.Status -ne 'Valid' -or $removeSignature.Status -ne 'Valid' -or
        !$appSignature.SignerCertificate.Thumbprint -or
        $appSignature.SignerCertificate.Thumbprint -ne $removeSignature.SignerCertificate.Thumbprint) {
        throw 'Expected a trusted VoiceCheap Local app and uninstaller with matching signatures.'
    }
    return $uninstaller
}

function Invoke-DesktopUninstaller {
    if ($env:OS -ne 'Windows_NT') { throw 'Windows is required.' }
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run this script from a non-elevated PowerShell session.'
    }
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    $folder = Join-Path $local 'Programs\VoiceCheap Local'
    if (!(Test-Path -LiteralPath $folder)) {
        Write-Output 'No default VoiceCheap Local installation found. For custom paths use Settings > Apps > Installed apps.'
        return
    }
    # NSIS reads InstallLocation itself. Refuse stale or redirected registrations.
    $registered = Get-ItemPropertyValue -LiteralPath "HKCU:\Software\$appGuid" -Name InstallLocation
    if ($registered -isnot [string] -or $registered -ne $folder) {
        throw 'Unexpected registered location. Review VoiceCheap Local in Installed apps.'
    }
    $uninstaller = Get-VerifiedUninstaller $local
    Write-Output "Current-user uninstaller: $uninstaller"
    if (!$Yes) {
        Write-Output 'Preview only. Quit VoiceCheap Local and repeat with -Yes to open the uninstaller.'
        return
    }
    Write-Output 'Choose No if asked to delete downloaded runtimes or models. Cancel any elevation prompt.'
    $process = Start-Process -FilePath $uninstaller -ArgumentList '/currentuser' -Wait -PassThru
    if ($process.ExitCode -ne 0 -or (Test-Path -LiteralPath (Join-Path $folder 'VoiceCheap Local.exe'))) {
        throw 'Uninstall canceled or incomplete. Check Installed apps.'
    }
    Write-Output 'VoiceCheap Local removed.'
}

if ($MyInvocation.InvocationName -ne '.') {
    if ($Help) {
        Write-Output 'VoiceCheap Local: .\scripts\uninstall.ps1 [-Yes] (preview by default)'
    } else {
        Invoke-DesktopUninstaller
    }
}

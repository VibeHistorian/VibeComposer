# Requires PowerShell 7 and the Windows Wails build prerequisites.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

Push-Location $PSScriptRoot
try {
    & wails build -platform windows/amd64 -o VibeComposerJS.exe
    if ($LASTEXITCODE -ne 0) { throw 'Windows Wails build failed.' }

    $bin = Join-Path $PSScriptRoot 'build/bin'
    $archive = Join-Path $bin 'VibeComposerJS-windows-amd64-portable.zip'
    $temporaryArchive = Join-Path $bin ('.portable-' + [Guid]::NewGuid().ToString('N') + '.zip')
    try {
        $zip = [IO.Compression.ZipFile]::Open($temporaryArchive, [IO.Compression.ZipArchiveMode]::Create)
        try {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zip, (Join-Path $bin 'VibeComposerJS.exe'), 'VibeComposerJS.exe')
            $null = $zip.CreateEntry('portable.flag')
        }
        finally {
            $zip.Dispose()
        }
        [IO.File]::Move($temporaryArchive, $archive, $true)
    }
    finally {
        [IO.File]::Delete($temporaryArchive)
    }
    Write-Output $archive
}
finally {
    Pop-Location
}

# Downloads and unpacks the archives of the Android toolchain. Each step works in a ".partial" file or
# folder and renames it at the end, so a run that was stopped can simply be started again.

function Get-VerifiedArchive([string]$Uri, [string]$Target, [string]$Sha256) {
    if (Test-Path -LiteralPath $Target) {
        if ((Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash -eq $Sha256) {
            Write-Output "Verified archive: $(Split-Path $Target -Leaf)"
            return
        }
        Write-Output "Downloading again, because the saved file is damaged: $(Split-Path $Target -Leaf)"
        Remove-Item -LiteralPath $Target -Force
    }
    $partial = "$Target.partial"
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
    Invoke-WebRequest -Uri $Uri -OutFile $partial -UseBasicParsing
    if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $Sha256) {
        Remove-Item -LiteralPath $partial -Force
        throw "Download checksum mismatch: $Uri"
    }
    Move-Item -LiteralPath $partial -Destination $Target
    Write-Output "Verified archive: $(Split-Path $Target -Leaf)"
}

# Unpacks an archive and puts the folder $Folder inside it at $Target.
function Expand-VerifiedArchive([string]$Archive, [string]$Folder, [string]$Target) {
    $partial = "$Target.partial"
    foreach ($leftOver in $partial, $Target) {
        if (Test-Path -LiteralPath $leftOver) { Remove-Item -LiteralPath $leftOver -Recurse -Force }
    }
    Expand-Archive -LiteralPath $Archive -DestinationPath $partial
    Move-Item -LiteralPath (Join-Path $partial $Folder) -Destination $Target
    Remove-Item -LiteralPath $partial -Recurse -Force
}

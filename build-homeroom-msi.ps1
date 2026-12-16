# Builds the Homeroom Lite installer from a finished build (build-homeroom-rust.ps1). Needs WiX 3.14.
param(
    [Parameter(Mandatory)][string]$Version,
    [string]$AppFolder = 'dist/Homeroom Lite',
    [string]$WixFolder = 'dist/homeroom-build/wix3141',
    [switch]$IncludeMeetingLinks
)

$ErrorActionPreference = 'Stop'
# The install folder, registry key and upgrade code are Lite's own, so it installs beside the full Homeroom.
# Never change $upgrade: updates find the installed copy by it.
$product = 'Homeroom Lite'
$asset = 'Homeroom-Lite'
$upgrade = '7BE959B4-AEFD-4FEF-8832-9585333F0AFA'
$app = (Resolve-Path -LiteralPath $AppFolder).Path
$wix = (Resolve-Path -LiteralPath $WixFolder).Path
$output = Join-Path $PSScriptRoot "dist/releases/v$Version"
New-Item -ItemType Directory -Path $output -Force | Out-Null

$manifest = Join-Path $output 'Homeroom.wxs'
$object = Join-Path $output 'Homeroom.wixobj'
$package = Join-Path $output "$asset-$Version-windows-x64.msi"

function New-AppDirectory([string]$Path, [string]$Id, [string]$Name) {
    $xml = [System.Text.StringBuilder]::new()
    $componentKey = "$product x64 files:" + $Path.Substring($app.Length).ToLowerInvariant()
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { $hash = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($componentKey)) }
    finally { $sha.Dispose() }
    $guid = [guid]::new([byte[]]$hash[0..15])
    $directoryName = [System.Security.SecurityElement]::Escape($Name)
    [void]$xml.AppendLine("<Directory Id='$Id' Name='$directoryName'>")
    [void]$xml.AppendLine("<Component Id='Files_$Id' Guid='$guid' Win64='yes'>")
    [void]$xml.AppendLine("<RegistryValue Root='HKCU' Key='Software\$product\Installer' Name='$guid' Type='integer' Value='1' KeyPath='yes' />")
    [void]$xml.AppendLine("<RemoveFolder Id='Remove_$Id' On='uninstall' />")
    $fileIndex = 0
    foreach ($file in Get-ChildItem -LiteralPath $Path -File | Sort-Object Name) {
        if ($file.Name -eq 'meeting-links.local.json' -and !$IncludeMeetingLinks) { continue }
        $fileIndex++
        $fileId = if ($Id -eq 'INSTALLFOLDER' -and $file.Name -eq 'Homeroom.exe') { 'HomeroomExe' } else { "File_${Id}_$fileIndex" }
        $source = [System.Security.SecurityElement]::Escape($file.FullName)
        [void]$xml.AppendLine("<File Id='$fileId' Source='$source' />")
    }
    [void]$xml.AppendLine('</Component>')
    $directoryIndex = 0
    foreach ($directory in Get-ChildItem -LiteralPath $Path -Directory | Sort-Object Name) {
        $directoryIndex++
        [void]$xml.AppendLine((New-AppDirectory $directory.FullName "${Id}_$directoryIndex" $directory.Name))
    }
    [void]$xml.AppendLine('</Directory>')
    $xml.ToString()
}

$appTree = New-AppDirectory $app 'INSTALLFOLDER' $product
$componentRefs = [regex]::Matches($appTree, "<Component Id='([^']+)'") | ForEach-Object {
    "<ComponentRef Id='$($_.Groups[1].Value)' />"
}
@"
<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">
  <Product Id="*" Name="$product" Language="1033" Version="$Version" Manufacturer="purevices" UpgradeCode="$upgrade">
    <Package InstallerVersion="500" Compressed="yes" InstallScope="perUser" Platform="x64" />
    <MajorUpgrade DowngradeErrorMessage="A newer version of Homeroom is already installed." />
    <MediaTemplate EmbedCab="yes" />
    <Icon Id="Homeroom.ico" SourceFile="$([System.Security.SecurityElement]::Escape((Join-Path $PSScriptRoot 'assets/Homeroom.ico')))" />
    <Property Id="ARPPRODUCTICON" Value="Homeroom.ico" />
    <Directory Id="TARGETDIR" Name="SourceDir">
      <Directory Id="LocalAppDataFolder">
        $appTree
      </Directory>
      <Directory Id="ProgramMenuFolder">
        <Component Id="StartMenuShortcut" Guid="*" Win64="yes">
          <Shortcut Id="StartHomeroom" Name="$product" Target="[#HomeroomExe]" WorkingDirectory="INSTALLFOLDER" />
          <RegistryValue Root="HKCU" Key="Software\$product\Installer" Name="Shortcut" Type="integer" Value="1" KeyPath="yes" />
        </Component>
      </Directory>
    </Directory>
    <Feature Id="Application" Title="Homeroom" Level="1">
      $($componentRefs -join [Environment]::NewLine)
      <ComponentRef Id="StartMenuShortcut" />
    </Feature>
  </Product>
</Wix>
"@ | Set-Content -LiteralPath $manifest -Encoding utf8

& (Join-Path $wix 'candle.exe') -nologo -arch x64 -out $object $manifest
if ($LASTEXITCODE -ne 0) { throw 'WiX compilation failed.' }
& (Join-Path $wix 'light.exe') -nologo -out $package $object
if ($LASTEXITCODE -ne 0) { throw 'MSI linking or validation failed.' }
Get-Item -LiteralPath $package


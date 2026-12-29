$ErrorActionPreference = 'Stop'
$toolsDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$machine = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment'

if ((Get-ItemProperty -Path $machine).PROCESSOR_ARCHITECTURE -eq 'ARM64') {
  $url = '{{urlArm64}}'
  $checksum = '{{checksumArm64}}'
} else {
  $url = '{{urlX64}}'
  $checksum = '{{checksumX64}}'
}

Install-ChocolateyZipPackage -PackageName $env:ChocolateyPackageName -UnzipLocation $toolsDir `
  -Url64bit $url -Checksum64 $checksum -ChecksumType64 'sha256'

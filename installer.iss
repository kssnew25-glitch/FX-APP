; Inno Setup script: builds KSS-Ultimate-Setup.exe (64-bit Windows). Installs for the current user, no admin needed.
[Setup]
AppName=KSS Ultimate
AppVersion=1.2.0
AppPublisher=KSS
DefaultDirName={autopf}\KSS Ultimate
DefaultGroupName=KSS Ultimate
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=installer_out
OutputBaseFilename=KSS-Ultimate-Setup
Compression=lzma2
SolidCompression=yes
UninstallDisplayName=KSS Ultimate

[Files]
Source: "dist\KSS-Ultimate.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "config.example.json"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\KSS Ultimate"; Filename: "{app}\KSS-Ultimate.exe"
Name: "{autodesktop}\KSS Ultimate"; Filename: "{app}\KSS-Ultimate.exe"

[Run]
Filename: "{app}\KSS-Ultimate.exe"; Description: "Start KSS Ultimate now"; Flags: nowait postinstall skipifsilent

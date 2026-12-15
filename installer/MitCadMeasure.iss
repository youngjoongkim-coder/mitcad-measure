#define AppName "MitCad Measure"
#define AppVersion "0.1.0"

[Setup]
AppId={{1D81FD15-2C42-4A9A-B7C5-33D8C404E3A7}
AppName={#AppName}
AppVersion={#AppVersion}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
OutputDir=..\dist\installer
OutputBaseFilename=MitCadMeasureSetup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
UninstallDisplayIcon={app}\MitCad Measure.exe

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional shortcuts:"

[Files]
Source: "..\dist\win-portable\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\MitCad Measure"; Filename: "{app}\MitCad Measure.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\MitCad Measure"; Filename: "{app}\MitCad Measure.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\MitCad Measure.exe"; Description: "Launch MitCad Measure"; Flags: postinstall nowait skipifsilent

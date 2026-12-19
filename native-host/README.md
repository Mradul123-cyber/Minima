# Windows browser host

Minima Focus Link connects to the current user's Minima desktop process through Chrome/Edge Native Messaging. No extension ID or pairing code is entered in the app. The browser launches a small stdio host that accepts only the registration's exact extension origins and bridges to the desktop's authenticated local Windows named pipe. When the desktop is unavailable, the bridge fails open until it returns.

## Development

From the repository root in PowerShell, build and register the host once for the unpacked extension (the ID is pinned by the checked-in public manifest key):

```powershell
$devHost = Join-Path $env:LOCALAPPDATA 'Minima Focus Dev'
$exe = Join-Path $devHost 'MinimaFocusHost.exe'
$endpoint = Join-Path $env:APPDATA 'Minima Board\focus-native-endpoint.json'
& .\native-host\Build-FocusHost.ps1 -OutputFile $exe
& .\native-host\Register-FocusHost.ps1 -HostExecutable $exe -InstallDirectory $devHost -EndpointFile $endpoint -ExtensionIds 'fcochicncnjbmlggbmhnpmdpmchaamjl'
```

Start Minima with `npm run start` after building, and load `browser-extension/` unpacked from Chrome or Edge's Extensions page. Enable Website activity in Minima and grant tab access in the extension when prompted. Browser permission per website still applies for blocking.

The dev and release setups use the same host name, so do not overwrite a release registration to run an unpacked version. To remove the development registration before switching:

```powershell
& .\native-host\Unregister-FocusHost.ps1 -InstallDirectory (Join-Path $env:LOCALAPPDATA 'Minima Focus Dev')
```

## Release

```powershell
npm ci
npm run build
& .\native-host\Stage-MinimaDesktop.ps1 -OutputDirectory 'C:\path\to\new\Minima-payload'
```

The unsigned Windows payload includes the Electron runtime, built Minima app, runtime dependencies and compiled messaging host. The staging command does not copy account credentials or student profiles. Distribute it together with the installer scripts. Use the actual published store ID for each supported browser, at least one:

```powershell
& .\native-host\Install-MinimaDesktop.ps1 -PayloadDirectory 'C:\path\to\Minima-payload' -ChromeStoreId '<actual Chrome ID>' -EdgeStoreId '<actual Edge ID>'
```

Install writes per-user Chrome/Edge host registrations and the verified store list to the desktop app resources. Omit the argument for a store that hasn't published the extension. Development IDs are not production IDs. To uninstall, exit Minima Board from its tray, then run the installed `Uninstall-MinimaDesktop.ps1`. This removes the desktop installation and its registrations, not student data or the browser extension.

Store publishing and signing happen separately. Chrome and Edge still require the student's browser permissions; this bridge does not bypass them.

## Validation

```powershell
node native-host/test-native-host.mjs
node native-host/test-native-browser.mjs msedge
node native-host/test-native-browser.mjs chrome
```

Run on Windows with the corresponding browsers installed. The tests use a temporary desktop responder, isolated registry host name and disposable browser profile. The browser tests load the actual unpacked extension; they do not modify the user's normal browser profile or published store settings.

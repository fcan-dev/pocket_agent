# An update that downloads while you do something else

2026-12-02 · Pocket Agent · design (small change, but a service)

## Intent

Tapping Install today starts a silent `copyTo` inside `SettingsScreen`'s own
coroutine scope. The APK carries a Node runtime, so it is tens of megabytes: the
screen shows "Installing" with no idea how long, and leaving Settings — or
switching apps — cancels the download and throws the bytes away.

The phone already knows how to do this: `AgentService` is a foreground service
that keeps a reply running after the app is left. The download gets the same
treatment, plus the one thing it lacked: a number that moves.

## What changes

- **`Updater.download` reports bytes.** A 64 KB copy loop calls
  `onProgress(received, total)`; `total` is the redirect's `Content-Length`, or
  `0` when the server does not say.
- **`UpdateService`** (new, foreground, type `dataSync`) owns the download. Its
  notification shows the percentage and is `setOnlyAlertOnce`, so it updates
  without buzzing. On success it posts "Update ready · tap to install" on the
  same channel; tapping opens `MainActivity` with an install extra. On failure
  it says so and stops.
- **`UpdateDownload`** (new, in-process `StateFlow`) is how the screen sees the
  service: received, total, done, error. Settings shows a
  `LinearProgressIndicator` and the percentage, and the button is disabled while
  the download runs. Coming back to Settings mid-download shows where it is.
- **`MainActivity`** starts the service instead of downloading in a composable
  scope, and installs on the notification's intent. If the APK is already on
  disk, Install hands it straight to the installer.
- **Manifest**: `FOREGROUND_SERVICE_DATA_SYNC` and the service entry.

## Not in this change

- Resuming a partial download after the process dies. The service is
  `START_NOT_STICKY`; a killed process starts over, and the file is cached, not
  resumed.
- Verifying the APK's signature before installing. Android's installer already
  refuses an APK signed by another key, which is the guarantee that matters.
- A download queue. One update at a time is the whole product.

## Calls I made

- A service, not `WorkManager`: the work is minutes long and the user is
  watching a progress bar, not waiting for a scheduler.
- `dataSync` as the type, not `specialUse` again: it is what the work is, and
  the platform's time limit (6 h) is far above a download.
- Progress is in the notification as well as the screen, because the point is to
  leave the screen.
- `total == 0` renders an indeterminate bar rather than a fake percentage.

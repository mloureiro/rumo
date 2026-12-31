# Server app: manual walk

Steps that no automated test can drive, because they need the real tray, the macOS Keychain, launchd, a second Mac
or the owner's real data. Each entry names the requirement row it covers in
`requirements/catalogue/server-app.md`. The walk runs once per release on a Mac with macOS 14 or later, against a
built app: `rumo-server-app.zip` of the `server-app-v<version>` release (unzip it outside `/tmp`), or a
local build (`pnpm --filter @rumo/server-app bundle`, then open
`apps/server-app/src-tauri/target/release/bundle/macos/Rumo Server.app`).

## Where the published app is

The repository's [Releases](https://github.com/mloureiro/rumo/releases) page. Each `server-app-v<version>` release holds
`rumo-server-app.zip`, `release.json` and `SHA256SUMS`; the newest 20 are kept. Check the download with
`grep rumo-server-app.zip SHA256SUMS | shasum -a 256 -c` in the folder that holds both. Releases exist only while
publishing is turned on (see `docs/architecture.md`).

Terms used below:

| Term          | Meaning                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `<root>`      | `~/Library/Application Support/Rumo Server`, or the folder `RUMO_SERVER_ROOT` points at          |
| `<port>`      | `port` in `<root>/settings.json` (default 4785)                                                  |
| `<app>`       | the installed `Rumo Server.app`                                                                  |
| `<resources>` | the `resources` folder that sits next to the app's executable, holding `api/`, `cli/` and `web/` |
| `<owner>`     | the user name of the board's owner, as exported from the old board                               |

## Before you start

The app writes to the Keychain (service `dev.mloureiro.rumo-server`), to `~/Library/LaunchAgents` and to
`<root>`. To walk without touching anything that matters, use a throwaway state:

1. Make a new macOS user (System Settings › Users & Groups) and run the walk there, or
2. Run entries 023, 090 and restore with `RUMO_SERVER_ROOT=<scratch folder>` set for the launch (the root has
   its own Keychain service and never touches the login item), for example
   `RUMO_SERVER_ROOT=/Users/<you>/server-walk "<app>/Contents/MacOS/rumo-server"`.

Entries 060, 062, 087 and the walk back past the move need the default root, the real Keychain and the login item, so they run only in the new
macOS user. The new app has its own bundle id, root, Keychain service and launch agent label, so it coexists with the
old local server. Both default to port 4785: set `port` in `<root>/settings.json` to a free number while the old server
runs.

Other preparation:

- `claude` and `gh` installed and signed in, for the worker entries.
- The client app installed for entry 023 step 9, and uninstalled (or renamed) for step 10.
- The app is ad-hoc signed, so macOS may refuse to open a downloaded copy on first launch. Remove the quarantine flag
  with `xattr -dr com.apple.quarantine "Rumo Server.app"` or approve it in System Settings › Privacy & Security.
- Keep the app out of `/tmp`: LaunchServices ignores bundles there.

## 023: the tray (text, icons, grouped menu, Open board)

1. Launch the app. No window opens and there is no Dock icon, only an icon in the menu bar.
2. Click the icon. The items, top to bottom: the rows `API: …`, `Worker: Not connected`, `Last backup: never`; a
   separator; Open board, Connect worker…, Folders…, Pair a device…; a separator; the submenus Worker (Restart worker, Check
   worker, a separator, Disconnect worker…) and Maintenance (Restart server, Back up now, a separator, Open logs folder,
   Open settings file); a separator; Set up…; a separator; the version line and Quit. The rows and the version line are
   grey. Set up… is always enabled.
3. Wait until the row reads `API: Running`. Open board and Connect worker… are enabled, and so are Back up now and
   Restart server in the Maintenance submenu. Folders… and, in the Worker submenu, Restart worker, Check worker and
   Disconnect worker… are grey. Pair a device… is grey while `requestSignature` is not `true` in `<root>/settings.json`, and while remote
   access is on.
4. Read the version line: `server app <X> · API <Y> · CLI <Z>`. The three versions are the release's. After you
   rename `<resources>/api/version` and reopen the app, the line reads `API unknown`; rename it back.
5. Quit the app. In a terminal run `nc -l <port>` (this holds the port), then open the app. The menu-bar icon switches
   to the attention icon (the same mark with a disc at the top right, no `!`), and hovering it shows the API row's text
   (the port is in use). Stop `nc` with Ctrl-C. Within a minute, or at once after Maintenance, then Restart server, the
   row reads `API: Running` again and the icon returns to the plain mark.
6. Switch the menu bar between a light and a dark appearance (System Settings › Appearance, or a dark wallpaper under a
   transparent bar). Both icons, the plain mark and the attention icon, follow the bar: dark on light, light on dark.
   The disc stays readable in both and does not lose its gap from the mark.
7. With the API running, make an action fail: in a terminal run `mv "<root>/settings.json" "<root>/settings.off"`, then
   choose Maintenance, then Open settings file. Nothing opens. A grey row `Open settings file failed: <reason>` (cut to
   80 characters, first line only) appears under `Last backup`, and the attention icon is shown. Run
   `mv "<root>/settings.off" "<root>/settings.json"` and choose Maintenance, then Open settings file again: the file
   opens, the row goes away and the icon returns to the plain mark. Choosing Open logs folder instead of the second
   attempt also clears the row.
8. Choose Maintenance, then Open logs folder, and Maintenance, then Open settings file. Finder shows `<root>/logs` and
   the default editor opens `<root>/settings.json`.
9. With the client app installed, click Open board. The client app comes forward and shows or adds the server
   `http://127.0.0.1:<port>/`. No browser window opens.
10. Quit the client app and rename it so that LaunchServices cannot find it, then click Open board. The default browser
    opens `http://127.0.0.1:<port>/` and the board loads.
11. Choose Maintenance, then Back up now, and open the menu again once the backup is done. The row reads
    `Last backup: just now`. Leave the menu closed for three minutes without choosing anything and open it again: the
    row reads `Last backup: 2 min ago` or `Last backup: 3 min ago` (the age rounds to the nearest minute and the row is
    rebuilt once a minute, so it can lag the clock by up to a minute), and it moved without any other action. Past an
    hour the age is in hours and past a day in days, each rounded to the nearest. Then open the menu, keep it open
    across a minute without choosing anything, and record whether the age changes while the menu stays open.
12. With the API running for more than a minute, open the menu. The API row reads
    `API: Running · <N> requests/min · last answer <T>`, the whole row shows with nothing cut, also with the longest
    text the numbers allow on a busy board, and the menu opens at once. Keep the menu closed for two minutes and open
    it again: the number has moved.

Expected: the menu text, the order, the two submenus and the enablement are as listed, the backup age reads as in
step 11 and moves by itself once a minute, the attention icon follows a failing row, a failed action or a failed backup
and clears when it recovers (a failed action also clears when the next action succeeds), the icon reads on light and
dark menu bars, the API row's load is not cut, and Open board reaches the client app first and the browser second.

## 190: the stopped worker and its notification

New macOS user only, never on an install in use: the entry takes the app's access to the Keychain away. It needs a
connected worker (`## 023: Connect worker… window`).

1. Quit the app. Take its access to the worker pair away: replace it with a build the Keychain does not know, or
   remove its access to the items of service `dev.mloureiro.rumo-server` in Keychain Access.
2. Open the app and leave the Keychain dialog open. Within 30 s of the row reading `API: Running`, the Worker row reads
   `Worker: Stopped — waiting for Keychain access`, the menu-bar icon is the attention icon and its tooltip is the
   row's text. macOS asks once whether Rumo Server may send notifications; allow it. A notification reads
   `The worker is stopped` and `macOS is asking for access to the Keychain. Choose Always Allow and the worker starts.`
3. While the worker is stopped, open the board: the line at the top and Settings › Machines say Stopped.
4. Choose Always Allow in the Keychain dialog. The worker starts, the row reads `Worker: Running`, the icon returns to the
   plain mark and the notification leaves the Notification Center.
5. Repeat steps 1 and 2, then choose Deny. A new notification replaces the old one and says that macOS refused access
   and to choose Restart worker. Only one notification of the app is in the Notification Center.
6. Quit the app and open it again. The notification of the earlier run is gone before a new one is shown.
7. In System Settings › Notifications turn Rumo Server off and repeat steps 1 and 2. No notification appears, the row
   and the icon still say the worker is stopped, and `<root>/logs/app.log` has one line `notification not shown`.

Expected: one notification per stop, gone once the worker is up.

## 023: Connect worker… window

1. With the API running, click Connect worker… on the tray (or on the Set up window). A window of 460 by 420 opens in
   front, titled Connect worker, with the heading `Connect a worker` and the line `On the board, follow the set-up
guide, or open Settings › Machines › Add machine. Paste the two values it shows here.`. The fields `Machine token` and `Data key` show dots,
   one per typed character, and a count on the label row at the right (empty at first, then `47 characters`). Under
   them: `Add machine shows it once. If it is lost, reissue it from Settings, Machines.` and `Shown on the same page
as the token.`. The footer reads Close, then Connect, filled and with a plug icon, disabled while a field is empty.
   The window shows no machine name. The focus ring starts in Machine token: type without clicking and the dots appear
   there.
2. Paste a wrong token and a wrong data key and click Connect. The status reads `Connecting…` with a turning circle,
   Connect shows the same turning circle, the fields are locked and Close does nothing until the answer arrives. Press
   Escape meanwhile: the window stays open.
3. The answer is the failure: the headline `The worker could not connect` in red with a warning icon and, under it, the
   refusal's reason in a grey monospace block. Keyboard focus sits on the headline and the fields keep what you typed.
   A reason long enough to wrap past the window shows whole, with the block scrolled fully into view. Past 8 lines
   the block scrolls inside itself with a soft shadow at the edge that has more text, Tab reaches it (a focus ring)
   and the arrow keys scroll it.
   Nothing is stored: `Worker: Not connected` stays on the tray, and Keychain Access (search
   `dev.mloureiro.rumo-server`) holds no `worker-token` or `worker-data-key` item. With VoiceOver on, the headline is
   read together with the reason.
4. Paste the real token and data key and click Connect. The form is replaced by a green check, the heading
   `Connected as <machine>` and the line `This Mac now takes tasks from the board. The menu-bar menu shows the
worker's state.`. Close is now the filled button and has the focus ring: press Return or Space to close, or press
   Escape instead. The tray row now reads `Worker: …` and Restart worker, Check worker and Disconnect worker…, all in
   the Worker submenu, are enabled, and so is Folders…. The worker has no default folder: tasks run only in a folder
   declared on this Mac. Choose Folders… on the tray and add one there (entry 107); it shows on the board's machine
   page and in every project page's Add directory. Until then a new card stays in Todo.
5. While a connect is running (for example with a slow worker host), open the tray menu. Only Open board, Connect
   worker…, Set up… and Quit are enabled.
6. Choose Worker, then Check worker. The check log, a `.log` file, opens in whatever app macOS has for that type
   (usually Console) and its last line reads `check: N problem(s)`. The worker row on the tray does not change: it
   shows the worker's state and never the check result.
7. Bring another app's window to the front, then choose Worker, then Disconnect worker…. An alert asks
   `Disconnect the worker?` with `This Mac stops taking tasks. To connect it again, reissue its machine token from
Settings, Machines on the board.`, and the buttons Disconnect (first, red) and Cancel. The alert comes on top of
   every other window, although the app has no Dock icon. While it is open, click the tray icon and record whether
   the menu still opens. Choose Cancel (or press Escape): nothing changes and the worker stays connected. Choose
   Worker, then Disconnect worker… again, press Return and record which button it pressed. If the alert is still
   open, click Disconnect. Once Disconnect has run, the row reads `Worker: Not connected` and the two Keychain items
   are gone.

Expected: the secrets are only ever shown as dots and counts, a refusal stores nothing, and the window cannot be closed
mid-connection.

## 107: Folders window

Needs the worker connected (entry 023, step 4). Have two folders at hand: one inside a git repository with a GitHub
remote, and one plain folder. Keep the board open on Settings, Machines for this Mac.

1. Open the tray menu with the worker disconnected. Folders… is grey. Connect the worker: Folders… is enabled.
2. Choose Folders…. A window of 560 by 460 opens in front, titled Folders, with the heading `Folders on this Mac` and
   the line `The worker on this Mac runs tasks only in these folders. Each one shows on the board, where you choose
its project: Settings, Machines.`. While it reads, `Reading this Mac's folders…` shows with a turning circle and
   Add folder… is disabled. With no folder declared, one box reads `No folders yet` and `The worker takes no task
until it has one. Add folder… lets you pick one.`. Focus sits on Add folder…. Choose Folders… again while the
   window is behind another one: the same window comes forward and no second one opens. Drag the window larger: it
   resizes. Drag it smaller than 560 by 460: it stops there.
3. Click Add folder…. The macOS Open panel shows folders only and allows one selection; its button reads Open. Pick the
   folder in the repository and click Open. The row appears at the end of the list with the folder's name, a green
   `Added` mark with a check, its full path in a monospace block, and `Repository <owner>/<name>`. The mark leaves by
   itself after about 3 seconds. Focus is on Add folder…. With VoiceOver on, `Added <path>.` is announced. On the board,
   Settings, Machines, this Mac lists the folder without a reload.
4. Click Add folder… and Cancel in the panel. Nothing changes and focus is back on Add folder….
5. Click Add folder… and pick the same folder again. No row is added, that row scrolls into view and shows a grey
   `Already listed` mark with an info icon for about 3 seconds.
6. Add the plain folder. Its row reads `No repository`. Pick a folder with a very long path: the path wraps and is
   never cut, nothing scrolls sideways, and with enough folders the list scrolls while the footer stays in place.
7. In a terminal, run the bundled CLI with the server-app profile to declare a third folder. Click another window,
   then click this one: the new row appears without reopening.
8. Click Remove on a folder no task uses. A native alert asks `Remove this folder?`, shows the path on its own line and
   then `The worker stops taking tasks there. The folder and its files stay on this Mac.`, with the buttons Remove and
   Cancel. Choose Cancel: nothing changes and focus is on that row's Remove. Choose Remove again and then Remove: the row
   leaves, `Removed <path>.` is announced, and focus moves to the next row's Remove (the previous row's when it was the
   last one, Add folder… when none is left). The folder is gone from the board's machine page. The folder and its files
   are still on disk.
9. On the board, create a task in a project that uses one of the folders and leave it open. Click that folder's Remove
   and confirm. The row stays and a line with a warning icon appears under it: `Not removed: open tasks or schedules
on the board use this folder. Move them to another folder there, or finish them, then remove it again.`. It is not in
   red. It clears when you click anything else in the window. Finish the task and remove the folder again: it goes.
10. Stop the board (tray, Maintenance, Restart server, and click Add folder… during the restart), or break the worker's
    config, and click Add folder… and pick a folder. The list stays as it was and a red block under it reads `The folder
could not be added` with the CLI's reason in a grey monospace block. Keyboard focus sits on the headline. Do the
    same with Remove: `The folder could not be removed`. A reason of many lines scrolls inside its block.
11. With the config unreadable, open the window: `The folders could not be read`, the reason and a Try again button
    that reads the list again.
12. Disconnect the worker while the window is open (tray, Worker, Disconnect worker…). The banner `The worker on this
Mac is not connected, so its folders cannot change. Connect it from the menu-bar menu: Connect worker…` shows at the
    top, and Add folder… and every Remove are disabled. The list stays visible.
13. With the keyboard only: Tab goes through each Remove in list order, then Close, then Add folder…. Escape closes the
    window. Click Add folder… and press Escape while the panel is open: the window stays. Turn on Reduce motion in
    System Settings, Accessibility, Display: the circles stop turning.
14. Check light and dark appearance: text, the warning line, the red Remove buttons and the failure block all read.

Expected: the window shows exactly what the worker's config holds, every change goes through the bundled CLI, a folder
in use is never removed, and nothing here needs a terminal.

## 090: Pair a device

Set `"requestSignature": true` in `<root>/settings.json`, quit and reopen the app.

1. Click the tray icon. Pair a device… is enabled once the API row reads `Running`.
2. Click it. A window of 420 by 330 shows the heading `Pair a device`, a code such as `ABCD-2345` in large type with a
   Copy button, the three steps (add this server, choose Pair, enter the code) and the line `Enter it on the device
within 10 minutes (until <time>). It works once.`. Close is the filled button. Press Escape: the window closes. Open it
   again from the tray. Press ⌘W in it and record whether it closes: the app does not handle ⌘W itself, so note what
   macOS does here and in Connect worker and Set up.
3. Click Copy. The button reads Copied for about two seconds. Paste somewhere: the code is on the clipboard. If the
   clipboard refuses the copy, the line under the code reads `Could not copy. Select the text and press ⌘C.`, with no
   error name in it, and the code stays on screen to select by hand.
4. In a browser on this Mac open `http://127.0.0.1:<port>/`. The board reports that it needs pairing. Enter the code.
   The board opens. Use the code again in a private window. It is refused: a code works once.
5. Click Pair a device… again and leave the window open for 10 minutes without touching it. When the time shown in the
   note passes, the code, the Copy button, the three steps and the note go away. The window shows a warning icon, `The
code expired` in red and `Choose Pair a device… in the menu-bar menu for a new code.`, with no gap between the two
   lines; Close stays filled. Try the expired code on a device: it is refused.
6. Click Pair a device… for a new code, put the Mac to sleep with the window open and wake it after more than 10
   minutes. When the window regains focus it shows `The code expired`.
7. Open `<root>/logs/app.log`. It says `pairing code issued` and holds no code.

Pairing is for devices that reach the board on this Mac without sign-in. With remote access on (next entry) the API
runs with sign-in, Pair a device… is grey, and a device signs in through the browser hand-off instead. If the API
refuses a code while the window is open, the window shows `No pairing code` in red, the reason in a monospace block and
the three conditions pairing needs.

Expected: only a paired device gets in, a code is single-use and short-lived, a code that has run out is replaced on
screen by the expired message, and no code is in any log.

## 089: Set up window, remote access and first passkey

The board is reached from anywhere through a tunnel, and then needs sign-in with passkeys everywhere. Have Tailscale
Funnel or `cloudflared` installed on this Mac, and a phone that is not on this Mac's network (mobile data).

1. Click Set up… on the tray (it also opens by itself on the very first launch). The window is 620 by 720 with the
   heading `Set up the Rumo server`. First check that every icon renders in this window and not only in a browser: the
   state circles in front of each row, the small icon on each button (the arrow out of a square on Open board, the plug
   on Connect worker…, the globe on Set up remote access). None may show as an empty box, a letter or a missing glyph.
   If one does, stop: the font does not load in the app's webview.
2. On a first run, the group Required holds Connect a worker (To do, reading `A worker runs the tasks on this Mac. Open
the board and follow its set-up guide: it gives the machine token and data key to paste in Connect worker.`, with
   Connect worker… and a filled Open board, last), and the group Optional holds Remote access (Off), First passkey and Phone (both Not available yet). Everything fits
   without a scrollbar, and Close sits in a footer that stays at the bottom.
3. Click Open board. The board opens (in the client app, or in the browser when it is not installed) on the set-up
   guide, whose Machine step shows the token and data key after Add machine. Click Connect worker… and finish the
   Connect worker window (entry 023). Within a few seconds the row reads Done, the group count reads `1 of 1 done`, and
   no button is filled any more.
   Then make the worker refuse: on the board reissue this Mac's machine token (Settings, Machines), so the stored one
   is refused. Within a few seconds the row reads Failed with a red cross, the tray's words as its description (for
   example `Refused — …`), a grey line on how to recover, the count reads `0 of 1 done`, and Connect worker… is filled
   again. Connect with the reissued token: the row reads Done again.
4. Resize the window larger: it grows and shows more. Try to make it narrower or shorter than 620 by 720: the window
   refuses.
5. Click Set up remote access. The row opens with the two tunnel commands (this app's port filled in), each with a Copy
   button, and the button becomes Hide. The button keeps its width between Set up remote access and Hide. Click Copy on
   one: it reads Copied for about two seconds and the text is on the clipboard. If the clipboard refuses, the row's
   message line reads `Could not copy. Select the text and press ⌘C.`. Every Copy button in the window has the same
   height, in a command block and anywhere else. Press Escape: the row closes and the button reads Set up remote access
   again, with the focus ring on it. Press Escape once more: the window closes. Open it again.
6. Run one of them in a terminal: `tailscale funnel --bg <port>` (prints an `https://…ts.net` address) or
   `cloudflared tunnel --url http://127.0.0.1:<port>` (prints an `https://…trycloudflare.com` address).
7. Type `board.example.net` in the field and click Turn on remote access, now filled. The message `Use the full address,
starting with https://, for example https://board.tail1234.ts.net.` appears under the field and nowhere else.
8. Paste the https address and press Return in the field (or click Turn on remote access). The API restarts;
   `<root>/settings.json` now holds `publicUrl` and every other key as before. The lead now reads
   `The board is reachable at <publicUrl>…`,
   Remote access reads On with Turn off (red text) first and Change address last, and First passkey is To do with a
   filled Create my first passkey. Click Change address, then Hide: Turn off stays where it was both times, and the
   button keeps its width. If the restart fails, a banner at the top says so, gives the reason starting with a capital
   letter and ending in one full stop, and names Maintenance, then Restart server, in the tray.
9. Click Create my first passkey. The row shows the name to sign up with and a one-time token, each with Copy, and the
   default browser opens `<publicUrl>/`. I added my passkey is filled and Create a new token is quiet.
10. In Safari or Chrome at `<publicUrl>/`, sign up with that name and the token and add a passkey. The board opens with
    your existing boards (the account is the one the board used without sign-in).
11. Back in the window click I added my passkey. The API restarts and the token is gone: signing up again with it is
    refused. First passkey reads Done and Phone shows its instruction with a Copy button for the address. Close the
    window and open Set up… again: First passkey is still Done.
12. Sign out in the browser and sign in again with the passkey.
13. On the phone's browser, off the LAN, open `<publicUrl>/`. Sign in with your browser: the phone shows a code;
    approve it from the signed-in browser on this Mac. The board opens on the phone.
14. Open `http://127.0.0.1:<port>/` on this Mac in a private window. It asks for sign-in too: there is no board
    without sign-in while remote access is on. Click Open board on the tray with the client app closed: the browser
    opens `<publicUrl>/`.
15. Open `<root>/logs/app.log` and `<root>/logs/api.log`. Neither holds the token.
16. Click Turn off in the Remote access row. The API restarts without sign-in, `publicUrl` and `remoteHosts` are gone
    from the settings file, First passkey reads Not available yet again, and `<publicUrl>/` answers with an error. Stop
    the tunnel (`tailscale funnel reset` or Ctrl-C).

The same steps run without the window, from a terminal, with the app's binary
`"<app>/Contents/MacOS/rumo-server"`: `setup status`, `setup remote --public-url https://<host>`,
`setup first-passkey` (prints the address, the name and the token on three lines), `setup first-passkey --done` and
`setup remote --off`. Each changing command ends with the sentence to restart the server from the tray or to reopen
the app; choose Maintenance, then Restart server, to apply.

With VoiceOver on, type an address without `https://` in the Remote access detail and press Return. The error under
the field is read out once when it appears, and not again at the next refresh of the window.

Expected: remote access always means sign-in, the token works only for the board's own name and only while the step is
open, nothing secret reaches a log, every icon renders in the app's window, and Escape closes the innermost open thing.

## 060: the one Keychain prompt, at the start that moves the items

New macOS user only. The app keeps the secrets through `<root>/libexec/rumo-keychain`, which an update never replaces.
Items made by a build without that helper are moved once.

1. Install a build made before the helper, connect a worker (entry 023, step 4 of the Connect window) and quit.
2. Install a build with the helper over `<app>`, remove the quarantine flag and open it.
3. macOS asks, for each item that exists (`worker-token`, `worker-data-key` and, after a first passkey was added,
   `first-passkey-added`), whether `Rumo Server` may use `dev.mloureiro.rumo-server`. Type the login password and choose
   Always Allow.
4. The worker row reaches `Worker: Running`. `<root>/libexec` holds `rumo-keychain` and `keychain-moved`,
   `<root>/logs/app.log` says how many items moved, and Keychain Access shows `dev.mloureiro.rumo-server.v2` beside the
   old items.

Refusing (Deny) is safe: the old items stay in use, the worker asks for them again as before, and the next start tries
the move again.

Quit while a prompt is up (on a second new user, or after a refusal): the app ends within a few seconds, the API
process is gone, and the prompt closes with it.

Expected: one round of prompts, at this start only.

## 087: no Keychain prompt after an ad-hoc rebuild

New macOS user only, after entry 060.

1. Quit the app. Install a rebuild over `<app>` (build it again with `bundle`, or take another release asset), remove
   the quarantine flag and open it.
2. No Keychain prompt appears and the worker row reaches `Worker: Running`.
3. `shasum -a 256 "<root>/libexec/rumo-keychain"` prints the same value as before the rebuild.

Expected: a new build reads the Keychain through the same helper without a prompt. If the app log says the helper was
damaged and replaced, macOS asks once for each item, naming `rumo-keychain`; choose Always Allow. The items are not
lost.

## Going back past the move

A build without the helper reads only the old items, which the move left as they were.

1. Quit, install the earlier build over `<app>` and open it. The worker runs if its pair was not renewed since the
   move.
2. A pair connected after the move exists only in the new items: connect the worker again in the earlier build.
3. Installing a build with the helper again does not move a second time. It reads the new items, so a pair connected or
   disconnected in the earlier build is not carried over: connect the worker again if it is refused, or disconnect it.

Expected: going back never needs the Keychain to be edited by hand.

## Updates: from the terminal

The running app does the work. These commands ask it, through `<root>/run/app.sock`, which only your user can open:

```bash
"/Applications/Rumo Server.app/Contents/MacOS/rumo-server" update status
```

| Command            | What it does                                                                     |
| ------------------ | -------------------------------------------------------------------------------- |
| `update status`    | Installed version, the newer one, the queued update and the last result          |
| `update check`     | Looks for a newer version now. The app also looks by itself every 6 hours        |
| `update when-idle` | Downloads the newest version and installs it once no task has run for 15 seconds |
| `update now`       | Installs it at once: running tasks are paused and looked for after the restart   |
| `update cancel`    | Drops a queued update. Refused once the app is being stopped                     |
| `update back`      | Goes back to the version that was replaced, when both use the same data format   |
|                    | After an update of the browser client alone, it returns that and nothing else    |
| `update auto on`   | Turns on updating by itself. `update auto off` turns it off                      |

A queued update is kept across restarts, and takes the newest version there is when it starts.

After the restart the app looks for each task it paused. A task still in To do after 5 minutes, with a free slot, is
told `continua` once. That needs the worker's machine to act as you (Settings, Machines). Without it the result lists the
task as `missing`, and you continue it yourself.
A task counts as `back` only when this Mac has a process for it.
`update status` prints under the tasks why each `missing` one did not come back.

## Updates: by itself

Off until you turn it on. The switch is kept in `<root>/updates/preferences.json`, not in `settings.json`.

It replaces the server app only after one update by hand went through on this install: do that one at the Mac, because
nobody knows yet whether macOS asks or refuses at the first replacement. The browser client is updated by itself before
that.

With it on, each check (at start, then every 6 hours, and when you ask) does this:

- A newer browser client that this server can serve is applied at once. No task stops.
- A newer server app is queued for when no task is running, then installed. It never pauses a running task. A newer
  version that appears while it waits takes its place.
- Turning it off cancels what it queued. What you asked for yourself stays, and asking for what it queued makes it yours.

It does not start, and `update status` says why, when:

| Code             | Why                                                                  | What to do                                   |
| ---------------- | -------------------------------------------------------------------- | -------------------------------------------- |
| `keychain`       | macOS would ask for permission to read the worker's keys             | `update now` at the Mac, choose Always Allow |
| `needs-keychain` | The new version brings a newer Keychain helper, which macOS asks for | The same                                     |
| `app-management` | macOS did not let the app be replaced                                | Allow it (below), then `update now` once     |
| `first-by-hand`  | No update by hand has gone through on this install yet               | `update now` once, at the Mac                |
| `disk`           | Not enough free space for the new app and the copy of the data       | Free space                                   |
| `tried`          | The same version already stopped the server and was not installed    | `update now`, or wait for a newer version    |
| `cancelled`      | You cancelled that version                                           | The same                                     |
| `went-back`      | A new version did not work, so no newer server version is installed  | One update by hand, or the switch off and on |

`went-back` holds back every newer version of the server, also after a restart. It ends when an update you start goes
through, or when you turn the switch off and on. Cancelling an update does not end it, a newer browser client is still
applied, and going back by hand does not start it, while one that goes through also ends it.

Before a download, `disk` asks for room for the app twice and the data once. With the new app downloaded it asks for the
app once and the data once.

It never tries by itself a version you went back from. A download that fails is tried again at the next check. Turning it
off and on again forgets `tried`, `cancelled` and `went-back`.

## Updates: the browser client alone

A release of the browser client that this server can serve is put in place by itself, without a restart: the API keeps
running and no task stops. `update now` and `update when-idle` both do it at once when there is no newer server app.
With a newer server app, that is installed instead, and it brings its own copy. A browser client built for a newer
server is listed as coming with a server update.

`update back` returns the browser client to the version it replaced, when that was the last thing updated. Use it if the
new page is broken: a restart of the server does not lose it.

A tab that was open before keeps finding the files of the version it loaded, for 7 days and up to 200 MB of earlier
files. Right after a server update the app serves only its own copy; the earlier files come back with the next update of
the browser client.
The client app and the Android app carry their own copy, which this does not change.

## Updates: what is on disk

The updater (`rumo-updater`) replaces the app while the app is not running. It logs each step to
`<root>/logs/updater.log`.

During an update there are two `rumo-updater` processes. One does the work. The other waits for it and starts it again if
it dies; after three deaths it starts the installed app and ends. Before the app is replaced, it first waits up to 10
minutes for an old app that is still quitting; one that does not quit by then is left running, and the log says so. The
exception is a way back that is half done: the app is not started then, because the data may be half restored, and the
log says so.

A new version is accepted once it has stayed up for 30 seconds. One that dies before that is taken back. An app that does
not quit is stopped by force and nothing is replaced, so an update that gets stuck can take up to 5 minutes to give you
the server back.

| Path                                       | Holds                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| `<root>/updates/state.json`                | The journal: the update in progress and the last result                   |
| `<root>/updates/preferences.json`          | Auto-update and the versions held back after they failed                  |
| `<root>/updates/bin/rumo-updater`          | The copy of the updater that runs                                         |
| `<root>/updates/previous/<version>/`       | The app that was replaced, without `.app` in its name so it is not listed |
| `<root>/updates/started.json`              | What the new app reported to the updater                                  |
| `<root>/updates/downloads/`                | A download in progress, removed at the next start                         |
| `<root>/run/app.sock`                      | Where the running app answers the `update` commands                       |
| `<root>/web/current`                       | The link the API serves: the app's own browser client, or a newer one     |
| `<root>/web/releases/<version>/`           | A downloaded browser client, the one in use and the one it replaced       |
| `<root>/web/releases/<version>.carried`    | Which of its files are kept only for open tabs, and since when            |
| `<backups>/pre-update-<version>-<stamp>/`  | The data as it was before the update, the newest two                      |
| `<backups>/pre-upgrade-<version>-<stamp>/` | The data as it was before its format changed, the newest two              |
| `<data>.rumo-update-replaced/`             | What a version that failed had written, until the next good update        |
| `/Applications/.rumo-server-update/`       | The downloaded app, beside the installed one, until it is swapped in      |

`<root>/libexec` belongs to the Keychain helper. No update touches it.

## Updates: going back by hand

Needed only when neither app can do it, for example a new version that cannot run at all together with a power cut
before the updater gave up on it.

1. Quit the app and check that `pgrep -fl "Rumo Server.app"` and `pgrep -fl rumo-updater` print nothing. During an
   update there are two `rumo-updater` processes: give them up to 5 minutes to end,
   or 20 on an overloaded Mac.
2. Read the last lines of `<root>/logs/updater.log`, then remove `<root>/updates/state.json`, so that no update is
   resumed at the next start.
3. `mv "<app>" "<app>.failed"`, then `ditto "<root>/updates/previous/<version>" "<app>"`.
4. If `<root>/data-schema-version` differs from
   `<app>/Contents/Resources/resources/api/schema-version`, restore the newest `pre-update-<version>-<stamp>` copy as in
   "Restore from a backup", and write the app's schema version into `<root>/data-schema-version`.
5. Open the app and delete `<app>.failed`.

## Updates: the App Management permission

macOS can refuse a program that changes an app in `/Applications` (System Settings, Privacy & Security, App Management).
An ad-hoc signed app has no Team ID, so it is not exempt for sure. This was not measured. The updater is safe either way:
a refused swap changes nothing, the old app is started again and the result names the switch.

To measure it, at the Mac, on a copy of the app and never on the installed one:

1. Build twice with two different versions, `A` and `B` (`node tools/repo/src/stamp.ts <version>`, then
   `pnpm --filter @rumo/server-app run assemble --build` and `pnpm --filter @rumo/server-app bundle`). Keep both
   bundles, and discard what `stamp.ts` changed.
2. `ditto "<bundle A>" "/Applications/Rumo Server Test.app"`. Choose a root `R` and a free port, and write
   `{"port": <port>, "startAtLogin": false}` into `R/settings.json`.
3. `mkdir -p R/updates/previous/<B>` and `ditto "<bundle B>" R/updates/previous/<B>`. The test asks the app to go back
   from `A` to `B`, which swaps its bundle the same way an update does.
4. Write `R/updates/state.json`:

   ```json
   {
     "v": 1,
     "job": {
       "kind": "server",
       "when": "now",
       "by": "owner",
       "queuedAt": "2026-01-01T00:00:00.000Z",
       "step": "starting",
       "from": "<B>",
       "to": "<A>",
       "swap": {
         "app": "/Applications/Rumo Server Test.app",
         "staged": "/Applications/.rumo-server-update/<A>/Rumo Server.app",
         "dataDir": "R/data",
         "backupDir": "R/backups",
         "goingBack": "measuring the permission"
       }
     }
   }
   ```

5. `mkdir -p R/updates/bin` and copy `<bundle A>/Contents/Resources/resources/updater/rumo-updater` there.
6. Start the copy the way the Finder would, so that macOS holds the app responsible and not the terminal:
   `open -n --env RUMO_SERVER_ROOT=R "/Applications/Rumo Server Test.app"`. It quits at once and the updater swaps in
   `B`.
7. Note what appears on the screen, what `R/logs/updater.log` and the result in `R/updates/state.json` say, and the
   version in the bundle's `Info.plist`.
8. If it was refused, turn the switch on and repeat from step 2. Then repeat with a third build in place of `B`: does
   the permission hold for another ad-hoc build? The answer decides whether a Developer ID is needed.
9. Remove `/Applications/Rumo Server Test.app`, `/Applications/.rumo-server-update` if it is there, and `R`.

## 062: launchd relaunch

New macOS user only, release build installed in `/Applications`, `startAtLogin` left at its default.

1. Open the app once. `~/Library/LaunchAgents/dev.mloureiro.rumo-server.plist` exists.
2. Log out and log in again. The app is running (tray icon present) without being opened.
3. In a terminal run `pgrep -x rumo-server` and note the number, then `kill -9 <number>`.
4. Within about 10 seconds `pgrep -x rumo-server` prints a new number and the tray icon is back. The old
   API and worker processes (`pgrep -fl rumo-api`) are gone or replaced: no orphan of the killed run remains.
5. Click Quit. After 30 seconds `pgrep -x rumo-server` prints nothing.
6. Open the app, then open it a second time (`open -n "<app>"`). The second launch exits at once, the first keeps
   running and `pgrep -x rumo-server` prints one number 30 seconds later.
7. Log out while the app runs. After logging in the app starts once (a single `pgrep` number).

Expected: a crash or kill is relaunched in about 10 seconds with its orphans swept, and Quit, logout and a second
launch are not relaunched.

## 006: a clean Mac

A Mac (or a fresh macOS user and VM) with no Docker, Postgres, Node or Caddy installed and with `claude` and `gh`
signed in.

1. Copy the app to `/Applications` and open it. The tray icon appears and the API row reads `API: Running` within a
   minute.
2. Run entry 023 steps 1 to 4 and 7 to 8, the Connect window entry and entry 090.
3. `which docker psql node caddy` prints nothing before and after.

Expected: the app runs the board and the worker with nothing else installed.

## 084: plain files on disk

1. Open `apps/server-app/README.md` and read the section "What stays plain on disk".
2. It says that worker run logs and agent transcripts stay plain on disk outside the data folder and are protected by
   disk encryption only.

Expected: the README states it.

## Restore from a backup

1. Open the app, add a card to the board, choose Maintenance, then Back up now, and wait for `Last backup: just now` to appear in the tray.
2. Add a second card, then Quit.
3. In a terminal: `mv "<data>" "<data>.aside"` then `cp -R "<backups>/manual-<stamp>" "<data>"`. `<data>` and `<backups>`
   are `dataDir` and `backupDir` of the settings (`<root>/data` and `<root>/backups` by default); `<stamp>` is the newest
   folder.
4. Open the app. The first card is there and the second is gone.

Expected: the documented restore brings back the state at the backup.

## Uninstall

1. Quit the app. Run `"<app>/Contents/MacOS/rumo-server" --uninstall`. It lists what it removed: the launch
   agent (default root only) and the Keychain items, those made before the helper included. `<root>` is untouched.
2. In Keychain Access search `dev.mloureiro.rumo-server`: nothing is left, `.v2` items included. `~/Library/LaunchAgents` holds no
   `dev.mloureiro.rumo-server.plist`.
3. Run it again with `--delete-data` only when you want the app folder gone: `<root>` disappears, and a data or backup
   folder outside it is printed and left.
4. Drag `<app>` to the Trash.

Expected: a clean removal that keeps the data unless `--delete-data` is given.

## Step 13: install over the old local server

Follow `docs/manual/install.md`: it takes the owner from the release builds through the migration, the Set up window,
the worker and the clients to the final walk, and leaves the old local server and its data untouched.

# On phones, tablets and computers

[← Parlor's README](../README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screens/library-phone-dark.png">
  <img alt="The Library on a phone: Continue watching as a swipeable row, Next up below it, and the menu along the bottom." src="assets/screens/library-phone-light.png" width="260">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screens/film-phone-dark.png">
  <img alt="A film's page on a phone: the poster, year and length, then Play, Save on this device and Mark watched." src="assets/screens/film-phone-light.png" width="260">
</picture>

Phones and tablets use Parlor as an installed app or the Android app. Computers can use the desktop app, which plays what a browser can't.

## Installing as an app

Parlor installs as an app. It opens in its own window with the system's media controls.

- **Android**: Chrome's menu has **Install app**.
- **iPhone and iPad**: Safari's **Share → Add to Home Screen**.
- **A computer**: Chrome's and Edge's address bar has an install button (Settings → This device has one too).

Installing and saving for offline need Parlor's **https** address. A plain `http://` address on your home network works in the browser but can't install. To get an https address:

- Put Parlor behind a reverse proxy with a certificate (Caddy gets one on its own).
- Or run `tailscale serve` on the server and use its `https://` address.

The Android app (below) works over plain http too.

## The queue

Every song's and album's **⋯** has **Play next** and **Add to queue**. The queue button in the player shows it. On a phone a tap on the song's bar, or a swipe up, opens all that plays: the cover, a line to move along, previous and next, shuffle, repeat and the queue; a drag down or Back closes it.

- **Reorder**: drag a song by its grip, or move it with the arrow keys.
- **Remove**: take a song out.
- **Shuffle**: the song playing stays; turning it off puts the order back.
- **Repeat**: all, or one.
- **No pause between songs**: the next song loads while this one plays, so it starts the moment this one ends. It isn't sample-exact gapless, so live albums keep a tiny seam.
- **Kept on the device**: the queue is kept per person, and after a reload it's back, paused where it was.

## Saving for offline

These keep a copy in the browser's own storage on that device:

- **Music**: **⋯ → Save on this device** on an album or a song (yours from Jellyfin, or from your music folder).
- **Downloaded video**: the save button on a downloaded video (You → Downloaded).
- **Jellyfin film or episode**: **Save on this device**, one at a time, not a whole season.

With no network, or away from home without a way in, Parlor still opens: on **Saved for offline** (You → Saved for offline).

- **Music** plays in the player.
- **Videos** play with seeking.
- **Online too**: a song you saved plays from the device even online, and so does a saved film or episode.
- **In the Library's player**: a saved film or episode plays with seeking and the text subtitles saved beside it. Picture-based subtitles aren't saved, and the press says so.
- **Your place**: a place you reach in a film with no connection is kept on the device and goes to Jellyfin when Parlor reaches it again.
- **Interrupted downloads**: saving goes in pieces, so a download that breaks off carries on from where it stopped.
- **Space**: the page shows the space used; **Remove** frees it.
- **Conversions**: anything Jellyfin would have to convert (a song, a film or an episode) can't be saved as it is, and the press says why.

## The app itself

The app is kept on the device by a service worker.

- Online, Parlor's newest page always wins, and an open window says when a new Parlor is ready.
- Nothing with your data (searches, lists, streams) is kept by it.
- `OFFLINE=off` in `.env` makes every device's copy remove itself.

## The Android app

`scripts/build-android.sh` builds a signed release, `dist/parlor.apk`, and `dist/parlor.json` (its version) in Docker (Capacitor, every version pinned; about two minutes the first time).

- **Later builds**: they install over it, keeping what's saved. The version is the build's date and commit, and a newer build always counts as an update.
- **Start over**: `--clean` starts over with a new signing key, which means uninstalling the old app first. The key lives in the Docker volume `parlor-android-gradle` (`parlor.jks`), the one an earlier debug build used when there is one: anyone who can read that volume can sign an update, so keep it as private as the server.
- **Download from Parlor**: copy `dist/parlor.apk` and `dist/parlor.json` into the data folder's `apps/`. Anyone signed in then finds it, with its version and size, in **Settings → This device** (and at `/api/app/android.apk`); the app asks `/api/app/android` for the newest version. In an Android phone's browser the panel leads with **Download the Android app**, and, when the browser offers to install the website, that is a second button, **Install the web version instead**. (Chrome's menu item *Install app* is always the website.)
- **Install**: put it on the phone, or download it from Parlor on the phone (allow installing from your browser or file manager).
- **Stays signed in**: after you sign in with a password the app asks Parlor for a device token and keeps it sealed with a key in the Android Keystore, which never leaves the phone. When the app's session has expired, it trades the token for a new one and opens signed in, with no password. Signing out, **You → Devices → Remove**, signing out everywhere or a new password on another device ends it, and the app asks for the password again. A token nobody uses for a year stops working. It is stored hashed on the server, and a TV's pairing code is not one.
- **Updates**: when the server's build is newer than the app, the app says so once and **Settings → This device** has **Download the update**; the app fetches it (signed in), and Android asks to install it when it's here (the first time, whether Parlor may install apps). With another app in front by then, it asks when you come back. The app only passes on a file that is Parlor's app, signed with the same key as the one installed, and newer; anything else is deleted, and it says so.
- **Open it**: on your home network the app finds Parlor itself (it asks the addresses around its own at port 8800) and offers it to press. Or type the address: `192.168.1.20` is enough: at home the app tries the port, http and https itself. For an address outside your home, like `parlor.example.com`, it only tries https; one that has just http you type with `http://` in front, knowing that your password then crosses the internet unencrypted. An address you type with `https://` is never tried without it. When nothing answers, it says which part is wrong: the name, the port, the certificate or the network. Then sign in as usual.
- **Your own certificate authority**: the app trusts one you have installed in Android's settings, as a browser does.
- **How it works**: the app carries Parlor's page with it and passes its requests on to your server, so everything works as in the browser, saving for offline included, over plain http on your home network.
- **Back** closes what is open (a menu, a sheet, the queue, full screen), then goes to the page before, and leaves the app only from Home. A film or a song goes on.
- **Music**: it keeps playing with the screen off, with a media notification, lock-screen controls and headset buttons. It pauses for a call, and when the headphones are pulled out. Ten minutes into a pause the app lets the phone sleep; the notification stays until you swipe it away.
- **Films**: full screen hides the bars and turns the phone to the film's shape; the screen stays on while it plays. Leaving the app with a film playing keeps it in a small window (Android 8 and later; Android's settings for the app turn that off). Its name, picture and buttons are on the lock screen too.
- **Saving for offline** goes on with the screen off or another app in front, with a notification that says how far it is. Android asks once whether Parlor may show notifications; saving works without.
- **Share to Parlor**: a YouTube or Spotify link, or any words, from another app's share menu open Parlor's search with it.
- **Links**: `parlor://open#/jf` opens a page in the app; `parlor://connect?to=http%3A%2F%2F192.168.1.20%3A8800` fills in the address on the first start (plain http only for a home address: anywhere else it has to be typed).
- **After Android closed it in the background**, it opens on the page you were on.
- **What a TV plays**: on the lock screen and in the notifications too, with play, pause and the jumps sent to the TV (see [the remote](tv.md#the-remote)).
- **Switch servers**: **Settings → This device → Use another Parlor**.
- **On a TV**: signed in with a password, it becomes your account's TV, so your phone works it as a remote and other accounts add themselves from **You → Add a remote** (see [Adding someone's phone as a remote](tv.md#adding-someones-phone-as-a-remote)).
- **Android's version**: the app is built for Android 16 (`targetSdkVersion` 36) and runs on 7 to 17. Raising it to 37 needs the permission `ACCESS_LOCAL_NETWORK`, asked for before the first connection, or the app can't reach a Parlor at home.
- **To change the app**: its own code, manifest and icons are in `android/native`, and the page's half is `app/static/js/android.js` (only the app loads it). `scripts/build-android.sh --debug` builds one to try, with a throwaway key.
- **Tests**: `android/native/test` run in every build; `tests/ui_android.py` checks the page's half in a browser; `tests/live_android.py` checks the app on an Android emulator.

## iPhone and iPad

- A Home Screen app can stop playing when it's in the background or the screen locks.
- Safari may clear saved music and videos from a Home Screen app that hasn't been opened for a few weeks.

## The desktop app

For a computer that plays what the browser can't: a 4K HDR film, DTS or TrueHD sound, an odd container. The desktop app is the same Parlor in a window of its own.

- **Play** on a film or episode opens it in [mpv](https://mpv.io), which plays the original file as it is, with the computer's own video decoder.
- Nothing is converted, so the server does no work.
- The place is saved every ten seconds and when mpv closes, so Continue watching and Resume work as everywhere else.

### Getting it

`scripts/build-desktop.sh` builds it in Docker for Linux and the Raspberry Pi 4 and 5 (64-bit). Each file is 100 to 130 MB.

- **PC**: `dist/desktop/Parlor-x86_64.AppImage` and `Parlor-amd64.deb`.
- **Pi**: `Parlor-arm64.AppImage` and `Parlor-arm64.deb`.
- **Windows and macOS**: they build on GitHub (`.github/workflows/desktop.yml`: Actions → Desktop app → Run workflow, then download the run's artifacts). Those two are written but haven't been run yet, and aren't signed:
  - Windows asks **More info → Run anyway**.
  - macOS wants System Settings → Privacy & Security → **Open Anyway** the first time.

### Starting it

Open it, type Parlor's address (`http://192.168.1.20:8800`, or its https one) and sign in.

- It stays signed in; Settings → This device changes the address.
- A plain `http://` address is fine here, and saving for offline works with it.
- Music and YouTube play in the app's window, as in a browser.
- qBittorrent's own page and a gaming PC's stream open in your browser instead.
- On a TV (a Raspberry Pi behind one): start it with `--tv`, or `PARLOR_TV=1`, for the TV layout, full screen.
- If the AppImage won't start on Ubuntu 24.04 or later (it restricts the sandbox AppImages use), install the `.deb` instead.

### Installing mpv

- **Debian, Ubuntu and Raspberry Pi OS**: `sudo apt install mpv` (the `.deb` recommends it, so apt brings it along).
- **Fedora**: `sudo dnf install mpv`.
- **Arch**: `sudo pacman -S mpv`.
- **Windows**: `winget install mpv` or `scoop install mpv`, or put `mpv.exe` beside `Parlor.exe`.
- **macOS**: `brew install mpv`.

The app looks on the `PATH` (and Homebrew's folders); `PARLOR_MPV=/path/to/mpv` names another.

### How mpv runs

- **Hardware decoding**: it runs with `--hwdec=auto`, so it uses the graphics card's decoder when there is one (VA-API, NVDEC, D3D11, VideoToolbox, the Pi's V4L2) and the processor when there isn't.
- **Options**: `PARLOR_MPV_ARGS` adds options, for example `PARLOR_MPV_ARGS="--fs"` for full screen or `--hwdec=no` when a driver misbehaves.
- **Your config**: your own `mpv.conf` applies as usual.
- **Privacy**: your session reaches mpv over a private socket, never its command line.

### Without mpv

Nothing breaks.

- Films play in the window's own player, as in a browser.
- The mpv page has **Play here instead** too.
- A film saved on this device plays from the saved copy.

### Retro games in RetroArch

When this computer has [RetroArch](https://www.retroarch.com) and a core for a game's system, the game's card opens it there, at full speed with your own controller setup, instead of in the window. The game is fetched into a private folder that's removed when RetroArch closes.

Install RetroArch:

- **Debian, Ubuntu and Raspberry Pi OS**: `sudo apt install retroarch` plus cores (`libretro-nestopia`, `libretro-snes9x`, `libretro-gambatte`, `libretro-mgba`, `libretro-genesisplusgx`…).
- **Any system**: RetroArch's own **Online Updater → Core Downloader**.
- **Windows**: `winget install Libretro.RetroArch`.
- **macOS**: `brew install --cask retroarch`.
- **Unusual places**: `PARLOR_RETROARCH` names the program and `PARLOR_CORES` a folder of cores when they're somewhere unusual.

Your save travels with you when RetroArch has the same core Parlor's page uses, so the save means the same thing in both.

- **Start**: it comes from Parlor when the game starts.
- **Close**: it goes back when RetroArch closes (if Parlor can't be reached then, it's kept and sent before the next play).
- **Cores**: `fceumm` (NES; any NES core works), `snes9x`, `gambatte`, `mgba`, `genesis_plus_gx`, `smsplus`, `mupen64plus_next`, `melonds`, `pcsx_rearmed`, `mednafen_pce`, `fbneo`.
- **A different core**: the game's saves stay on that computer, and the game says so when it opens.
- **Save states**: they are RetroArch's own and never leave the computer.
- **No RetroArch, or no core for that system**: the game opens in the window, as in a browser.

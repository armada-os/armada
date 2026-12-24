# Armada Proton

Valve's Proton Experimental for ARM64, built from the tag pinned in `BASE.env` with Armada's patches (`PATCHES.md`) and game fixes (`game-fixes/`), and released through Armada Store.

## Games this fixes

Armada Proton fixes the following issues confirmed on the Proton Experimental build pinned in `BASE.env`. Other games with the same problems may benefit too.

- **Code Vein, Hogwarts Legacy, Persona 5 Strikers**: crashed or hung at launch.
- **Stellar Blade** and other games with the PlayStation PC SDK: crashed about 30 seconds in.
- **Halo: The Master Chief Collection, Age of Empires: Definitive Edition**: exited at launch after their first-run install.
- **Ori and the Will of the Wisps**: crashed about 50 seconds after start when the audio period is longer than 10 ms, as with PipeWire's default.
- **Immortals Fenyx Rising**: froze at the image calibration screen on first start.
- **Breath of Fire IV** and other games protected by Enigma Protector: closed right after the launcher's Game Start.
- **Batman: Arkham City GOTY**: hung during install, then crashed at start.
- **Hades II, Final Fantasy Tactics - The Ivalice Chronicles, The Witcher 3 (DirectX 12)**: refused to start on Adreno 740 and older.
- **Final Fantasy VII Rebirth**: refused to start.
- **Ratchet & Clank: Rift Apart**: graphics corruption, then a crash.
- **Slay the Spire 2**: black screen.
- **Diablo II: Resurrected**: hung at launch, then showed a black screen.
- **Jusant, RoboCop: Rogue City** and other Unreal Engine 5 games with Nanite: GPU hang at the first Nanite scene on Adreno 830.
- **Call of Duty: Black Ops III**: failed to start.
- **Crash Bandicoot N. Sane Trilogy**: crashed.
- **Monster Hunter Rise, Resident Evil 2** and other RE Engine games with REFramework: crashed.
- **Armored Core VI** and other games behind Easy Anti-Cheat that allow offline play: stopped at "Failed to load the anti-cheat module", as EAC has no ARM64 runtime. They now start offline without it.
- **Flexible Frosty** and other Construct 3 games exported for WebView2: asked for the WebView2 runtime and closed, and the controller didn't work.
- **Borderlands 2, Borderlands: The Pre-Sequel**: 2K's launcher never started the game.
- **Slay the Spire** and other Java games: hung on Steam's launch screen or crashed at start.
- **World of Warcraft: Forever** (Battle.net, as a non-Steam shortcut): the native ARM64 client closed at start, right after creating its graphics device.
- **Mafia: Definitive Edition**: froze on a black screen at start.
- **Beyond Good & Evil 20th Anniversary Edition**: crashed about 10 seconds after start.
- **Gunfire Reborn**: closed at start after a black screen.
- **Mafia III: Definitive Edition** failed to open a game window at startup.
- **XCOM: Enemy Unknown** quit about 40 seconds after launch.

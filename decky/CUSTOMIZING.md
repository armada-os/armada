# Adding apps and emulators

Armada Store and Armada Emulation also read files you add to hidden folders in your home, next to `~/.local/share/armada/turnip` for Turnip drivers:

| Plugin | Folder |
|---|---|
| Armada Store | `~/.local/share/armada/store/` |
| Armada Emulation | `~/.local/share/armada/emulation/` |

The files are in the same format as the ones the plugins ship, so a folder or file someone shares can be unzipped straight into place. The plugins see what you add, change or remove within a few seconds; there is nothing to restart. Delete a file or folder to take it out again. An app you installed from it stays listed until you uninstall it.

Anything that fails its checks is skipped, with the reason in the plugin's log (Decky's log for Armada Store or Armada Emulation). Links are not followed: the folders themselves must not be links, a linked file or folder is skipped, and a link anywhere inside an emulator folder skips that folder.

## Replacing what ships

An app or emulator folder with the id of one the plugin ships replaces it, in its place in the list. Delete the file or folder to get Armada's back. A replacement that fails its checks, or that this device would not offer (its `devices`, or a section that is not there), is skipped and Armada's stays. A replaced app updates from where the replacement says.

Some ids are the plugins' own and cannot be replaced: Armada Store apps that install into a fixed plugin folder (`install.dir`), and in Armada Emulation RetroArch, ES-DE and PICO-8. An emulator folder that replaces one must have the same `version` (the version of its setup layers, 1 if not given) or it is skipped: the version is recorded in the user's setup, so another one would stop or repeat Armada's own steps once the folder is gone.

If the app was installed another way than the replacement installs it (a Flatpak replaced by an AppImage, say), the plugin offers to replace that install, as it does when Armada changes how it packages an app.

Other clashes are skipped: an app whose id another file already added (the first file by name wins), and an emulator folder that claims an id (its own or one of its apps'), name, data folder, ES-DE name or ES-DE command already in use.

## Catalog files

Any `*.json` file in either folder is a catalog in the shipped format (`decky/armada-store/catalog-v1.json`): a `schemaVersion` of 1, a list of `categories` and a list of `apps`. Apps go in a shipped category or in one the file adds. Up to 64 files of up to 1 MiB each are read.

```json
{
  "schemaVersion": 1,
  "categories": [
    { "id": "community", "name": { "en": "Community" } }
  ],
  "apps": [
    {
      "id": "my-tool",
      "name": "My Tool",
      "summary": "What it does",
      "category": "community",
      "desktopCategory": "Utility",
      "icon": "https://example.com/my-tool.png",
      "install": {
        "type": "appimage",
        "releases": "https://api.github.com/repos/example/my-tool/releases/latest",
        "asset": "^my-tool-.*-aarch64\\.AppImage$",
        "filename": "MyTool.AppImage"
      }
    }
  ]
}
```

`desktopCategory` is the section of the desktop menu an AppImage is listed in, such as `Game` or `Utility`. An emulator's AppImage is in `Game` unless its app says otherwise.

Every install type the shipped catalogs use works here, and updates come the same way:

| `type` | Fields |
|---|---|
| `flatpak` | `ref`; optional `overrides`, `launchOptions` |
| `appimage` | `filename`, and either `releases` (a GitHub releases API URL) and `asset` (a pattern for the whole file name), with optional `checksum` and `version`, or `url`, a fixed HTTPS link to a rolling build. Optional `launchOptions` |
| `system` | `exec`, the absolute path of a program in the image; optional `launchOptions` |
| `deckyplugin` | `releases`, `asset`; optional `checksum`, `version`. No `dir`: the image's own plugin folders are not for added apps |
| `compattool` | `releases`, `asset`, `from` (`windows` for Proton builds); optional `path`, `checksum`, `version` |
| `turnip` | `releases`, `asset`; optional `path`, `checksum`, `version` |

### Steam library art

An app can give art for the Steam shortcut the plugin adds for it, as an `https://` link per slot:

```json
"art": {
  "capsule": "https://example.com/my-tool-capsule.png",
  "hero": "https://example.com/my-tool-hero.jpg",
  "logo": "https://example.com/my-tool-logo.png",
  "wide": "https://example.com/my-tool-wide.jpg",
  "icon": "https://example.com/my-tool-icon.png"
}
```

| Slot | What Steam shows | Suggested size |
|---|---|---|
| `capsule` | The portrait cover in the library grid | 600x900 |
| `hero` | The banner across the top of the game's page | 1920x620 |
| `logo` | The title drawn over the banner; use a PNG with transparency | about 640x360 |
| `wide` | The landscape cover some library views use | 920x430 |
| `icon` | The small square next to the name in lists and menus | 256x256 |

- Every slot is optional, and takes a PNG or JPEG of at most 4 MiB. One that can't be used is skipped. Without an `icon`, the shortcut gets the app's own `icon`, unless that is an SVG.
- The art is set when the shortcut is made. **Refresh Artwork** in the app's menu sets it again, replacing any art you changed in Steam.
- Link to files that won't change or move, such as release assets.

## Emulator folders

Armada Emulation also reads emulator folders, laid out like the shipped ones in `decky/armada-emulation/emulators/`:

```
~/.local/share/armada/emulation/
  myemu/
    emulator.json
    settings.json
    layers/
      base.json
      home.json
      optimize.json
      layout.json
      controls/steamos-handheld.json
    stock/
      .config/myemu/config.ini
```

- The folder's name is the emulator's id, and `emulator.json` gives the same `id`.
- `emulator.json` has what the shipped ones have: `system` and an optional `shortSystem` for the settings list, the config paths per install variant, `esde` for ES-DE (see below), `backup` for extra files to back up, and `apps`, the catalog entries that install it. An app takes the emulator's id, name, summary and icon unless it gives its own; an emulator with no `apps` is listed while it is installed some other way.
- `settings.json`, optional, is the array of settings its page shows, as in the shipped folders. A setting tagged `common` is named by Armada, and so are its options tagged with a shared value that have no `label`; the rest need a `label`. A setting or one of its options with `apps` (a list of the emulator's app ids) shows only while one of those apps is installed, for an app that adds settings or values the others lack.
- `layers/` holds the setup layers, described in `decky/armada-emulation/emulators/README.md`.
- `stock/` holds each config file as the emulator first writes it, at its path under the home.
- A folder may hold up to 4096 files and folders, 32 levels deep, and 64 MiB, with no file over 8 MiB. Up to 256 emulator folders are read.

To check a folder before sharing it, including its apps and clashes with what ships, run `python3 scripts/validate-emulators.py <folder>` from `decky/armada-emulation` in a checkout of this repo.

### ES-DE

`esde` tells ES-DE how to find and run the emulator:

```json
"esde": {
  "emulator": "MYEMU",
  "findRules": { "staticpath": ["~/Applications/MyEmu*.AppImage"] },
  "commands": {
    "n64": { "MyEmu (Standalone)": "%EMULATOR_MYEMU% %ROM%" }
  }
}
```

- `emulator` is the name in `%EMULATOR_MYEMU%`, and `findRules` say where ES-DE looks for it, as in ES-DE's `es_find_rules.xml`.
- `commands` adds launch commands to ES-DE systems, by system name and then label. Each command runs `%EMULATOR_<emulator>%` and no other emulator. Labels must be new: one Armada or another folder already adds to the same system is a clash. A system ES-DE does not have needs a full system entry, which only Armada's shared data can give, so its commands are dropped.
- Added commands come after the shipped emulators' for the system and ahead of ES-DE's. Where Armada sets no default for the system, the first of these added commands whose emulator is installed leads it.
- An app in `apps` with its own `id` can carry an `esde` of its own, laid out the same, for a build ES-DE should list as a separate emulator (as Azahar RF is beside Azahar). Its commands count as installed only while that app is.
- ES-DE's files are rewritten when Armada Emulation starts, and while its panel is open, a few seconds after a folder is added, changed or removed.

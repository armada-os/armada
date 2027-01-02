# Steam library art

Art for Armada's own Store apps and emulators, one folder per app or emulator. Merging to main publishes it to `https://downloads.armadaos.dev/store/art/`, and an entry links to it there:

```json
"art": {
  "capsule": "https://downloads.armadaos.dev/store/art/dolphin/capsule.jpg"
}
```

Name each file for its slot, as a `.png` or `.jpg` that matches its contents. Use JPEG for the capsule, hero and wide slots, and PNG for the logo and icon. See [CUSTOMIZING.md](../../CUSTOMIZING.md#steam-library-art) for the slots and their sizes.

Replacing a file is fine: shortcuts get the new image on their next **Refresh Artwork**. Published files are never deleted, because older catalogs still link to them.

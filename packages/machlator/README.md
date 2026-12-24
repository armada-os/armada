# Machlator

[Machlator](https://github.com/K1rAQu/Machlator)'s arm64 Linux build, at the commit pinned in `BASE.env`, released through Armada Store as a Steam compatibility tool. Choosing it under a game's **Properties > Compatibility** makes Steam install the game's macOS depot and start the `.app` through Machlator.

It needs an Adreno 7xx or 8xx; the Store offers it on SM8550, SM8650 and SM8750 devices.

## Games confirmed to boot

On Armada's build, on an SM8750 device:

- A Short Hike
- Baldur's Gate 3
- BALL x PIT
- Cult of the Lamb
- Cyberpunk 2077
- Dave the Diver
- Dorfromantik
- DREDGE
- Fields of Mistria
- Hades II
- Inscryption
- Lies of P
- Loddlenaut
- Neva
- Nuclear Throne
- Retro City Rampage DX
- Sticky Business
- Stray
- TUNIC
- Ultros
- Valheim

## Building

`../build-local.sh machlator` builds upstream's cross image from `docker/` (upstream's `linux/docker`, with its `ubuntu:24.04` base pinned by digest) and runs `build.sh` in it. That fetches the pinned commit, applies `patches/` (`PATCHES.md`), runs upstream's cloud sync test, and runs upstream's `linux/build_linux.py --package`. The result is `out/machlator.tar.gz`, a `machlator/` tool folder, with its checksum and release notes.

## Bumping

1. Set `MACHLATOR_TAG` and `MACHLATOR_COMMIT` in `BASE.env`, and `VERSION` in `RELEASE.env` to `<upstream version>-1`.
2. If upstream changed `linux/docker`, the build stops; copy the new files into `docker/` and check what changed.
3. Drop the patches upstream has merged, and rebase the rest.

`.github/workflows/release-machlator.yml` updates the prerelease on every push to main and publishes a release when run by hand.

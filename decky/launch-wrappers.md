# Launch wrappers for Decky plugins

A Decky plugin can run its own wrapper in front of every game without editing Steam launch options. `armada-game-launch`, which Armada puts in every game's launch options, runs it.

## Declaring a wrapper

In `plugin.json`:

```json
"armada": { "launch": { "wrapper": "~/.local/share/my-plugin/launch.sh" } }
```

`~/` is the user's home. A relative path is taken from the plugin's folder. A missing or non-executable file is skipped, and so is a plugin that is disabled in Decky.

On each launch, `armada-game-launch` runs `wrapper1 wrapper2 armada-game-launch <game command>`, in plugin folder order. Armada's own per-game settings are applied after the wrappers.

## Detecting support

`/usr/share/armada/plugin-features` lists one feature per line. This feature is `launch.wrapper`. If the file is missing or does not list the name, it is not supported. A breaking change gets a new name.

When `launch.wrapper` is listed:

- Do not read, write or repair Steam launch options for the wrapper. Armada runs it for every game. Keep per-game choices in the plugin, and let the wrapper pass through for games the user has not set up.
- Armada Control removes a declared wrapper from launch options that an older version of the plugin wrote.

When it is not listed, use launch options as on any other system.

## Wrapper rules

- End with `exec "$@"`, with the arguments unchanged. If a wrapper fails after it starts, the game does not start.
- Keep the environment. Add to it or change what the plugin needs, but do not clear it.
- Pass straight through when the game is not set up for the plugin.
- Tolerate running twice in one launch. An old launch option can still be present.
- Add to `WINEDLLOVERRIDES` instead of replacing it.

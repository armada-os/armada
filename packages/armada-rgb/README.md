# Armada RGB

`armada-rgb` controls RGB LEDs exposed through Linux's multicolor or individual
channel LED interfaces. It detects the device-tree model and loads the matching
hardware profile from `/usr/share/armada-rgb/profiles.json`.

The first version supports a solid color, brightness, persistent off, and
restoring the saved configuration:

```text
armada-rgb get
armada-rgb set --color FF8000 --brightness 25
armada-rgb off
armada-rgb apply
armada-rgb watch
armada-rgb supported
```

Settings are saved to `/etc/armada/rgb.json` after the hardware was
updated successfully. `armada-rgb watch` polls display brightness every 200 ms
by default and reapplies the settings when the brightness percentage changes.
The system image runs it as `armada-rgb-brightness-watch.service`. Only LED
names declared by the matched profile are used.
Profiles using the `channels` backend provide explicit target mappings such as
`red=l:r1`.

Profiles can provide conditional red, green, and blue channel reductions. The
saved correction can be changed with `armada-rgb set --correction`.

The versioned catalog groups exact device-tree model names with a `channels` or
`multicolor` backend, its target list, and an optional default correction.

For tests, the profile catalog and device model paths can be overridden with
`ARMADA_RGB_PROFILES_PATH` and `ARMADA_RGB_MODEL_PATH`.

## Charging LED

On the Odin 3, open **Armada Control > RGB > Charging LED** to turn the
charging indicator on or off. When enabled, it shows orange while charging
and green when full. The stick lighting has its own settings.

Use `armada-rgb charging-led` to read the preference and
`armada-rgb charging-led --enabled false` to turn the indicator off.
Use `--enabled true` to restore automatic charging colors.
Use the **Brightness** slider or `armada-rgb charging-led --brightness 30`
to adjust the indicator. A setting of 0 turns the light off. Settings
from 1 to 100 cover 3% to 100% of normal charging brightness.
The trigger keeps that level when the battery changes state. Turning the
indicator off and back on restores its previous brightness.

Armada saves both settings in `/etc/armada/charging-led.json` and reapplies
them when the LED registers or its charging trigger activates, and before
and after suspend. The slider appears when the active kernel exposes
charging trigger brightness.

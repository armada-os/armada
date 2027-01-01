# Device controller drawings

Reference for drawing each supported device in Steam's controller screens.
Drawings live in `devices/<ARMADA_DEVICE_ID>.svg`.

Supported devices: <https://armadaos.dev/devices/supported-devices/>

## Adding a drawing

1. Use front and top views to draw the device to scale. Get the body and
   screen dimensions from the maker's spec sheet.
2. Draw it yourself. Do not copy vendor or community artwork.
3. Draw the top edge above the front, and back buttons dashed over the screen.
4. Label buttons with what the device sends to Steam (XInput names, L4 and R4
   for the back buttons), not with the printed caps.
   Use outline [Lucide](https://lucide.dev) icons (ISC, `LICENSE.lucide`) and
   [Inter](https://rsms.me/inter/) letters (OFL, `LICENSE.inter`, from
   `@fontsource/inter`).
   Do not use Valve's glyphs.
5. Name parts with the ids in the next table.

### Part ids

Face and D-pad ids name the position, not the printed letter.

| Id | Steam input |
| --- | --- |
| `face-south`, `face-east`, `face-west`, `face-north` | A, B, X, Y |
| `dpad-up`, `dpad-down`, `dpad-left`, `dpad-right` | D-pad |
| `left-stick`, `right-stick` | Sticks |
| `l1`, `r1`, `l2`, `r2` | Bumpers and triggers |
| `front-l1`, `front-r1` | Bumper edges seen from the front |
| `view`, `options` | Select, Start |
| `home`, `back` | Steam, Quick Access |
| `paddle-left`, `paddle-right` | L4, R4 |

## Button mapping on Armada

Devices with a Nintendo layout send XInput by position, so the printed letters
do not match what Steam reads:

| Printed cap | Position | Steam reads |
| --- | --- | --- |
| B | bottom | A |
| A | right | B |
| Y | left | X |
| X | top | Y |

InputPlumber maps in `system_files/usr/share/inputplumber`:

| Capability map | Devices | Notes |
| --- | --- | --- |
| `rsinput1` | AYN, Retroid Pocket Duo | Back buttons M1, M2 send L4, R4. Back sends Quick Access |
| `ayaneo_mcu_xbox` | Pocket EVO, Pocket S 2K | |
| `ayaneo_mcu_japanese` | Pocket ACE, Pocket DMG | |
| `ayaneo_pocket_micro2` | Pocket MICRO 2 | |
| `air_y_pro_mcu` | AIR Y Pro | Written to map by printed letter; check on hardware |
| `pocket_max_mcu` | Pocket Max | |
| `sm7750_rp_duo_lite_plus_mcu` | Retroid Pocket Duo Lite Plus | |

## Showing a drawing in Steam

1. Save it as `devices/<device id>.svg`, using the id from `ARMADA_DEVICE_ID`.
2. Add it to `devices/index.ts`.

The layout settings and launch screens hide the top edge and anything marked
`armada-label` (letters and icons) or `armada-back` (parts on the back). Keep a
`screen` rect and a hidden `pointer` group for the launch animations.

It then replaces Steam's drawing on the layout settings, input test and game
launch screens. Devices without a drawing keep Steam's.

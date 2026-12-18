# Known issues

Tested on the Switch OLED only. V1, V2 and Lite are untested; their issues
are unknown.

## Everywhere

- **Slow.** Boot takes about a minute to Steam (about 25 s of it is the
  system, the rest is Steam's interface starting); Steam's interface is
  sluggish; installing and starting games can take minutes. This is the
  hardware: four Cortex-A57 cores, 4 GB shared with the GPU, an SD card.
- **Some games do not run.** Windows games go through FEX (x86 to ARM) and
  Proton, on the NVK driver. Heavy or multithreaded games may crash, run out
  of memory or run at a few frames per second. Try the per-game FEX profile
  (Default or Compatible instead of Fast), another Proton version, a lower
  resolution and a 30 fps cap. Example: Undertale runs well; Cult of the
  Lamb reaches its menu but crashes when loading a save.
- **Sleep is not real sleep.** The power button blanks the screen and
  freezes the session; the battery keeps draining. `suspend_mode=deep` in
  `/etc/armada/sleep.conf` tries SC7, which mainline cannot resume from yet.
- **First Steam update at setup can end on a black screen.** Hold Power for
  12 s and boot again; setup then completes.
- **Steam's "Adaptive brightness" switch stays greyed out** (Valve hardware
  only). Use `enabled=1` in `/etc/armada/auto-brightness.conf` instead.
- **Gyro axis order** was checked for up and down only. If aiming moves the
  wrong way, set `imu_matrix=` in `/etc/armada-switch/joycon-procon.conf`
  (nine values, row by row, mapping the sensor's axes to the controller's).
- **Docked output** to a TV is not set up.

## Switch OLED

- **SD card DDR200** needs a card that accepts the standard DDR200 switch
  command; others run at SDR104. hekate's "DDR200 disabled due to mainline"
  message refers to its own L4T path.
- **gamescope** sometimes logs a GPU trap (`INJECTED_BUNDLE_ERROR`) when it
  starts; it recovers.

## Not yet verified on V1, V2 and Lite

Panel rotation and size, touchscreen calibration, motion sensor axes,
Bluetooth (the OLED needed a device-tree fix for its clock), audio routing,
fan control, and the Lite's built-in controls as a Pro Controller.

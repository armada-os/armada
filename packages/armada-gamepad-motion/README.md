# Native gamepad

On boards whose rsinput device tree node has `native-gamepad`, games and Steam
read the rsinput gamepad itself. The driver provides the whole controller, and
InputPlumber does not start.

| Input | Sent by rsinput as |
|---|---|
| Left and right back paddle, with `back-paddles` in the device tree | A and B, or two back buttons for Steam Input |
| Bottom right button (`BTN_BACK`) | Guide, then A 80 ms later, Steam's Quick Access chord |

Steam Input remaps back paddles only on controllers it knows to have them, so
with `back-paddles` the gamepad reports itself as an Xbox One Elite. When a game
starts with Steam Input on, armada-control writes 1 to rsinput's `paddle_grips`
and the paddles become two back buttons. With Steam Input off, and outside games,
they send A and B, or the buttons chosen under Back Paddles in Armada Control's
Controller tab. armada-control saves that choice in `/etc/armada/paddles.conf`
and writes it to rsinput's `paddle_left` and `paddle_right` at every start.

## armada-gamepad-motion

Gyro and accelerometer for the native gamepad. The IMU sits behind the Snapdragon
Sensor Core, so this reads it through libssc (loaded at runtime, the same calls
as InputPlumber's SSC driver) and writes the samples into the motion sensors node
rsinput registers. SDL and Steam pair that node with the gamepad because both
report the same uniq.

It runs on devices whose profile sets `ARMADA_GAMEPAD_IMU_MATRIX`. That row-major
matrix rotates the sensor axes into SDL's (X right, Y top, Z toward the player).
Run `/usr/libexec/armada/armada-gamepad-motion --raw` with the device flat,
upright and on its left edge to measure it for a new board.

An optional per-unit accelerometer correction goes in
`/etc/armada/gamepad-imu.conf`:

```
ARMADA_GAMEPAD_ACCEL_OFFSET=-1.430,0.290,0.840
ARMADA_GAMEPAD_ACCEL_SCALE=1.0152,1.0089,0.9955
```

Both are sensor-axis values from a six-position calibration (each axis up and
down), applied as `(reading - offset) * scale` before the matrix.

Armada Control's gyro settings in `/etc/armada/gyro.conf` apply here too, read
as `armada-ssc` reads them: `ARMADA_GYRO=0` forwards the accelerometer only
(desktop rotation keeps working), and `ARMADA_GYRO_CORRECTION`, the gyro
orientation, turns the gyro samples before the matrix. The accelerometer is not
turned by it, because it also turns the desktop. Changing either in Armada
Control restarts `armada-gamepad-motion` instead of InputPlumber.

Profiles that set `ARMADA_GAMEPAD_GYRO_AUTO_CALIBRATION=1` (Odin 3, Odin 3
Portal, Thor) learn the gyro's resting offset whenever the device holds still
and subtract it, as InputPlumber's `gyro_auto_calibration` did. This is the
stillness calibration from Julian "Jibb" Smart's
[GamepadMotionHelpers](https://github.com/JibbSmart/GamepadMotionHelpers)
(MIT, `LICENSE-GamepadMotionHelpers`), ported by way of Armada's InputPlumber
patch 0006. Stillness is judged against fixed noise floors of 4 deg/s and
0.01 g (GamepadMotionHelpers' `StillnessGyroDelta` and `StillnessAccelDelta`)
measured on the Odin 3 Portal, because the adaptive floors stop rising once
calibrated and ended below this sensor's resting noise. Turning too slow for
those floors is told apart by the gyro's 0.25 s averages, which may span at most
1.2 deg/s (0.8 at rest on the Portal).

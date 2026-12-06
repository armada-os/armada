import asyncio
import threading

import decky

from armada_control.calibration import (
    begin_session,
    controller_state,
    end_session,
    reset_calibration_params,
    save_calibration,
    start_recording,
)
from armada_control.config import (
    build_about_config,
    build_config,
    build_controller_config,
    build_device_config,
    build_experimental_config,
    build_initial_config,
    build_profiles_config,
)
from armada_control.controller import set_controller_type
from armada_control.power import save_power_config, save_power_profile
from armada_control.rgb import get_rgb, set_rgb
from armada_control.steam import (
    compat_mapped_appids,
    installed_games,
    shader_compile_progress,
    erase_shader_caches,
    expect_shader_compile,
    shader_caches_size,
    skip_shader_compile,
    stop_shader_compile,
    watch_shader_compile,
)
from armada_control.system import (
    bottom_screen_active,
    reapply_perf,
    panel_calibration,
    panel_rate,
    calibrate_panel,
    save_panel,
    set_panel,
    step_panel,
    restart_game_mode,
    set_bottom_screen_brightness,
    set_bottom_screen_enabled,
    set_companion_locked,
    get_sleep_logs_enabled,
    get_sleep_logs_status,
    set_mtp_enabled,
    set_desktop_mode,
    set_gyro_enabled,
    set_gyro_orientation,
    set_sleep_mode,
    set_sleep_logs_enabled,
    set_ssh_enabled,
    set_swipe_gestures_enabled,
)
from armada_control.tweaks import load_compat_applied, patch_tweaks, save_compat_applied, save_tweaks
from armada_control.fan_curves import get_state as get_fans_state, save_all as save_fan_curves, save_charging_pwm
from armada_control.fan_sensors import get_current_temp


class Plugin:
    _watching = None

    async def _main(self):
        loop = asyncio.get_running_loop()
        self._watching = threading.Event()

        def emit(progress):
            asyncio.run_coroutine_threadsafe(decky.emit("shader_compile_progress", progress), loop)

        threading.Thread(target=watch_shader_compile, args=(emit, self._watching.is_set),
                         daemon=True).start()

    async def _unload(self):
        if self._watching is not None:
            self._watching.set()

    # Offload blocking work to a thread so a slow call can't stall Decky's asyncio loop.
    async def get_config(self):
        return await asyncio.to_thread(build_config, False)

    async def get_initial_config(self):
        return await asyncio.to_thread(build_initial_config)

    async def get_profiles_config(self):
        return await asyncio.to_thread(build_profiles_config)

    async def get_controller_config(self):
        return await asyncio.to_thread(build_controller_config)

    async def get_device_config(self):
        return await asyncio.to_thread(build_device_config)

    async def get_experimental_config(self):
        return await asyncio.to_thread(build_experimental_config)

    async def get_about_config(self):
        return await asyncio.to_thread(build_about_config)

    async def get_installed_games(self):
        return await asyncio.to_thread(installed_games)

    async def get_shader_compile_progress(self):
        return await asyncio.to_thread(shader_compile_progress)

    async def skip_shader_compile(self, appid):
        return await asyncio.to_thread(skip_shader_compile, str(appid))

    async def erase_shader_caches(self, appid=None):
        return await asyncio.to_thread(erase_shader_caches, None if appid is None else str(appid))

    async def get_shader_caches_size(self, appid=None):
        return await asyncio.to_thread(shader_caches_size, None if appid is None else str(appid))

    async def expect_shader_compile(self, appid):
        return await asyncio.to_thread(expect_shader_compile, str(appid))

    async def stop_shader_compile(self, appid):
        return await asyncio.to_thread(stop_shader_compile, str(appid))

    async def get_compat_mapped_appids(self, tool):
        return await asyncio.to_thread(compat_mapped_appids, tool)

    async def save_power_config(self, data):
        await asyncio.to_thread(save_power_config, data)
        return await self.get_config()

    async def save_power_profile(self, profile_id, profile):
        await asyncio.to_thread(save_power_profile, profile_id, profile)
        return await self.get_config()

    async def save_tweaks(self, data):
        await asyncio.to_thread(save_tweaks, data)
        return await self.get_config()

    async def patch_tweaks(self, changes):
        return {"tweaks": await asyncio.to_thread(patch_tweaks, changes)}

    async def get_compat_applied(self):
        return await asyncio.to_thread(load_compat_applied)

    async def save_compat_applied(self, appids, proton_default=None):
        return await asyncio.to_thread(save_compat_applied, appids, proton_default)

    async def set_swipe_gestures_enabled(self, enabled):
        return await asyncio.to_thread(set_swipe_gestures_enabled, enabled)

    async def set_ssh_enabled(self, enabled):
        return await asyncio.to_thread(set_ssh_enabled, enabled)

    async def set_gyro_enabled(self, enabled):
        return await asyncio.to_thread(set_gyro_enabled, enabled)

    async def set_gyro_orientation(self, orientation):
        return await asyncio.to_thread(set_gyro_orientation, orientation)

    async def set_mtp_enabled(self, enabled):
        return await asyncio.to_thread(set_mtp_enabled, enabled)

    async def get_panel_calibration(self):
        return await asyncio.to_thread(panel_calibration)

    async def get_panel_rate(self):
        return await asyncio.to_thread(panel_rate)

    async def calibrate_panel(self):
        return await asyncio.to_thread(calibrate_panel)

    async def step_panel(self, attr, direction):
        return await asyncio.to_thread(step_panel, attr, direction)

    async def set_panel(self, attr, value):
        return await asyncio.to_thread(set_panel, attr, value)

    async def save_panel(self, attr):
        return await asyncio.to_thread(save_panel, attr)

    async def set_bottom_screen_enabled(self, enabled):
        return await asyncio.to_thread(set_bottom_screen_enabled, enabled)

    async def set_bottom_screen_brightness(self, brightness):
        return await asyncio.to_thread(set_bottom_screen_brightness, brightness)

    async def set_companion_locked(self, locked):
        return await asyncio.to_thread(set_companion_locked, locked)

    async def get_bottom_screen_active(self):
        return await asyncio.to_thread(bottom_screen_active)

    async def set_desktop_mode(self, value):
        return await asyncio.to_thread(set_desktop_mode, value)

    async def set_sleep_mode(self, value):
        return await asyncio.to_thread(set_sleep_mode, value)

    async def get_sleep_logs_enabled(self):
        return await asyncio.to_thread(get_sleep_logs_enabled)

    async def get_sleep_logs_status(self):
        return await asyncio.to_thread(get_sleep_logs_status)

    async def set_sleep_logs_enabled(self, enabled):
        return await asyncio.to_thread(set_sleep_logs_enabled, enabled)

    async def reapply_perf(self):
        return await asyncio.to_thread(reapply_perf)

    async def restart_game_mode(self):
        return await asyncio.to_thread(restart_game_mode)

    async def set_controller_type(self, value):
        return await asyncio.to_thread(set_controller_type, value)

    async def get_rgb(self):
        return await asyncio.to_thread(get_rgb)

    async def set_rgb(self, enabled, link_brightness, color, saturation, max_brightness, brightness):
        return await asyncio.to_thread(
            set_rgb,
            enabled,
            link_brightness,
            color,
            saturation,
            max_brightness,
            brightness,
        )

    async def get_controller_state(self):
        return await asyncio.to_thread(controller_state)

    async def start_calibration_recording(self):
        return await asyncio.to_thread(start_recording)

    async def save_calibration(self):
        return await asyncio.to_thread(save_calibration)

    async def reset_calibration(self):
        return await asyncio.to_thread(reset_calibration_params)

    async def begin_calibration_session(self, token=None):
        return await asyncio.to_thread(begin_session, token)

    async def end_calibration_session(self, token=None):
        return await asyncio.to_thread(end_session, token)

    async def get_fans_state(self):
        return await asyncio.to_thread(get_fans_state)

    async def save_fan_curves(self, fan_curves, deleted=None):
        return await asyncio.to_thread(save_fan_curves, fan_curves, deleted)

    async def set_charging_fan_pwm(self, pwm):
        return await asyncio.to_thread(save_charging_pwm, pwm)

    # Polled separately from get_fans_state -- see hooks/useCurrentTemp.
    async def get_current_temp(self):
        return await asyncio.to_thread(get_current_temp)

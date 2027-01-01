import os
import zipfile

from armada_apps.shortcuts import check_path, ensure_user_executable, shortcut_spec

from .android import ANDROID_COMPAT_TOOL
from . import android


def prepare_shortcut(path):
    """Validate a user-picked file and return a Steam shortcut spec for it."""
    path = check_path(path)
    apk = _is_apk(path)
    if apk and not os.path.isdir(android.ANDROID_COMPAT_TOOL_DIR):
        raise ValueError("Android apps are not supported on this image")
    if not apk:
        ensure_user_executable(path)
    spec = shortcut_spec(path)
    if apk:
        spec["compatTool"] = ANDROID_COMPAT_TOOL
    return spec


def _is_apk(path):
    if not path.lower().endswith(".apk"):
        return False
    try:
        with zipfile.ZipFile(path) as apk:
            return "AndroidManifest.xml" in apk.namelist()
    except (OSError, zipfile.BadZipFile):
        return False

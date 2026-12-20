"""Armada Emulation: emulators and their setup. Importing this package
configures the shared engine in armada_apps for Emulation."""

from armada_apps.profile import configure

from . import actions, defs, detected, esde, setup, source
from .layout import PICO8

configure(
    name="armada-emulation",
    env="ARMADA_EMULATION",
    source=source,
    user_folder="emulation",
    protected_ids=frozenset((esde.APP_ID, PICO8["id"], *defs.PROTECTED)),
    after_install=setup.after_install,
    after_uninstall=setup.after_uninstall,
    next_task=setup.next_task,
    base_overrides=setup.BASE_OVERRIDES,
    payload_extra=setup.payload_extra,
    tasks=actions.APP_TASKS,
    kinds={detected.KIND: detected},
    extra_apps=detected.apps,
)

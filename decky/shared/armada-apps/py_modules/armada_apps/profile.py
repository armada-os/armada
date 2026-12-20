"""What makes this engine one plugin rather than another. Each plugin's
package calls configure() once at import, before anything else runs."""


class Profile:
    # Both required from configure().
    name = None  # logs, staging folders, the default state folder
    env = None  # prefix of the environment overrides tests use
    # The catalog in use: active() returns {"apps", "categories", "revision"};
    # an optional opened() runs when the panel asks for the catalog.
    source = None
    # Install types the plugin handles itself, by name. Each handler offers
    # installed_info(app), launch_command(app), install(app, cancel,
    # on_download) and uninstall(app); removable = False hides Uninstall.
    kinds = {}
    # Plugin work queued with the installs, by action name: each runs
    # task(app, cancel, on_progress(percent)) and returns a short message or None.
    tasks = {}
    extra_apps = staticmethod(lambda: [])  # apps from outside the catalog
    # The folder under ~/.local/share/armada whose *.json catalogs a user adds;
    # None reads none.
    user_folder = None
    hidden_ids = frozenset()  # never offered, retired or acted on
    protected_ids = frozenset()  # offered apps a user's catalog may not replace: the plugin's code depends on them
    reserved_categories = ()  # filled by the plugin itself, shown when the catalog lists them
    after_install = None  # setup run after every install or update
    after_uninstall = None  # run after every uninstall; a failure is only logged
    # next_task(app, action): a task to queue once an install is done, or None.
    next_task = None
    base_overrides = ()  # Flatpak overrides every install gets
    payload_extra = None  # extra per-app fields for the panel


profile = Profile()


def configure(**settings):
    for key, value in settings.items():
        if not hasattr(Profile, key):
            raise AttributeError(key)
        setattr(profile, key, value)

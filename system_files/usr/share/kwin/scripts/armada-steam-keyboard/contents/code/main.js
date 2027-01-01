const keyboardScreen = readConfig("Screen", "");
let shown = 0;

function fit(window) {
    const dedicated = workspace.screens.find(screen => screen.name === keyboardScreen);
    const screen = (dedicated ?? window.output).geometry;
    const current = window.frameGeometry;
    const width = Math.min(current.width, screen.width);
    const height = Math.min(current.height, screen.height);
    const x = Math.max(screen.x, Math.min(current.x, screen.x + screen.width - width));
    const bottom = screen.y + screen.height - height;
    const y = dedicated ? bottom : Math.max(screen.y, Math.min(current.y, bottom));
    if (current.x !== x || current.y !== y || current.width !== width || current.height !== height) {
        window.frameGeometry = { x, y, width, height };
    }
}

function report(event) {
    callDBus("org.kde.plasma.keyboard", "/SteamKeyboard", "org.kde.plasma.keyboard.Steam", event);
}

function watch(window) {
    // Steam translates the keyboard's title.
    if (window.resourceClass === "steam" && window.utility) {
        fit(window);
        window.frameGeometryChanged.connect(() => fit(window));
        window.closed.connect(() => {
            // Steam can open a new one before it closes the old one.
            shown--;
            if (shown === 0) {
                report("windowClosed");
            }
        });
        shown++;
        report("windowOpened");
    }
}

workspace.windowList().forEach(watch);
workspace.windowAdded.connect(watch);

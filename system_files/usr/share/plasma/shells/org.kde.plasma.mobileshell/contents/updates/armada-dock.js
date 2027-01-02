// Plasma runs each script in this folder once per user.
const oldDefault = [
    "org.mozilla.firefox.desktop",
    "io.github.kolunmi.Bazaar.desktop",
    "org.kde.dolphin.desktop",
    "steam.desktop"
];
const newDefault = [
    "org.mozilla.firefox.desktop",
    "org.kde.dolphin.desktop",
    "io.github.kolunmi.Bazaar.desktop",
    "org.kde.mobile.plasmasettings.desktop"
];

const homeScreens = desktops().filter(desktop => desktop.type === "org.kde.plasma.mobile.homescreen.folio");

for (const homeScreen of homeScreens) {
    homeScreen.currentConfigGroup = ["Folio"];

    // A saved "true" is not a choice: changing any other option saves it too.
    homeScreen.writeConfig("showFavoritesBarBackground", false);

    let apps = [];
    try {
        apps = JSON.parse(homeScreen.readConfig("favorites", "[]")).map(app => app.storageId);
    } catch (error) {}
    if (apps.join() === oldDefault.join()) {
        homeScreen.writeConfig("favorites",
            JSON.stringify(newDefault.map(app => ({storageId: app, type: "application"}))));
    }
}

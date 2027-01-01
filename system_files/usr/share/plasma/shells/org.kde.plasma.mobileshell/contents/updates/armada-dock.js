// Plasma runs this once per user. It gives home screens from earlier releases
// the dock that new ones get from org.kde.plasma.mobile.homescreen.folio.js.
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

    // On was the default, and changing any other option saved it as well
    homeScreen.writeConfig("showFavoritesBarBackground", false);

    // Only a dock that was never changed
    let apps = [];
    try {
        apps = JSON.parse(homeScreen.readConfig("favorites", "[]")).map(app => app.storageId);
    } catch (error) {
        print("Unreadable dock: " + error);
    }
    if (apps.join() === oldDefault.join()) {
        homeScreen.writeConfig("favorites",
            JSON.stringify(newDefault.map(app => ({storageId: app, type: "application"}))));
    }
}

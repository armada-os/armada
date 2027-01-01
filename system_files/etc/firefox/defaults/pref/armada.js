// Quitting from Steam kills Firefox, which counts as a crash. Restore tabs without asking.
pref("browser.sessionstore.max_resumed_crashes", -1);

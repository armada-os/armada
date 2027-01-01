const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../decky/armada-store');
const ts = require(path.join(root, 'node_modules/typescript'));
const code = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../decky/shared/armada-apps/src/lib/shortcuts.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
let added = 0, fail = true, created;
const set = [], cleared = [], removed = [], icons = [];
const overviews = new Set([123]);
const context = {
  exports: {},
  setTimeout, console: { warn() {} },
  require: (name) => {
    assert.equal(name, '../i18n');
    return { t: (key) => key };
  },
  window: {
    appStore: { GetAppOverviewByAppID: (appid) => overviews.has(appid) ? { appid } : null },
    SteamClient: { Apps: {
      AddShortcut: async () => { added++; return 123; },
      SpecifyCompatTool: async () => { if (fail) throw Error('temporary failure'); },
      SetCustomArtworkForApp: async (...args) => { set.push(args); },
      SetShortcutIcon: (...args) => { icons.push(args); },
      ClearCustomArtworkForApp: async (...args) => { cleared.push(args); },
      RemoveShortcut: (appid) => { removed.push(appid); overviews.delete(appid); },
    } },
  },
};
vm.runInNewContext(code, context);
const shortcuts = context.exports;
(async () => {
  const launch = { name: 'Example', exe: '/apps/base.apk', startDir: '/apps', launchOptions: '', compatTool: 'lepton_armada' };
  await assert.rejects(shortcuts.addToSteam(launch, undefined, id => { created = id; }), /temporary failure/);
  assert.equal(created, 123);
  fail = false;
  assert.equal(await shortcuts.addToSteam(launch, created), 123);
  assert.equal(added, 1);
  assert.equal(shortcuts.shortcutGameId(123), ((123n << 32n) | 0x02000000n).toString());

  // Art: a missing image or a failing slot costs only that slot.
  const images = { capsule: { data: 'Y2Fw', ext: 'png' }, hero: null, wide: { data: 'd2lkZQ==', ext: 'jpg' },
                   icon: { path: '/home/u/icon.png' } };
  assert.equal(await shortcuts.applyArt(123, ['capsule', 'hero', 'logo', 'wide', 'icon'], async slot => {
    if (slot === 'logo') throw Error('offline');
    return images[slot];
  }), 3);
  assert.deepEqual(set, [[123, 'Y2Fw', 'png', 0], [123, 'd2lkZQ==', 'jpg', 3]]);
  assert.deepEqual(icons, [[123, '/home/u/icon.png']]);

  // Removed while art downloads.
  set.length = 0;
  let release;
  const pending = shortcuts.applyArt(123, ['capsule'], () => new Promise(resolve => { release = resolve; }));
  shortcuts.removeFromSteam(123);
  assert.deepEqual(removed, [123]);
  assert.deepEqual(cleared, [[123, 0], [123, 1], [123, 2], [123, 3]]);
  release(images.capsule);
  assert.equal(await pending, 0);
  assert.deepEqual(set, []);
  console.log('Store shortcut tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

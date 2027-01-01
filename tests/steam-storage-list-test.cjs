const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../system_files/usr/libexec/armada/steam-storage-list"), "utf8");
const storage = script.match(/HIDE_DRIVES = """([\s\S]*?)"""/)[1];

const INTERNAL = 1;
const CARD = 2;
const USB = 3;
const drive = (id, unformatted = false) => ({ id, is_formattable: true, is_unformatted: unformatted });
const device = (drive_id, path, mount_paths = [], has_steam_library = false) => ({ drive_id, path, mount_paths, has_steam_library });
const system = ["/etc", "/sysroot", "/var/home"];

// The drives Steam shows as empty ones.
const listed = ({ drives, block_devices }) => drives
  .filter((d) => (d.is_formattable && d.is_unformatted) || !block_devices.some((b) => b.drive_id === d.id && b.has_steam_library))
  .map((d) => d.id);

function steam() {
  const queries = [];
  const listeners = new Set();
  const notify = (query) => { for (const listener of [...listeners]) listener({ query }); };
  const cache = {
    getAll: () => queries,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const context = vm.createContext({ g_ClanStore: { m_queryClient: { getQueryCache: () => cache } } });
  context.window = context;
  return {
    listeners,
    query(name, data, service = "SystemStorageService") {
      const query = {
        queryKey: [service, name],
        state: { data, isInvalidated: false },
        writes: 0,
        setData(next) { this.writes++; this.state = { data: next, isInvalidated: false }; notify(this); },
        invalidate() { this.state = { ...this.state, isInvalidated: true }; notify(this); },
      };
      queries.push(query);
      return query;
    },
    install: () => vm.runInContext(storage, context),
  };
}

test("only a card that does not hold the system is offered", () => {
  for (const [name, drives, devices, expected] of [
    ["internal with a new card", [drive(INTERNAL), drive(CARD, true)],
      [device(INTERNAL, "/dev/sda20", system), device(CARD, "/dev/mmcblk0")], [CARD]],
    ["internal with a library card", [drive(INTERNAL), drive(CARD)],
      [device(INTERNAL, "/dev/sda20", system), device(CARD, "/dev/mmcblk0p1", ["/run/media/card"], true)], []],
    ["running from the card", [drive(INTERNAL), drive(CARD)],
      [device(INTERNAL, "/dev/sda20"), device(CARD, "/dev/mmcblk0p3", system)], []],
    ["drive Steam calls not formattable", [{ ...drive(USB), is_formattable: false }], [device(USB, "/dev/sdg1")], []],
    ["new USB drive", [drive(USB, true)], [device(USB, "/dev/sdg")], []],
  ]) {
    const page = steam();
    const state = page.query("State", { drives, block_devices: devices, is_adopt_supported: true });
    page.install();
    assert.deepEqual([...listed(state.state.data)], expected, name);
    assert.equal(state.state.data.is_adopt_supported, true);
  }
});

test("a later answer is changed too, and only once", () => {
  const page = steam();
  const state = page.query("State", undefined);
  page.install();
  state.setData({ drives: [drive(INTERNAL)], block_devices: [device(INTERNAL, "/dev/sda20", system)] });
  assert.deepEqual([...listed(state.state.data)], []);
  assert.equal(state.writes, 2);
});

test("Steam asks again after a no", () => {
  const page = steam();
  const early = page.query("IsServiceAvailable", false);
  const other = page.query("IsServiceAvailable", false, "OtherService");
  page.install();
  assert.equal(early.state.isInvalidated, true);
  assert.equal(other.state.isInvalidated, false);
  early.setData(true);
  assert.equal(early.state.isInvalidated, false);
});

test("a restarted service does not listen twice", () => {
  const page = steam();
  page.install();
  page.install();
  assert.equal(page.listeners.size, 1);
});

test("a changed Steam fails the service and leaves the page alone", async () => {
  const page = steam();
  const state = page.query("State", undefined);
  const running = page.install();
  state.setData({ drives: "changed" });
  await assert.rejects(running);
  assert.equal(page.listeners.size, 0);
});

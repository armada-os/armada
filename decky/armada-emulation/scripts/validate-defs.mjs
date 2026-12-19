import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defsRoot = path.join(rootDir, "data", "defs");
const manifestPath = path.join(defsRoot, "manifest.json");
const layersRoot = path.join(rootDir, "data", "layers");
const esdeRoot = path.join(rootDir, "data", "es-de");

const validConfigTypes = new Set(["ini", "cfg", "kv", "toml", "yaml", "xml", "json", "spaced"]);

const readJson = async (filePath) => JSON.parse(await fs.readFile(filePath, "utf8"));

const fail = (message) => {
  throw new Error(message);
};

const assertString = (value, label) => {
  if (typeof value !== "string" || !value.trim()) {
    fail(`${label} must be a non-empty string`);
  }
};

const validateConfigType = (value, label) => {
  if (value === undefined) {
    return;
  }

  if (typeof value !== "string") {
    fail(`${label} must be a string when present`);
  }

  if (!validConfigTypes.has(value)) {
    fail(`${label} must be one of: ${Array.from(validConfigTypes).join(", ")}`);
  }
};

// The config keys a setting covers: its own, or one per entry in "properties".
const settingParts = (setting) => (Array.isArray(setting.properties)
  ? setting.properties.map((part) => ({ file: setting.file, section: setting.section, ...part }))
  : [setting]);

const deriveSettingKey = (setting, index) => {
  const first = settingParts(setting)[0] ?? {};
  const parts = [first.file, first.section, first.property]
    .filter((part) => typeof part === "string" && part.trim().length > 0);

  if (parts.length > 0) {
    return parts.join("::");
  }

  return `setting::${index}`;
};

const ensureExists = async (filePath, label) => {
  try {
    await fs.access(filePath);
  } catch {
    fail(`Missing ${label}: ${path.relative(rootDir, filePath)}`);
  }
};

// A setting tagged "common" is one the General page sets for every emulator;
// its tagged options name which common value each one stands for.
const validateCommonTags = (setting, label, common, seenCommon) => {
  if (setting.common === undefined) {
    return;
  }

  const values = common.get(setting.common);
  if (!values) {
    fail(`${label} common must be one of: ${Array.from(common.keys()).join(", ")}`);
  }
  if (seenCommon.has(setting.common)) {
    fail(`${label} maps common setting '${setting.common}' a second time`);
  }
  seenCommon.add(setting.common);

  for (const option of setting.options ?? []) {
    if (option.common === undefined) {
      continue;
    }
    for (const value of Array.isArray(option.common) ? option.common : [option.common]) {
      if (!values.has(value)) {
        fail(`${label} option '${option.label}' common value must be one of: ${Array.from(values).join(", ")}`);
      }
    }
  }
};

// One option gives every key's value, in order; null leaves that key alone.
const validateProperties = (setting, label) => {
  if (!Array.isArray(setting.properties) || setting.properties.length < 2) {
    fail(`${label} properties must list at least two keys`);
  }
  if (setting.property !== undefined || setting.defaultValue !== undefined) {
    fail(`${label} cannot mix properties with property or defaultValue`);
  }
  for (const part of setting.properties) {
    assertString(part?.property, `${label} properties property`);
    if (part.file !== undefined) {
      fail(`${label} properties must share the setting's file`);
    }
  }
  if (!Array.isArray(setting.options) || !setting.options.length) {
    fail(`${label} needs options`);
  }
  const ids = new Set();
  for (const option of setting.options) {
    assertString(option.value, `${label} option '${option.label}' value`);
    if (option.value === "custom" || ids.has(option.value)) {
      fail(`${label} option value '${option.value}' is reserved or used twice`);
    }
    ids.add(option.value);
    if (!Array.isArray(option.values) || option.values.length !== setting.properties.length
        || option.values.some((value) => value !== null && typeof value !== "string")
        || option.values.every((value) => value === null)) {
      fail(`${label} option '${option.label}' values must give each key a string or null`);
    }
  }
};

const romFolder = /^[a-z0-9][a-z0-9-]*$/;

const assertRelative = (value, label) => {
  assertString(value, label);
  if (value.startsWith("/") || value.split("/").includes("..")) {
    fail(`${label} must stay inside its folder`);
  }
};

const assertList = (value, label) => {
  if (value === undefined) return;
  if (!Array.isArray(value) || !value.length) fail(`${label} must be a non-empty array when present`);
  value.forEach((item, index) => assertRelative(item, `${label}[${index}]`));
};

// Where the emulator's files go under ~/Emulation/data/<folder>.
const validateHome = (emulator, filename) => {
  const home = emulator.home;
  if (!home || typeof home !== "object") fail(`${filename} home must be an object`);
  if (home.folder !== undefined && !(typeof home.folder === "string" && romFolder.test(home.folder))) {
    fail(`${filename} home folder must be lowercase letters, digits and dashes`);
  }
  if (home.roms !== undefined) {
    if (!Array.isArray(home.roms) || !home.roms.length) fail(`${filename} home roms must be a non-empty array`);
    home.roms.forEach((name, index) => {
      if (typeof name !== "string" || !romFolder.test(name)) fail(`${filename} home roms[${index}] is not a ROM folder name`);
    });
  }
  const listed = `layers/${emulator.id}/layout.json`;
  if (!Array.isArray(home.folders) || !home.folders.length) fail(`${listed} must be a non-empty array`);
  const seen = new Set();
  home.folders.forEach((entry, index) => {
    const where = `${listed}[${index}]`;
    if (!entry || typeof entry !== "object") fail(`${where} must be an object`);
    assertRelative(entry.path, `${where} path`);
    if (seen.has(entry.path)) fail(`${where} path is listed twice`);
    seen.add(entry.path);
    if (!["setting", "link"].includes(entry.by)) fail(`${where} by must be setting or link`);
    if (!["saves", "states", "data"].includes(entry.holds)) fail(`${where} holds must be saves, states or data`);
    if (entry.from !== undefined && entry.from !== null) assertRelative(entry.from, `${where} from`);
    if (entry.from === null && entry.by === "link") fail(`${where} has nothing to link from`);
    if (entry.file !== undefined && entry.file !== true) fail(`${where} file must be true when present`);
    if (entry.sync !== undefined && entry.sync !== true) assertList(entry.sync, `${where} sync`);
    for (const key of ["files", "saves", "states"]) assertList(entry[key], `${where} ${key}`);
    for (const key of Object.keys(entry)) {
      if (!["path", "by", "holds", "from", "file", "files", "saves", "states", "sync"].includes(key)) fail(`${where} has unknown key ${key}`);
    }
  });
  // An emulator's own folders are found from each variant's data root.
  if (home.folders.some((entry) => entry.from !== null)) {
    for (const [variant, paths] of Object.entries(emulator.paths ?? {})) {
      assertRelative(paths?.data, `${filename} paths ${variant} data`);
    }
  }
};

const validateEmulator = (emulator, filename, common) => {
  if (!emulator || typeof emulator !== "object") {
    fail(`${filename} must contain an object`);
  }

  assertString(emulator.id, `${filename} id`);
  assertString(emulator.name, `${filename} name`);
  if (emulator.system !== undefined) {
    assertString(emulator.system, `${filename} system`);
  }
  if (emulator.systems !== undefined) {
    if (!Array.isArray(emulator.systems) || !emulator.systems.length) {
      fail(`${filename} systems must be a non-empty array when present`);
    }
    emulator.systems.forEach((system, index) => assertString(system, `${filename} systems[${index}]`));
  }
  if (emulator.note !== undefined) {
    assertString(emulator.note, `${filename} note`);
  }

  assertString(emulator.configType, `${filename} configType`);
  validateConfigType(emulator.configType, `${filename} configType`);
  if (emulator.qtDefaults !== undefined && typeof emulator.qtDefaults !== "boolean") {
    fail(`${filename} qtDefaults must be true or false`);
  }
  validateHome(emulator, filename);

  // A setting's file must be one the emulator's paths name; otherwise the
  // backend would fall back to writing it into the main config.
  // Only single paths: the backend ignores lists when resolving a setting's file.
  const pathNames = new Set(Object.values(emulator.paths ?? {})
    .flatMap((variant) => Object.values(variant ?? {}))
    .filter((value) => typeof value === "string" && !value.includes("*"))
    .map((value) => path.posix.basename(value)));

  if (emulator.settings !== undefined) {
    if (!Array.isArray(emulator.settings)) {
      fail(`${filename} settings must be an array when present`);
    }

    const seenSettingKeys = new Set();
    const seenCommon = new Set();
    const owners = new Map();
    for (const [index, setting] of emulator.settings.entries()) {
      if (!setting || typeof setting !== "object" || Array.isArray(setting)) {
        fail(`${filename} each setting entry must be an object`);
      }

      const derivedKey = deriveSettingKey(setting, index);
      if (seenSettingKeys.has(derivedKey)) {
        fail(`${filename} duplicate derived setting identity '${derivedKey}'`);
      }
      seenSettingKeys.add(derivedKey);

      assertString(setting.label, `${filename} setting '${derivedKey}' label`);
      if (setting.properties !== undefined) {
        validateProperties(setting, `${filename} setting '${derivedKey}'`);
      }
      for (const part of settingParts(setting)) {
        const owned = deriveSettingKey(part, index);
        if (owners.has(owned)) {
          fail(`${filename} '${setting.label}' and '${owners.get(owned)}' both write '${owned}'`);
        }
        owners.set(owned, setting.label);
      }
      validateConfigType(setting.configType, `${filename} setting '${derivedKey}' configType`);
      validateCommonTags(setting, `${filename} setting '${derivedKey}'`, common, seenCommon);
      if (typeof setting.file === "string" && !pathNames.has(path.posix.basename(setting.file))) {
        fail(`${filename} setting '${derivedKey}' file is not one of the emulator's paths`);
      }
    }
  }

  validateMigrations(emulator, filename, pathNames);
};

// Migrations rerun after a restore, so each must leave a migrated config alone.
const validateMigrations = (emulator, filename, pathNames) => {
  const version = emulator.version ?? 1;
  if (!Number.isInteger(version) || version < 1) {
    fail(`${filename} version must be a positive integer`);
  }
  if (emulator.migrations === undefined) return;
  if (!Array.isArray(emulator.migrations)) {
    fail(`${filename} migrations must be an array`);
  }
  for (const [index, step] of emulator.migrations.entries()) {
    const where = `${filename} migrations[${index}]`;
    if (!step || typeof step !== "object" || Array.isArray(step)) {
      fail(`${where} must be an object`);
    }
    if (!Number.isInteger(step.version) || step.version < 2 || step.version > version) {
      fail(`${where} version must be between 2 and the def's version (${version})`);
    }
    assertString(step.file, `${where} file`);
    assertString(step.property, `${where} property`);
    if (!pathNames.has(path.posix.basename(step.file))) {
      fail(`${where} file is not one of the emulator's paths`);
    }
    if (step.section !== undefined && typeof step.section !== "string") {
      fail(`${where} section must be a string`);
    }
    if (step.values === undefined && step.moveTo === undefined) {
      fail(`${where} needs values or moveTo`);
    }
    if (step.moveTo !== undefined) {
      if (!step.moveTo || typeof step.moveTo !== "object" || Array.isArray(step.moveTo)
          || (step.moveTo.property === undefined && step.moveTo.section === undefined)) {
        fail(`${where} moveTo must name a section or property`);
      }
      for (const key of ["section", "property"]) {
        if (step.moveTo[key] !== undefined) assertString(step.moveTo[key], `${where} moveTo ${key}`);
      }
    }
    if (step.values !== undefined) {
      if (!step.values || typeof step.values !== "object" || Array.isArray(step.values)) {
        fail(`${where} values must map old values to new ones`);
      }
      const target = { section: step.moveTo?.section ?? step.section ?? "", property: step.moveTo?.property ?? step.property };
      const offered = new Set((emulator.settings ?? []).flatMap((entry) => {
        const at = settingParts(entry).findIndex((part) => (part.section ?? "") === target.section
          && part.property === target.property && path.posix.basename(part.file ?? "") === path.posix.basename(step.file));
        return at < 0 ? [] : (entry.options ?? []).map((option) => String(entry.properties ? option.values[at] : option.value));
      }));
      for (const [from, to] of Object.entries(step.values)) {
        if (typeof to !== "string") fail(`${where} values '${from}' must map to a string`);
        if (offered.has(from)) fail(`${where} remaps '${from}', which the setting still offers, so a rerun would change it again`);
      }
    }
  }
};

// What Armada adds to ES-DE's own systems and find rules (esde_files.py).
const validateEsde = async () => {
  const custom = await readJson(path.join(esdeRoot, "custom_systems.json"));
  assertString(custom.bundled, "es-de bundled");
  const isStringMap = (value) => value && typeof value === "object" && !Array.isArray(value)
    && Object.values(value).every((text) => typeof text === "string" && text.trim());
  for (const [name, rule] of Object.entries(custom["es_find_rules.xml"] ?? fail("es-de has no es_find_rules.xml"))) {
    const kinds = Object.keys(rule ?? {});
    if (!kinds.length || !kinds.every((kind) => ["systempath", "staticpath"].includes(kind))) fail(`es-de rule ${name} needs systempath or staticpath`);
    if (!kinds.every((kind) => Array.isArray(rule[kind]) && rule[kind].every((entry) => typeof entry === "string" && entry.trim()))) {
      fail(`es-de rule ${name} entries must be non-empty strings`);
    }
  }
  const fields = ["from", "default", "commands", "fullname", "path", "extension", "platform", "theme"];
  for (const [name, system] of Object.entries(custom["es_systems.xml"] ?? fail("es-de has no es_systems.xml"))) {
    if (!Object.keys(system ?? {}).length || !Object.keys(system).every((field) => fields.includes(field))) fail(`es-de system ${name} has unknown fields`);
    if (system.commands !== undefined && !isStringMap(system.commands)) fail(`es-de system ${name} commands must map labels to commands`);
    for (const field of fields.filter((field) => field !== "commands")) {
      if (system[field] !== undefined) assertString(system[field], `es-de system ${name} ${field}`);
    }
  }
  const settings = await readJson(path.join(esdeRoot, "es_settings.json"));
  for (const [key, value] of Object.entries(settings)) {
    if (!["boolean", "number", "string"].includes(typeof value)) fail(`es-de setting ${key} must be a boolean, number or string`);
  }
};

const run = async () => {
  await ensureExists(manifestPath, "defs manifest");
  const manifest = await readJson(manifestPath);

  assertString(manifest._version, "manifest _version");

  if (!Array.isArray(manifest.emulators)) {
    fail("manifest emulators must be an array");
  }
  assertString(manifest.common, "manifest common");
  const commonPath = path.join(defsRoot, manifest.common);
  await ensureExists(commonPath, `common settings definition '${manifest.common}'`);
  const commonDefs = await readJson(commonPath);
  if (!Array.isArray(commonDefs)) {
    fail("common settings definition must be an array");
  }
  const common = new Map();
  for (const entry of commonDefs) {
    assertString(entry?.id, "common setting id");
    assertString(entry.label, `common setting '${entry.id}' label`);
    common.set(entry.id, new Set((entry.options ?? []).map((option) => option.value)));
  }

  const seenEmulatorRefs = new Set();
  const seenIds = new Set();
  const seenNames = new Set();
  const seenFolders = new Map();
  for (const filename of manifest.emulators) {
    assertString(filename, "manifest emulator entry");
    if (seenEmulatorRefs.has(filename)) {
      fail(`Duplicate emulator manifest entry: ${filename}`);
    }
    seenEmulatorRefs.add(filename);

    const filePath = path.join(defsRoot, "emulators", filename);
    await ensureExists(filePath, `emulator definition '${filename}'`);
    const emulator = await readJson(filePath);
    // The Emulation home folders live beside the emulator's layers.
    if (emulator.home?.folders !== undefined) fail(`${filename} home folders belong in data/layers/${emulator.id}/layout.json`);
    const foldersPath = path.join(layersRoot, String(emulator.id), "layout.json");
    await ensureExists(foldersPath, `${emulator.id} layout`);
    emulator.home = { ...(emulator.home ?? {}), folders: await readJson(foldersPath) };
    validateEmulator(emulator, filename, common);
    // The backend finds emulators by name and the frontend by id.
    if (seenIds.has(emulator.id)) fail(`${filename} reuses emulator id '${emulator.id}'`);
    if (seenNames.has(emulator.name)) fail(`${filename} reuses emulator name '${emulator.name}'`);
    seenIds.add(emulator.id);
    seenNames.add(emulator.name);
    const folder = emulator.home.folder ?? emulator.id;
    if (seenFolders.has(folder)) fail(`${filename} uses the data folder of ${seenFolders.get(folder)}`);
    seenFolders.set(folder, filename);
    (emulator.cores ?? []).forEach((core, index) => {
      if (!Array.isArray(core.roms) || !core.roms.every((name) => typeof name === "string" && romFolder.test(name))) {
        fail(`${filename} cores[${index}] roms must be ROM folder names`);
      }
    });
  }
  for (const filename of await fs.readdir(path.join(defsRoot, "emulators"))) {
    if (filename.endsWith(".json") && !seenEmulatorRefs.has(filename)) {
      fail(`emulators/${filename} is not listed in the manifest`);
    }
  }
  for (const entry of await fs.readdir(layersRoot, { withFileTypes: true })) {
    if (entry.isDirectory() && !seenIds.has(entry.name) && (await fs.stat(path.join(layersRoot, entry.name, "layout.json")).catch(() => null))) {
      fail(`layers/${entry.name}/layout.json has no emulator`);
    }
  }

  await validateEsde();

  console.log("Defs validation passed.");
};

await run();

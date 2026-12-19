import { findModuleExport } from "@decky/ui";
import * as backend from "../backend";
import { getCurrentLocale } from "../i18n";
import type { Catalog, Status } from "../types";
import { displayVersion, isActive } from "./updates";

// Steam reads a custom tool's compatibilitytool.vdf only at startup, so a name
// written there is stale after an update. The UI fetches its tool list through
// CompatManager.GetCompatTools, so labels are applied to that response instead.

const GET_COMPAT_TOOLS = "CompatManager.GetCompatTools#1";

type ToolEntry = { name?: string; display_name?: string };
type Labels = Record<string, string>;

// Kept on the transport, so a reloaded plugin replaces the labels instead of
// wrapping the transport a second time. Each plugin built on this module
// publishes its own labels there and withdraws them when it unloads.
const WRAPPER = Symbol.for("armada.compatToolLabels");
const PUBLISHER = {};

type TransportState = {
  labels: Labels;
  publishers?: Map<object, Labels>;
  send?: (...args: any[]) => any;
  wrapper?: (...args: any[]) => any;
};

let labels: Labels = {};
let applied = false;
let unloaded = false;

function webpackRequire(): any {
  let loader: any;
  (window as any).webpackChunksteamui?.push([[Symbol("armada-store-compat")], {}, (r: any) => { loader = r; }]);
  return loader;
}

function transport(): any {
  const loader = webpackRequire();
  const id = Object.keys(loader?.m || {}).find((key) =>
    loader.m[key].toString().includes("Multiple attempts to set a default WebUI transport"),
  );
  if (!id) return undefined;
  for (const value of Object.values(loader(id))) {
    if (typeof value !== "function") continue;
    try {
      const candidate = (value as () => any)();
      if (typeof candidate?.GetDefaultTransport === "function") return candidate.GetDefaultTransport();
    } catch {
    }
  }
  return undefined;
}

// Makes the tool list Steam's UI caches refetch.
function invalidateToolList(): void {
  const loader = webpackRequire();
  const id = Object.keys(loader?.m || {}).find((key) => {
    const source = loader.m[key].toString();
    return source.includes("CCompatManager_StateChanged_Notification") && source.includes("invalidateQueries");
  });
  if (!id) return;
  for (const value of Object.values(loader(id))) {
    if (typeof (value as any)?.OnStateChanged === "function") (value as any).OnStateChanged();
  }
}

function relabel(tools: unknown, current: Labels): void {
  if (!Array.isArray(tools)) return;
  for (const tool of tools as ToolEntry[]) {
    const label = tool?.name ? current[tool.name] : undefined;
    if (label) tool.display_name = label;
  }
}

function publish(state: TransportState): void {
  state.labels = Object.assign({}, ...(state.publishers?.values() || []));
}

function wrapTransport(next: Labels): boolean {
  const target = transport();
  if (!target?.SendMsg) return false;
  if (!target[WRAPPER]) {
    const state: TransportState = { labels: {} };
    const send = target.SendMsg.bind(target);
    state.send = target.SendMsg;
    state.wrapper = async (name: string, ...rest: unknown[]) => {
      const response = await send(name, ...rest);
      const body = name === GET_COMPAT_TOOLS ? response?.Body?.() : undefined;
      if (typeof body?.toObject === "function") {
        const toObject = body.toObject.bind(body);
        body.toObject = (...args: unknown[]) => {
          const result = toObject(...args);
          relabel(result?.tools, state.labels);
          return result;
        };
      } else {
        // A caller's own response class decodes the tools into plain objects.
        relabel(body?.tools, state.labels);
      }
      return response;
    };
    target.SendMsg = state.wrapper;
    target[WRAPPER] = state;
  }
  const state: TransportState = target[WRAPPER];
  // A wrapper from an older build has no publishers; its labels are replaced.
  state.publishers ??= new Map();
  state.publishers.set(PUBLISHER, next);
  publish(state);
  return true;
}

// Takes this plugin's labels back off Steam's transport, keeping other plugins'.
// The last one out puts Steam's own SendMsg back, unless something wrapped it since.
function withdrawLabels(): void {
  const target = transport();
  const state: TransportState | undefined = target?.[WRAPPER];
  if (!state?.publishers?.delete(PUBLISHER)) return;
  // Before SendMsg goes back, so a request still in the wrapper gets the labels left.
  publish(state);
  if (!state.publishers.size && state.send && target.SendMsg === state.wrapper) {
    target.SendMsg = state.send;
    delete target[WRAPPER];
  }
  invalidateToolList();
}

// Tool name to the label Steam's UI should show for it. False while the
// labels wait for Steam's transport.
export function setCompatToolLabels(next: Labels): boolean {
  // A backend reply can land after the plugin unloaded.
  if (unloaded) return true;
  const changed = Object.keys({ ...labels, ...next }).some((key) => labels[key] !== next[key]);
  if (!changed && (applied || !Object.keys(next).length)) return true;
  labels = next;
  applied = wrapTransport(next);
  if (applied) invalidateToolList();
  return applied;
}

class CompatToolsRequest {
  serializeBinary(): Uint8Array {
    return new Uint8Array();
  }
}

class CompatToolsResponse {
  names: string[] = [];

  static deserializeBinaryFromReader(message: CompatToolsResponse, reader: any): void {
    while (reader.nextField()) {
      if (reader.isEndGroup()) break;
      if (reader.getFieldNumber() !== 1) {
        reader.skipField();
        continue;
      }
      reader.readMessage({}, (_entry: unknown, fields: any) => {
        while (fields.nextField()) {
          if (fields.isEndGroup()) break;
          if (fields.getFieldNumber() === 1) message.names.push(fields.readString());
          else fields.skipField();
        }
      });
    }
  }
}

// Internal names of the tools Steam has registered in this session.
export async function registeredCompatTools(): Promise<Set<string>> {
  await (window as any).App.WaitForServicesInitialized();
  const target = transport();
  const messageClass: any = findModuleExport((value: any) =>
    typeof value?.Init === "function"
    && typeof value?.InitFromObject === "function"
    && typeof value?.prototype?.SetBodyFields === "function",
  );
  if (!target?.SendMsg || !messageClass) throw new Error("Steam compatibility tool discovery is unavailable");
  const response = await target.SendMsg(
    GET_COMPAT_TOOLS, messageClass.Init(CompatToolsRequest), CompatToolsResponse,
    // Steam's CompatManager privilege level (1), executing in clientdll (2).
    { ePrivilege: 1, eClientExecutionSite: 2 },
  );
  if (!response.BSuccess()) throw new Error(`Steam compatibility tool discovery failed (${response.GetEResult()})`);
  return new Set<string>(response.Body().names);
}

// Installed compatibility tools, labelled with the release they are at.
export function syncCompatToolLabels(catalog: Catalog, status: Status): boolean {
  const next: Record<string, string> = {};
  for (const app of catalog.apps) {
    const info = status.installed[app.id];
    if (app.installType !== "compattool" || !info?.installed || info.owned === false) continue;
    const version = displayVersion(getCurrentLocale(), info.version, info.date);
    next[app.id] = version ? `${app.name} ${version}` : app.name;
  }
  return setCompatToolLabels(next);
}

let watching = false;
let watchRevision = 0;
const MAX_FAILURES = 20;

// A reloaded plugin's old module keeps running, so its watcher must end and
// its labels come off Steam's transport.
export function stopWatchingCompatTools(): void {
  unloaded = true;
  withdrawLabels();
}

// A job can finish after the panel is closed, so the labels follow it here.
export function watchCompatToolLabels(onStatus?: (status: Status) => void): void {
  watchRevision++;
  if (watching || unloaded) return;
  watching = true;
  (async () => {
    try {
      let catalog: Catalog | undefined;
      let failures = 0;
      while (!unloaded && failures < MAX_FAILURES) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        if (unloaded) return;
        try {
          const revision = watchRevision;
          const status = await backend.getStatus();
          if (!catalog || catalog.revision !== status.catalogRevision) {
            catalog = await backend.getCatalog();
          }
          if (unloaded) return;
          failures = 0;
          syncCompatToolLabels(catalog, status);
          onStatus?.(status);
          if (!status.jobs.some(isActive) && revision === watchRevision) return;
        } catch {
          failures++;
        }
      }
    } finally {
      watching = false;
    }
  })();
}

// For plugin load: the labels must be back before the panel is first opened.
// Steam's transport can come up after the plugin, so this waits for it too.
export async function restoreCompatToolLabels(attempts = 40): Promise<void> {
  for (let attempt = 0; attempt < attempts && !unloaded; attempt++) {
    try {
      const [catalog, status] = await Promise.all([backend.getCatalog(), backend.getStatus()]);
      if (syncCompatToolLabels(catalog, status)) return;
    } catch {
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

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
// wrapping the transport a second time.
const WRAPPER = Symbol.for("armada.compatToolLabels");

let labels: Labels = {};
let applied = false;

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

function wrapTransport(next: Labels): boolean {
  const target = transport();
  if (!target?.SendMsg) return false;
  if (!target[WRAPPER]) {
    const state: { labels: Labels } = { labels: {} };
    const send = target.SendMsg.bind(target);
    target.SendMsg = async (name: string, ...rest: unknown[]) => {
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
    target[WRAPPER] = state;
  }
  target[WRAPPER].labels = next;
  return true;
}

// Tool name to the label Steam's UI should show for it.
export function setCompatToolLabels(next: Labels): void {
  const changed = Object.keys({ ...labels, ...next }).some((key) => labels[key] !== next[key]);
  // Every plugin built on this module syncs; one with no Proton tools must
  // not clear the labels of the one that has them.
  if (!changed && (applied || !Object.keys(next).length)) return;
  labels = next;
  applied = wrapTransport(next);
  if (applied) invalidateToolList();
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

// Installed Proton tools, labelled with the release they are at.
export function syncCompatToolLabels(catalog: Catalog, status: Status): void {
  const next: Record<string, string> = {};
  for (const app of catalog.apps) {
    const info = status.installed[app.id];
    if (app.installType !== "proton" || !info?.installed) continue;
    const version = displayVersion(getCurrentLocale(), info.version, info.date);
    next[app.id] = version ? `${app.name} ${version}` : app.name;
  }
  setCompatToolLabels(next);
}

let watching = false;
let watchRevision = 0;
let unloaded = false;
const MAX_FAILURES = 20;

// A reloaded plugin's old module keeps running, so its watcher must end.
export function stopWatchingCompatTools(): void {
  unloaded = true;
}

// A job can finish after the panel is closed, so the labels follow it here.
// onStatus returns true when it needs a catalog fetched after fetchedAt.
export function watchCompatToolLabels(onStatus?: (catalog: Catalog, status: Status, fetchedAt: number) => boolean): void {
  watchRevision++;
  if (watching || unloaded) return;
  watching = true;
  (async () => {
    try {
      let catalog: Catalog | undefined;
      let fetchedAt = 0;
      let failures = 0;
      while (!unloaded && failures < MAX_FAILURES) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        if (unloaded) return;
        try {
          const revision = watchRevision;
          const status = await backend.getStatus();
          if (!catalog || catalog.revision !== status.catalogRevision) {
            fetchedAt = Date.now();
            catalog = await backend.getCatalog();
          }
          failures = 0;
          syncCompatToolLabels(catalog, status);
          if (onStatus?.(catalog, status, fetchedAt)) catalog = undefined;
          if (!status.jobs.some(isActive) && revision === watchRevision && catalog) return;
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
export async function restoreCompatToolLabels(attempts = 5): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const [catalog, status] = await Promise.all([backend.getCatalog(), backend.getStatus()]);
      syncCompatToolLabels(catalog, status);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

import { findModuleExport } from "@decky/ui";

// Steam's UI fetches its tool list through CompatManager.GetCompatTools.
const GET_COMPAT_TOOLS = "CompatManager.GetCompatTools#1";

// Only bodies of the form `return x` are called while searching, so the scan has no side effects.
const TRIVIAL_GETTER = /^function\s*[\w$]*\(\)\s*\{\s*return\s+[\w$]+\s*;?\s*\}$/;

function transportStoreOf(value: any): any {
  if (typeof value !== "function" || value.length !== 0) return undefined;
  if (!TRIVIAL_GETTER.test(Function.prototype.toString.call(value))) return undefined;
  let store: any;
  try {
    store = value();
  } catch {
    return undefined;
  }
  return typeof store?.GetDefaultTransport === "function"
    && typeof store?.SetDefaultTransport === "function" ? store : undefined;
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

const TIMEOUT_MS = 10000;

// Internal names of the tools Steam has registered in this session. Callers queue
// on the answer, so a call Steam never answers has to fail.
export function registeredCompatTools(): Promise<Set<string>> {
  return Promise.race([
    askSteam(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Steam compatibility tool discovery timed out")), TIMEOUT_MS)),
  ]);
}

async function askSteam(): Promise<Set<string>> {
  await (window as any).App.WaitForServicesInitialized();
  const target = transportStoreOf(findModuleExport((value: any) => !!transportStoreOf(value)))?.GetDefaultTransport();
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

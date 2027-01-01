"""Talk to Steam's interface through its debugging port."""
import http.client
import json

import websocket

# Answers with the next state that differs from the given one.
# "not ready" is a failed read while Steam is still creating its stores.
NEXT_STATE = """(async ({ stores, read }, state) => {
  try {
    for (;;) {
      const change = Promise.withResolvers();
      const stops = [];
      try {
        for (const store of stores()) {
          const mobx = Object.getOwnPropertySymbols(store).find((key) => key.description === "mobx administration");
          stops.push(store[mobx].observe_(change.resolve));
        }
        const now = read(state);
        if (now !== state) return now;
        await change.promise;
      } finally {
        stops.forEach((stop) => stop());
      }
    }
  } catch (error) {
    if (window.App?.GetServicesInitialized?.() === false) return "not ready";
    throw error;
  }
})"""


class NotReady(Exception):
    pass


def pages():
    connection = http.client.HTTPConnection("127.0.0.1", 8080, timeout=5)
    connection.request("GET", "/json")
    steam_pages = json.load(connection.getresponse())
    connection.close()
    return steam_pages


class Connection:
    """Runs JavaScript in Steam's interface. `name` is the page global that holds the pending answer."""

    def __init__(self, steam_pages, name):
        # Web pages opened in Steam can take the title, but not the address.
        [url] = [page["webSocketDebuggerUrl"] for page in steam_pages
                 if page["title"] == "SharedJSContext" and page["url"].startswith("https://steamloopback.host/")]
        self.name = name
        self.requests = 0
        # Chromium refuses origins it was not started to allow.
        self.socket = websocket.create_connection(url, timeout=5, suppress_origin=True)
        # An answer can take hours.
        self.socket.settimeout(None)

    def __enter__(self):
        return self

    def __exit__(self, *_error):
        # close() would wait for a reply that a crashed page never sends.
        self.socket.shutdown()

    def ask(self, expression):
        """Answer with the value of the expression, once its promise resolves."""
        self.requests += 1
        # Chromium loses the answer if nothing in the page holds the promise.
        self.socket.send(json.dumps({
            "id": self.requests,
            "method": "Runtime.evaluate",
            "params": {"expression": f"window.{self.name} = {expression}", "awaitPromise": True},
        }))
        reply = {}
        while reply.get("id") != self.requests:
            reply = json.loads(self.socket.recv())
        result = reply.get("result", {}).get("result", {})
        if "value" not in result:
            raise RuntimeError(result.get("description") or reply)
        return result["value"]


def states(steam_pages, name, watched):
    """Yield each new state. `watched` is JavaScript for an object with `stores()` to observe and `read(state)`."""
    with Connection(steam_pages, name) as steam:
        state = None
        while True:
            state = steam.ask(f"{NEXT_STATE}({watched}, {json.dumps(state)})")
            if state == "not ready":
                raise NotReady
            yield state

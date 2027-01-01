import { readFileSync } from "fs";
import deckyPlugin from "@decky/rollup";

// Bundles "x?raw" as text and "x?inline" as a woff2 data URL.
function inlineImports() {
  const marker = /\?(raw|inline)$/;
  return {
    name: "inline-imports",
    async resolveId(source, importer) {
      const query = source.match(marker);
      if (!query) return null;
      const file = await this.resolve(source.slice(0, query.index), importer);
      return file && `\0${file.id}${query[0]}`;
    },
    load(id) {
      const query = id.startsWith("\0") && id.match(marker);
      if (!query) return null;
      const path = id.slice(1, query.index);
      // Virtual modules are not watched on their own.
      this.addWatchFile(path);
      const data = readFileSync(path);
      const value = query[1] === "raw"
        ? data.toString("utf8")
        : `data:font/woff2;base64,${data.toString("base64")}`;
      return `export default ${JSON.stringify(value)};`;
    },
  };
}

export default deckyPlugin({ plugins: [inlineImports()] });

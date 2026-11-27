import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "client/index": "src/client/index.ts",
  },
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  // `better-auth` is a peer dependency and `zod` a regular dependency;
  // neither may be bundled into the output.
  deps: {
    neverBundle: ["better-auth", /^better-auth\//, "zod"],
  },
});

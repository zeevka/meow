// Node resolve hook for the unit tests: maps the "@/..." path alias from
// tsconfig.json to src/, and adds the .ts extension that imports leave out
// (as the bundler and TypeScript's "bundler" resolution allow).
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const srcRoot = new URL("../../src/", import.meta.url);
const extensions = [".ts", ".tsx", "/index.ts"];

function withExtension(baseHref) {
  for (const extension of extensions) {
    const candidate = `${baseHref}${extension}`;
    if (existsSync(fileURLToPath(candidate))) {
      return candidate;
    }
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const resolved = withExtension(new URL(specifier.slice(2), srcRoot).href);
    if (resolved) {
      return nextResolve(resolved, context);
    }
  }

  const isRelative = specifier.startsWith("./") || specifier.startsWith("../");
  if (isRelative && context.parentURL && !/\.[cm]?[jt]sx?$/.test(specifier)) {
    const resolved = withExtension(new URL(specifier, context.parentURL).href);
    if (resolved) {
      return nextResolve(resolved, context);
    }
  }

  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    // Packages imported by subpath without an exports map (next/server)
    // need the file extension under plain Node ESM.
    const isBareSubpath = !isRelative && !specifier.startsWith("node:") && specifier.includes("/");
    if (error?.code === "ERR_MODULE_NOT_FOUND" && isBareSubpath && !specifier.endsWith(".js")) {
      return nextResolve(`${specifier}.js`, context);
    }
    throw error;
  }
}

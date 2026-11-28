// The Vitest configuration of the GPU specs (*.gpu-spec.ts), run in a real Chrome: `npm run test:gpu`.
//
// The builder compiles the specs and the app's code itself and keeps every package out of what it compiles,
// listing them for Vite to pre-bundle in the browser. @fasterism/shared is TypeScript source in this
// workspace, which the pre-bundling takes for JavaScript: it is taken off that list and compiled here instead,
// file by file, as it is served. (Only plugins of this file reach the builder's test project, hence a plugin
// for both.)
import { transform } from 'esbuild';
import { defineConfig, type Plugin } from 'vitest/config';

const SHARED = '@fasterism/shared';

const sharedTypeScript: Plugin = {
  name: 'fasterism:shared-typescript',
  enforce: 'pre',
  config(config) {
    const deps = config.optimizeDeps ?? {};
    deps.include = (deps.include ?? []).filter((id) => id !== SHARED && !id.startsWith(`${SHARED}/`));
    deps.exclude = [...(deps.exclude ?? []), SHARED];
    config.optimizeDeps = deps;
  },
  async transform(code, id) {
    if (!/[\\/]shared[\\/]src[\\/][^?]*\.ts(\?|$)/.test(id)) return undefined;
    const compiled = await transform(code, { loader: 'ts', format: 'esm', target: 'es2022', sourcemap: true, sourcefile: id });
    return { code: compiled.code, map: compiled.map };
  },
};

export default defineConfig({ plugins: [sharedTypeScript] });

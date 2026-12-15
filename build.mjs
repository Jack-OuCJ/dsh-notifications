import { build } from 'esbuild'

await build({ entryPoints: ['src/index.ts'], outfile: 'lib/index.js', platform: 'node', target: 'node22', format: 'esm', bundle: true })
await build({
  entryPoints: ['src/client.tsx'], outfile: 'lib/client.js', platform: 'browser', target: 'es2022', format: 'cjs', bundle: true,
  external: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'],
  banner: { js: `window.__ModuleLoader__.load({id: 'dsh-notifications', factory: (require) => { const module = { exports: {} }; const exports = module.exports;` },
  footer: { js: `return module.exports; }});` },
})

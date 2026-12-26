import { build } from 'esbuild'
import { writeFileSync, readFileSync } from 'node:fs'
const compile = (entry, outfile) =>
  build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    external: ['playwright-core'],
    target: 'node24',
    outfile,
  })
await compile('src/service.ts', 'dist/service.cjs')
await compile('src/server.ts', 'plugin/server.cjs')
const js = await build({
  entryPoints: ['src/ui.tsx'],
  platform: 'browser',
  bundle: true,
  write: false,
  minify: true,
})
writeFileSync(
  'plugin/index.html',
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Engineering Team</title><style>${readFileSync('src/ui.css', 'utf8')}</style></head><body><div id="root"></div><script>${js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`,
)

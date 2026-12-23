import { build } from 'esbuild'
import { mkdir, cp, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import pngToIco from 'png-to-ico'
await mkdir('dist', { recursive: true })
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp('node_modules/pdfjs-dist/' + dir, 'dist/pdf/' + dir, {
    recursive: true,
  })
}
await sharp('assets/mark.svg').resize(512).png().toFile('dist/icon.png')
await writeFile('dist/icon.ico', await pngToIco('dist/icon.png'))
await build({
  entryPoints: ['src/main/main.ts', 'src/main/preload.ts'],
  platform: 'node',
  bundle: true,
  target: 'node24',
  external: ['electron'],
  format: 'cjs',
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
})
await writeFile(
  'dist/package.json',
  JSON.stringify({
    name: 'workspace-desktop',
    productName: 'Workspace',
    version: '1.0.0',
    main: 'main.cjs',
    author: 'Workspace',
    description: '客户资料、报价与回款工作台',
  }),
)

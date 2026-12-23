import { packager } from '@electron/packager'
import { readFile, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
const version = JSON.parse(
  await readFile('node_modules/electron/package.json', 'utf8'),
).version
let electronZipDir
if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
  const root = join(process.env.LOCALAPPDATA, 'electron', 'Cache')
  const file = 'electron-v' + version + '-win32-' + process.arch + '.zip'
  const expected = JSON.parse(
    await readFile('node_modules/electron/checksums.json', 'utf8'),
  )[file]
  for (const item of await readdir(root).catch(() => [])) {
    try {
      const hash = createHash('sha256')
        .update(await readFile(join(root, item, file)))
        .digest('hex')
      if (hash === expected) {
        electronZipDir = join(root, item)
        break
      }
    } catch {}
  }
}
const result = await packager({
  name: 'Workspace',
  dir: resolve('dist'),
  out: resolve('release'),
  platform: process.platform,
  arch: process.arch,
  asar: true,
  prune: false,
  overwrite: true,
  icon: process.platform === 'win32' ? resolve('dist/icon.ico') : undefined,
  electronVersion: version,
  electronZipDir,
  appBundleId: 'local.workspace.desktop',
})
console.log(result)

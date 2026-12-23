import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Bridge } from '../shared/bridge'

function subscribe<T>(name: string, cb: (data: T) => void) {
  const handle = (_: unknown, data: T) => cb(data)
  ipcRenderer.on(name, handle)
  return () => {
    ipcRenderer.off(name, handle)
  }
}
const bridge: Bridge = {
  platform: process.platform,
  invoke: (method, ...args) =>
    ipcRenderer.invoke('workspace:action', method, args),
  drop: (cid, dir, files) =>
    ipcRenderer.invoke(
      'workspace:drop',
      cid,
      dir,
      files.map((f) => webUtils.getPathForFile(f)),
    ),
  onFiles: (cb) => subscribe('workspace:files', cb),
  onAI: (cb) => subscribe('workspace:ai', cb),
}
contextBridge.exposeInMainWorld('workspace', bridge)

import type {
  Account,
  AiChannel,
  AiEvent,
  AiInput,
  Chat,
  Client,
  CodexState,
  DashboardData,
  DuplicateGroup,
  FileItem,
  FileData,
  Message,
  Profile,
  Quote,
  QuoteData,
  ReasoningLevel,
  ReceiptData,
  Settings,
  SheetInspection,
} from './domain'

export interface Actions {
  settings: () => Settings
  preferences: (theme: Settings['theme'], access: boolean) => Settings
  aiConfig: (aiModel: string, aiEffort: ReasoningLevel) => Settings
  chooseCodex: (auto: boolean) => Settings
  status: () => CodexState
  root: () => string
  backup: () => string
  restore: () => string
  clients: () => Client[]
  dashboard: () => DashboardData
  account: (cid: string) => Account
  client: (data: Profile, cid?: string) => Client
  archive: (cid: string, value: boolean) => void
  removeClient: (cid: string) => boolean
  saveQuote: (
    cid: string,
    data: QuoteData,
    qid?: string,
    version?: number,
  ) => string
  versions: (cid: string, qid: string) => Quote[]
  deleteQuote: (cid: string, qid: string) => boolean
  saveReceipt: (cid: string, data: ReceiptData, rid?: string) => string
  deleteReceipt: (cid: string, rid: string) => boolean
  list: (cid: string, dir: string) => FileItem[]
  folders: (cid: string) => string[]
  read: (cid: string, rel: string) => FileData
  legacyWord: (cid: string, rel: string) => string
  import: (cid: string, dir: string) => string[]
  uploadBytes: (
    cid: string,
    dir: string,
    name: string,
    bytes: Uint8Array,
  ) => string
  download: (cid: string, rel: string) => boolean
  copyFileToClient: (
    fromCid: string,
    fromRel: string,
    toCid: string,
    toDir: string,
  ) => string
  create: (cid: string, dir: string, name: string, folder: boolean) => string
  createProjectDirs: (cid: string, projectName: string) => string
  scanDuplicates: (cid: string) => DuplicateGroup[]
  cleanDuplicates: (cid: string, rels: string[]) => number
  inspectSheet: (
    cid: string,
    rel: string,
    saveImagesDir?: string,
  ) => SheetInspection
  output: (cid: string, name: string, bytes: Uint8Array) => string
  saveFileToDir: (
    cid: string,
    dir: string,
    name: string,
    bytes: Uint8Array,
  ) => string
  saveText: (
    cid: string,
    rel: string,
    text: string,
    stamp: string,
    duplicate: boolean,
  ) => { path: string; stamp: string } | null
  move: (
    cid: string,
    rel: string,
    dir: string,
    name: string,
    copy: boolean,
  ) => string
  trash: (cid: string, rel: string) => boolean
  reveal: (cid: string, rel: string, open: boolean) => void
  watch: (cid: string) => void
  chats: (cid: string, channel?: AiChannel) => Chat[]
  newChat: (cid: string, channel?: AiChannel) => string
  deleteChat: (cid: string, chatId: string) => boolean
  messages: (cid: string, chatId: string) => Message[]
  send: (cid: string, input: AiInput) => void
  openCodexThread: (cid: string, chatId: string, threadId: string) => void
  stop: () => void
  window: (op: 'minimize' | 'maximize' | 'close') => void
  protect: (dirty: boolean) => void
}
export type Invoke = <K extends keyof Actions>(
  method: K,
  ...args: Parameters<Actions[K]>
) => Promise<ReturnType<Actions[K]>>
export type Bridge = {
  platform: string
  invoke: Invoke
  drop: (cid: string, dir: string, files: File[]) => Promise<string[]>
  onFiles: (cb: (cid: string) => void) => () => void
  onAI: (cb: (e: AiEvent) => void) => () => void
}
declare global {
  interface Window {
    workspace: Bridge
  }
}

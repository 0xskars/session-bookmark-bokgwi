// The few Node built-ins the worker uses; it runs in Node, but the plugin has no @types/node.
declare module 'node:fs' {
  export function existsSync(path: string): boolean
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function statSync(path: string): { isDirectory(): boolean; isFile(): boolean }
}

declare module 'node:fs/promises' {
  export type Dirent = { name: string; isDirectory(): boolean; isFile(): boolean }
  export type FileHandle = {
    read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }
  export type Stats = {
    isDirectory(): boolean
    isFile(): boolean
    size: number
    mtimeMs: number
    birthtimeMs: number
  }
  export function open(path: string, flags: 'r'): Promise<FileHandle>
  export function readdir(path: string): Promise<string[]>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function stat(path: string): Promise<Stats>
}

declare module 'node:os' {
  export function homedir(): string
}

declare module 'node:path' {
  export function basename(path: string): string
  export function basename(path: string, suffix: string): string
  export function dirname(path: string): string
  export function join(...parts: string[]): string
  export function relative(from: string, to: string): string
  export function resolve(...parts: string[]): string
  export function sep(): string
}

declare const Buffer: {
  alloc(size: number): Uint8Array & { toString(encoding: 'utf8'): string }
}

declare const process: {
  readonly env: Record<string, string | undefined>
  readonly platform: string
}

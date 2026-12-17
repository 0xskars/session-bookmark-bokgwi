// The panel <-> worker contract, and the row both sides render.
export type SessionHealth = 'ok' | 'cwd-gone' | 'transcript-missing' | 'journal-only'

export type SessionRow = {
  key: string
  agent: string
  sessionId: string
  title: string
  firstPrompt: string | null
  lastReply: string | null
  cwd: string | null
  cwdExists: boolean
  projectPath: string | null
  projectName: string | null
  branch: string | null
  filePath: string | null
  health: SessionHealth
  interrupted: boolean
  createdAt: number
  updatedAt: number
  messageCount: number
  sizeBytes: number
  touched: string[]
  touchedCount: number
  running: boolean
  terminalId: string | null
  workspaceId: string | null
  workspaceName: string | null
  folderId: string | null
  folderName: string | null
  pinned: boolean
  tags: string[]
  score: number
  opens: number
}

export type SessionsView = {
  rows: SessionRow[]
  scannedAt: number
  error: string | null
  range: TimeRange
  folders: SessionFolder[]
  /** Every label: the ones created on their own and every tag a session carries. */
  labels: SessionLabel[]
}

export type TimeRange = '24h' | '3d' | '5d' | 'all'

/** A colour someone gave a label or folder; absent means the default, neutral look. */
export type AccentColor = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'brown'

export type SessionFolder = { id: string; projectPath: string; name: string; color?: AccentColor }

/** A label is a session tag; `count` is how many listed sessions carry it. */
export type SessionLabel = { name: string; color?: AccentColor; count: number }

export type ResumeMode = 'auto' | 'orca' | 'cli' | 'handoff'

export type ResumeResult = {
  how: 'focused' | 'resumed' | 'cli' | 'handoff'
  terminalId: string | null
  message: string
}

declare module 'orca' {
  interface PluginRequests {
    /** Every session the worker found, with pins, tags and attribution applied. */
    'sessions.list': { input: { force?: boolean }; output: SessionsView }
    /** Rescans session files now. */
    'sessions.refresh': { output: SessionsView }
    /** Remembers the time range the panel should open with. */
    'sessions.range': { input: { range: TimeRange }; output: { range: TimeRange } }
    /** Pins or unpins one row. */
    'sessions.pin': { input: { key: string; pinned: boolean }; output: { pinned: boolean } }
    /** Creates a folder under the session's project and assigns it; null unfiles the row. */
    'sessions.folder.set': {
      input: { key: string; name: string | null; color?: AccentColor | null }
      output: { folder: SessionFolder | null }
    }
    /** Sets a folder's colour, or back to the default with null. */
    'sessions.folder.color': { input: { id: string; color: AccentColor | null }; output: { folder: SessionFolder } }
    /** Creates a label that no session carries yet, or returns the one with that name. */
    'labels.create': { input: { name: string; color?: AccentColor | null }; output: { label: SessionLabel } }
    /** Renames a label on every session (a name in use merges the two) and sets its colour. */
    'labels.update': {
      input: { name: string; to?: string; color?: AccentColor | null }
      output: { label: SessionLabel }
    }
    /** Removes a label from every session; sessions, pins, folders and other labels stay. */
    'labels.delete': { input: { name: string }; output: { removed: number } }
    /** Adds the label to one session, or takes it off. */
    'labels.set': { input: { name: string; key: string; member: boolean }; output: { labels: string[] } }
    /** Renames a folder for every session assigned to it; a collision merges the folders. */
    'sessions.folder.rename': { input: { id: string; name: string }; output: { folders: SessionFolder[] } }
    /** Deletes a folder and moves every session in it to Unfiled. */
    'sessions.folder.delete': { input: { id: string }; output: { deleted: boolean } }
    /** Adds or removes one tag; a tag is normalised to lower-case words joined by dashes. */
    'sessions.tag': { input: { key: string; tag: string }; output: { tags: string[] } }
    /** Moves a row to another project, or back to its detected project with `null`. */
    'sessions.move': {
      input: { key: string; project: { path: string; name: string } | null }
      output: { projectPath: string | null; projectName: string | null }
    }
    /** Focuses a running session, resumes it, runs the CLI, or starts a handoff. */
    'sessions.resume': { input: { key: string; mode?: ResumeMode }; output: ResumeResult }
    /** Shows the row's workspace in Orca, or focuses its terminal. */
    'sessions.reveal': { input: { key: string }; output: { opened: boolean } }
  }

}

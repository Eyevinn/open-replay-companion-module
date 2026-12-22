/**
 * Open Replay's shared state of a replay (its ADR-0025), over one WebSocket per replay set: `GET /api/v1/replay-sets/:id/ws`.
 * The server sends a `snapshot`, then `change` messages with a `seq`; live commands go the other way and are each answered by an `ack` or an `error`.
 * The protocol is described in Open Replay's README. Everything here is tested without Companion.
 */
import WebSocket from 'ws'
import type { Mode, Screen } from './model.js'

export interface ScreenView {
	side: 'a' | 'b'
	/** Group-local input on the screen's bus, the same number as `mixer.program` of the status; null when Strom does not say. */
	input: number | null
	mode: { state: Mode | null; speed: number | null; behindLiveMs: number | null }
}

export interface ReplayView {
	running: boolean
	flowId: string | null
	onAir: 'a' | 'b'
	activeScreen: Screen
	screens: Record<Screen, ScreenView>
	/** The playlist run on the replay's clip player, or null. */
	playlist?: { playlistId: string; state: string; entryId: string | null; index: number | null } | null
}

/** "LIVE", or the time behind live as "-10.4 s" for a button. Empty when unknown. */
export function behindText(mode: Mode | null, behindLiveMs: number | null): string {
	if (mode === 'live') return 'LIVE'
	if (behindLiveMs === null) return ''
	return `-${(Math.max(0, behindLiveMs) / 1000).toFixed(1)} s`
}

/** A copy of the view with a `change` message's dotted paths set. A `null` is a value. */
export function applyChanges(view: ReplayView, changes: ReadonlyArray<{ path: string; value: unknown }>): ReplayView {
	const next = structuredClone(view) as unknown as Record<string, unknown>
	for (const { path, value } of changes) {
		const keys = path.split('.')
		if (keys.some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype')) continue
		let at = next
		for (const key of keys.slice(0, -1)) {
			if (typeof at[key] !== 'object' || at[key] === null) at[key] = {}
			at = at[key] as Record<string, unknown>
		}
		at[keys[keys.length - 1]!] = value
	}
	return next as unknown as ReplayView
}

export interface SocketTarget {
	url: string
	headers: Record<string, string>
}

export interface ReplaySocketOptions {
	/** Resolved on every connect, so a renewed token is used after a reconnect. */
	target: () => Promise<SocketTarget>
	/** A new state from the server: after a `snapshot` or a `change`. */
	onView: (view: ReplayView) => void
	onUp: () => void
	/** Called once per reason, not on every failed retry. */
	onDown: (reason: string) => void
	/** Overridable for tests. */
	reconnectMs?: number
	commandTimeoutMs?: number
}

interface Pending {
	resolve: () => void
	reject: (err: Error) => void
	timer: ReturnType<typeof setTimeout>
}

const RECONNECT_MS = 2000
const COMMAND_TIMEOUT_MS = 20_000

/** The socket of one replay set. It reconnects by itself until it is closed. */
export class ReplaySocket {
	view: ReplayView | null = null
	private ws: WebSocket | null = null
	private timer: ReturnType<typeof setTimeout> | undefined
	private closed = false
	private seq: number | null = null
	private resyncing = false
	private nextCommand = 1
	private readonly pending = new Map<number, Pending>()
	private lastReason = ''

	constructor(private readonly opts: ReplaySocketOptions) {}

	/** Connected and told the state: commands go over it. */
	get isUp(): boolean {
		return this.ws?.readyState === WebSocket.OPEN && this.view !== null
	}

	start(): void {
		this.closed = false
		void this.connect()
	}

	/** Send a live command. Rejects with Open Replay's message, or when the connection drops: such a command may have run and is not sent again. */
	command(cmd: string, fields: Record<string, unknown> = {}): Promise<void> {
		const ws = this.ws
		if (!ws || !this.isUp) return Promise.reject(new Error('The connection to Open Replay is down.'))
		const seq = this.nextCommand++
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(seq)
				reject(new Error(`Open Replay did not answer ${cmd}.`))
			}, this.opts.commandTimeoutMs ?? COMMAND_TIMEOUT_MS)
			this.pending.set(seq, { resolve, reject, timer })
			ws.send(JSON.stringify({ ...fields, cmd, seq, client_ref: `companion-${seq}` }))
		})
	}

	private async connect(): Promise<void> {
		if (this.closed) return
		let target: SocketTarget
		try {
			target = await this.opts.target()
		} catch (err) {
			return this.lost(err instanceof Error ? err.message : String(err))
		}
		if (this.closed) return
		const ws = new WebSocket(target.url, { headers: target.headers, handshakeTimeout: 8000 })
		this.ws = ws
		ws.on('open', () => {
			if (this.ws !== ws) return ws.close()
			this.lastReason = ''
			this.opts.onUp()
		})
		ws.on('message', (data) => {
			if (this.ws === ws) this.receive(data.toString())
		})
		ws.on('close', (code) => {
			if (this.ws === ws) this.lost(`closed (${code})`)
		})
		ws.on('error', (err) => {
			if (this.ws === ws && ws.readyState !== WebSocket.OPEN) this.lost(err.message)
			ws.close()
		})
	}

	private receive(raw: string): void {
		let m: Record<string, unknown>
		try {
			m = JSON.parse(raw) as Record<string, unknown>
		} catch {
			return
		}
		if (!m || typeof m !== 'object') return
		if (m['type'] === 'snapshot') {
			this.seq = m['seq'] as number
			this.resyncing = false
			this.view = m['state'] as ReplayView
			this.opts.onView(this.view)
		} else if (m['type'] === 'change') {
			if (!this.view || this.resyncing) return
			if (m['seq'] !== (this.seq ?? 0) + 1) {
				// A message was missed: ask for the whole state again.
				this.resyncing = true
				this.ws?.send(JSON.stringify({ cmd: 'resync' }))
				return
			}
			this.seq = m['seq'] as number
			this.view = applyChanges(this.view, m['changes'] as Array<{ path: string; value: unknown }>)
			this.opts.onView(this.view)
		} else if (m['type'] === 'ack' || m['type'] === 'error') {
			const p = this.pending.get(m['seq'] as number)
			if (!p) return
			this.pending.delete(m['seq'] as number)
			clearTimeout(p.timer)
			if (m['type'] === 'ack') p.resolve()
			else p.reject(new Error(typeof m['error'] === 'string' ? m['error'] : 'Open Replay refused the command.'))
		}
	}

	private forget(why: string): void {
		this.view = null
		this.seq = null
		this.resyncing = false
		for (const p of this.pending.values()) {
			clearTimeout(p.timer)
			p.reject(new Error(why))
		}
		this.pending.clear()
	}

	private lost(reason: string): void {
		this.ws = null
		this.forget('The connection to Open Replay dropped; the command may or may not have run.')
		if (this.closed) return
		if (reason !== this.lastReason) {
			this.lastReason = reason
			this.opts.onDown(reason)
		}
		clearTimeout(this.timer)
		this.timer = setTimeout(() => void this.connect(), this.opts.reconnectMs ?? RECONNECT_MS)
	}

	close(): void {
		this.closed = true
		clearTimeout(this.timer)
		const ws = this.ws
		this.ws = null
		this.forget('The connection to Open Replay was closed.')
		ws?.removeAllListeners()
		ws?.on('error', () => {})
		ws?.close()
	}
}

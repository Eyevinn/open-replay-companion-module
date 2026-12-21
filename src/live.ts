/**
 * The two WebSockets of a selected replay, and the pure rules that read what they send (tested without Companion).
 *
 *  - Strom's replay WebSocket, one per screen's group: `.../api/replay/<flow>/<group>/ws`. Its `state` message carries the mode: live or not, and the speed.
 *  - Strom's event WebSocket `/api/ws`: it sends every event of every flow. A cut is a `PropertyChanged` of the strip switcher's `program` (PGM) or `preview` (PRV).
 *
 * Both are reached through Open Replay's Strom proxy, which adds Strom's own key.
 */
import WebSocket from 'ws'
import type { Mode } from './model.js'

export interface SwitcherChange {
	flowId: string
	/** `program` and `preview` are the two buses; `strip_set` is the strip moving to the other group (a Take or a screen change). */
	property: 'program' | 'preview' | 'strip_set'
	/** The switcher input (0..2N+1) for a bus, not yet mapped to a group-local camera; the strip set for `strip_set`. */
	value: number
	elementId: string
}

/**
 * The strip switcher's bus a Strom property event is about. Strom does not name the event after the block's property (`program`): it reports the
 * element that was written. The block `sw` writes `active_input` of its element `selector` for the program and of `selector_prv` for the preview,
 * and `strip_set` of the strip mixer (Strom `strip_switcher/definition.rs`, element ids `<block>:selector`, `<block>:selector_prv`).
 */
function busOf(elementId: string, property: string): SwitcherChange['property'] | null {
	const last = elementId.slice(elementId.lastIndexOf(':') + 1)
	if (property === 'active_input') return last === 'selector' ? 'program' : last === 'selector_prv' ? 'preview' : null
	if (property === 'strip_set') return 'strip_set'
	return null
}

/** A Strom event as a cut of the strip switcher, or null when it is anything else. Strom sends `{type, data}`; `value` is an untagged number. */
export function parseSwitcherChange(raw: string): SwitcherChange | null {
	let msg: unknown
	try {
		msg = JSON.parse(raw)
	} catch {
		return null
	}
	const m = msg as { type?: unknown; data?: Record<string, unknown> } | null
	if (!m || m.type !== 'PropertyChanged' || !m.data) return null
	const { flow_id: flowId, element_id: elementId, property_name: name, value } = m.data
	if (typeof flowId !== 'string' || typeof elementId !== 'string' || typeof name !== 'string') return null
	const property = busOf(elementId, name)
	if (!property) return null
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
	if (!Number.isInteger(n) || n < 0) return null
	return { flowId, property, value: n, elementId }
}

export interface ReplayMotion {
	live: boolean | null
	speed: number | null
	behindLiveMs: number | null
	ready: string | null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The motion of a replay group from a `state` message of its WebSocket (the same fields as the REST state), or null for any other message. */
export function parseReplayState(raw: string): ReplayMotion | null {
	let msg: unknown
	try {
		msg = JSON.parse(raw)
	} catch {
		return null
	}
	const o = msg as Record<string, unknown> | null
	if (!o || o['type'] !== 'state') return null
	const motion = (o['motion'] ?? {}) as Record<string, unknown>
	const onAir = (o['on_air'] ?? {}) as Record<string, unknown>
	return {
		live: typeof motion['live'] === 'boolean' ? motion['live'] : null,
		speed: num(motion['speed']),
		behindLiveMs: num(onAir['behind_live_ms']) ?? num(onAir['behind_live_estimate_ms']),
		ready: typeof o['ready'] === 'string' ? o['ready'] : null,
	}
}

/** Live, playing or paused. Null when Strom said neither (a replay that is not ready yet). Speed 0 is paused. */
export function modeOf(m: ReplayMotion | null): Mode | null {
	if (!m) return null
	if (m.live === true) return 'live'
	if (m.speed === 0) return 'paused'
	if (m.speed !== null && m.speed !== 0) return 'playing'
	return m.live === false ? 'playing' : null
}

/** "LIVE", or the time behind live as "-10.4 s" for a button. Empty when unknown. */
export function behindText(mode: Mode | null, behindLiveMs: number | null): string {
	if (mode === 'live') return 'LIVE'
	if (behindLiveMs === null) return ''
	return `-${(Math.max(0, behindLiveMs) / 1000).toFixed(1)} s`
}

export interface SocketTarget {
	url: string
	headers: Record<string, string>
}

export interface LiveSocketOptions {
	/** Resolved on every connect, so a renewed token is used after a reconnect. */
	target: () => Promise<SocketTarget>
	onMessage: (data: string) => void
	onUp: () => void
	onDown: (reason: string) => void
	/** Overridable for tests. */
	reconnectMs?: number
}

/** A WebSocket that reconnects by itself until it is closed. */
export class LiveSocket {
	private ws: WebSocket | null = null
	private timer: ReturnType<typeof setTimeout> | undefined
	private closed = false
	private up = false

	constructor(private readonly opts: LiveSocketOptions) {}

	get isUp(): boolean {
		return this.up
	}

	start(): void {
		this.closed = false
		void this.connect()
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
			this.up = true
			this.opts.onUp()
		})
		ws.on('message', (data) => this.opts.onMessage(data.toString()))
		ws.on('close', (code) => {
			if (this.ws === ws) this.lost(`closed (${code})`)
		})
		ws.on('error', (err) => {
			if (this.ws === ws && !this.up) this.lost(err.message)
			ws.close()
		})
	}

	private lost(reason: string): void {
		const was = this.up
		this.up = false
		this.ws = null
		if (this.closed) return
		if (was || reason) this.opts.onDown(reason)
		clearTimeout(this.timer)
		this.timer = setTimeout(() => void this.connect(), this.opts.reconnectMs ?? 2000)
	}

	close(): void {
		this.closed = true
		clearTimeout(this.timer)
		const ws = this.ws
		this.ws = null
		this.up = false
		ws?.removeAllListeners()
		ws?.on('error', () => {})
		ws?.close()
	}
}

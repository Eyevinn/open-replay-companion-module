/** What the module knows about Open Replay, and the small pure rules on it (tested without Companion). */

export type Screen = 'pgm' | 'prv'

export const SCREENS: readonly Screen[] = ['pgm', 'prv']
/** Replay slots on the landing page (a page is 8 x 4 buttons; one is Refresh). */
export const REPLAY_SLOTS = 31
/** A replay has at most 14 cameras. */
export const CAMERA_SLOTS = 14
/** Camera keys on the deck: a replay with more cameras has a key that turns them to the next ones. */
export const CAMERA_KEYS = 8
/** Lengths of the replay buttons, in seconds (the same as the Studio's quick replay). */
export const REPLAY_LENGTHS: readonly number[] = [5, 10, 15, 30]

export interface ReplaySet {
	id: string
	name: string
	saved?: boolean
	/** The TAMS store the set reads; left out for the Default one. */
	connectionId?: string
}

export interface StatusCamera {
	index: number
	label: string
	flowId: string | null
	key: string | null
}

/** `GET /api/v1/groups/:screenId/playback` for a replay that runs. */
export interface ScreenStatus {
	running: true
	flowId: string
	state: string
	/** The replay group of the flow's media players: Strom's replay API is addressed by it. */
	group: string
	/** Base path of Strom as Open Replay serves it. */
	stromPath: string
	onAir: 'a' | 'b'
	side: 'a' | 'b'
	cameras: StatusCamera[]
	/** The input on this screen's bus now (program for PGM, preview for PRV): a camera's `index`, or past the cameras for the clip player. */
	mixer: { program: number | null }
	liveMarginMs: number | null
}

export type StatusReply = ScreenStatus | { running: false }

/** The screen's id for a replay set: the set's id is the PGM screen, `<id>-prv` the PRV screen. */
export const screenIdOf = (replayId: string, screen: Screen): string => (screen === 'pgm' ? replayId : `${replayId}-prv`)

/** The replays on Strom now, by name: what the landing page lists. Sets that are not running are left out. */
export function activeReplays(sets: readonly ReplaySet[], running: readonly string[]): ReplaySet[] {
	const on = new Set(running)
	return sets.filter((s) => on.has(s.id)).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id))
}

/** Camera `n` (1-based) of a status, or null when the replay has no such camera. */
export function cameraOf(status: ScreenStatus | null, n: number): StatusCamera | null {
	if (!status) return null
	return status.cameras[n - 1] ?? null
}

/**
 * Whether camera `n` is what the screen's bus shows now. While a clip is on the screen the bus holds the clip player, and the camera is the
 * clip's (`clipCamera`), as the Studio lights it.
 */
export function cameraOnBus(status: ScreenStatus | null, n: number, clipCamera: number | null = null): boolean {
	const cam = cameraOf(status, n)
	if (!cam || status!.mixer.program === null) return false
	return cam.index === (status!.mixer.program >= status!.cameras.length ? clipCamera : status!.mixer.program)
}

/** Strom's replay command for "the last `seconds` seconds, played at `speed`". */
export function replayCommand(seconds: number, speed: number): { cmd: 'seek'; to: { from_live_ms: number }; speed: number } {
	return { cmd: 'seek', to: { from_live_ms: Math.round(seconds * 1000) }, speed }
}

/** `live`, with the replay's own margin when it has one (Strom's own margin otherwise). */
export function liveCommand(status: ScreenStatus): { cmd: 'live'; margin_ms?: number } {
	return status.liveMarginMs === null ? { cmd: 'live' } : { cmd: 'live', margin_ms: status.liveMarginMs }
}

/** What a replay group is doing: on the live edge, playing behind it, or paused. */
export type Mode = 'live' | 'playing' | 'paused'

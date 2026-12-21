/** What the module knows about Open Replay, and the small pure rules on it (tested without Companion). */

export type Screen = 'pgm' | 'prv'

export const SCREENS: readonly Screen[] = ['pgm', 'prv']
/** Replay slots on the landing page (a page is 8 x 4 buttons; one is Refresh). */
export const REPLAY_SLOTS = 31
/** A replay has at most 14 cameras. */
export const CAMERA_SLOTS = 14
/** Lengths of the replay buttons, in seconds (the same as the Studio's quick replay). */
export const REPLAY_LENGTHS: readonly number[] = [5, 10, 15, 30]
/** The speed a replay plays at: the Studio's quick replay plays at 50 %. */
export const REPLAY_SPEED = 0.5

export interface ReplaySet {
	id: string
	name: string
	saved?: boolean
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

/** Whether camera `n` is what the screen's bus shows now. */
export function cameraOnBus(status: ScreenStatus | null, n: number): boolean {
	const cam = cameraOf(status, n)
	return !!cam && status!.mixer.program === cam.index
}

/** Strom's replay command for "the last `seconds` seconds, played at `speed`". */
export function replayCommand(seconds: number, speed: number): { cmd: 'seek'; to: { from_live_ms: number }; speed: number } {
	return { cmd: 'seek', to: { from_live_ms: Math.round(seconds * 1000) }, speed }
}

/** `live`, with the replay's own margin when it has one (Strom's own margin otherwise). */
export function liveCommand(status: ScreenStatus): { cmd: 'live'; margin_ms?: number } {
	return status.liveMarginMs === null ? { cmd: 'live' } : { cmd: 'live', margin_ms: status.liveMarginMs }
}

/** The path Open Replay serves Strom's command route for this screen's replay group on. */
export function commandPath(status: ScreenStatus): string {
	const base = status.stromPath.replace(/\/+$/, '')
	return `${base}/api/replay/${encodeURIComponent(status.flowId)}/${encodeURIComponent(status.group)}/command`
}

export type Side = 'a' | 'b'

/** The group a switcher input belongs to. With N cameras per group the inputs are [a: 0..N-1][b: N..2N-1][clip player of a][clip player of b]. */
export function sideOfInput(input: number, cameras: number): Side | null {
	if (!Number.isInteger(input) || input < 0 || input >= 2 * cameras + 2) return null
	if (input < cameras) return 'a'
	if (input < 2 * cameras) return 'b'
	return input === 2 * cameras ? 'a' : 'b'
}

/** The group-local input (a camera's `index`, or N for the group's clip player) of a switcher input, or null when it belongs to the other group. Open Replay's own rule (`switcher.ts`). */
export function localInput(side: Side, input: number, cameras: number): number | null {
	if (sideOfInput(input, cameras) !== side) return null
	if (input >= 2 * cameras) return cameras
	return input - (side === 'a' ? 0 : cameras)
}

/** What a replay group is doing: on the live edge, playing behind it, or paused. */
export type Mode = 'live' | 'playing' | 'paused'

/**
 * The screen the Studio has active, read from Strom: the Studio moves the replay's one strip to the group of its active screen (`strip_set` 0 is group a,
 * 1 is group b), and does not keep that anywhere else a second client could read. Null when the strip is on neither screen's group.
 */
export function screenOfStrip(stripSet: number | null, pgmSide: Side | null, prvSide: Side | null): Screen | null {
	if (stripSet !== 0 && stripSet !== 1) return null
	const side: Side = stripSet === 0 ? 'a' : 'b'
	if (pgmSide === side) return 'pgm'
	if (prvSide === side) return 'prv'
	return null
}

/** Open Replay's path (through its Strom proxy) of the replay's strip switcher block, for reading `strip_set`. */
export const switcherPropertiesPath = (status: ScreenStatus): string => `${status.stromPath.replace(/\/+$/, '')}/api/flows/${encodeURIComponent(status.flowId)}/blocks/sw/properties`

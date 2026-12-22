import { CAMERA_KEYS, REPLAY_SLOTS } from './model.js'

/** The default layout: which preset sits at which key of an 8 x 4 page. `null` is an empty key. Row by row. */
export type Layout = Array<Array<string | null>>

export const GRID = { columns: 8, rows: 4 }

/** Page 1: the running replays. Refresh, then 31 slots. A press selects the replay and goes to page 2. */
export function landingLayout(): Layout {
	const keys: Array<string | null> = ['refresh']
	for (let slot = 1; slot <= REPLAY_SLOTS; slot++) keys.push(`replay_slot_${slot}`)
	return rows(keys)
}

const page = (keys: Array<Array<string | null>>): Layout => keys.map((r) => Array.from({ length: GRID.columns }, (_, i) => r[i] ?? null))
const slots = (prefix: string, count: number, from = 1) => Array.from({ length: count }, (_, i) => `${prefix}_${from + i}`)
/**
 * The top row of pages 2 to 4: PRV left of PGM as in the Studio, TAKE and SPEED beside them, the pages at the right. `instead` puts another key where the
 * page's own tab would be.
 */
const top = (own: 'tab_cameras' | 'tab_clips' | 'tab_playlists', instead: string | null = own) => [
	'back', 'screen_prv', 'screen_pgm', 'take', 'speed',
	...(['tab_cameras', 'tab_clips', 'tab_playlists'] as const).map((tab) => (tab === own ? instead : tab)),
]

/** Page 2: the selected replay's cameras, with the quick replays and clipping. */
export function controlLayout(): Layout {
	return page([
		// Cameras, then the transport, then the marking row. A replay with more than eight cameras turns the camera keys with `more_cameras`.
		top('tab_cameras'),
		slots('camera', CAMERA_KEYS),
		['back_10', 'back_1', 'play_pause', 'forward_1', 'forward_10', 'live', null, 'more_cameras'],
		['length', 'replay', 'clip_last', 'in', 'out', 'mark', 'mark_previous', 'mark_next'],
	])
}

/** Page 3: the clips and their tags, or the one clip that was pressed. The keys change what they are (`Library.clipsKey`). */
export function clipsLayout(): Layout {
	return page([// A clip's view has SPEED beside its playback keys, so CLIP END takes its place at the top.
		top('tab_clips').map((k) => (k === 'speed' ? 'clip_end' : k)), slots('clips_key', 8), slots('clips_key', 8, 9), slots('clips_key', 8, 17)])
}

/** Page 4: the playlists, or the one that was pressed. The keys change what they are (`Library.listsKey`). */
export function playlistsLayout(): Layout {
	return page([top('tab_playlists').map((k) => (k === 'speed' ? 'end_action' : k)), slots('lists_key', 8), slots('lists_key', 8, 9), slots('lists_key', 8, 17)])
}

function rows(keys: Array<string | null>): Layout {
	const out: Layout = []
	for (let r = 0; r < GRID.rows; r++) out.push(keys.slice(r * GRID.columns, (r + 1) * GRID.columns))
	return out
}

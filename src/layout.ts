import { CAMERA_SLOTS, REPLAY_LENGTHS, REPLAY_SLOTS } from './model.js'

/** The default layout: which preset sits at which key of an 8 x 4 page. `null` is an empty key. Row by row. */
export type Layout = Array<Array<string | null>>

export const GRID = { columns: 8, rows: 4 }

/** Page 1: the running replays. Refresh, then 31 slots. A press selects the replay and goes to page 2. */
export function landingLayout(): Layout {
	const keys: Array<string | null> = ['refresh']
	for (let slot = 1; slot <= REPLAY_SLOTS; slot++) keys.push(`replay_slot_${slot}`)
	return rows(keys)
}

/** Page 2: the selected replay. PGM and PRV at the top, the cameras, the replay buttons. */
export function controlLayout(): Layout {
	const keys: Array<string | null> = Array(GRID.columns * GRID.rows).fill(null)
	const at = (row: number, col: number, id: string) => (keys[row * GRID.columns + col] = id)
	at(0, 0, 'back')
	at(0, 1, 'screen_pgm')
	at(0, 2, 'screen_prv')
	at(0, 3, 'selected_replay')
	at(0, 4, 'mode_status')
	for (let c = 0; c < 8; c++) at(1, c, `camera_${c + 1}`)
	REPLAY_LENGTHS.forEach((s, c) => at(2, c, `replay_${s}`))
	at(2, 5, 'pause')
	at(2, 6, 'play')
	at(2, 7, 'live')
	for (let c = 0; c < CAMERA_SLOTS - 8; c++) at(3, c, `camera_${c + 9}`)
	return rows(keys)
}

function rows(keys: Array<string | null>): Layout {
	const out: Layout = []
	for (let r = 0; r < GRID.rows; r++) out.push(keys.slice(r * GRID.columns, (r + 1) * GRID.columns))
	return out
}

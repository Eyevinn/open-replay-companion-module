import type { CompanionVariableDefinition, CompanionVariableValues } from '@companion-module/base'
import { CAMERA_SLOTS, REPLAY_SLOTS, cameraOf, type Mode, type ReplaySet, type Screen, type ScreenStatus } from './model.js'

export function getVariableDefinitions(): CompanionVariableDefinition[] {
	const defs: CompanionVariableDefinition[] = [
		{ variableId: 'replay_count', name: 'Number of running replays' },
		{ variableId: 'selected_replay_name', name: 'Name of the selected replay' },
		{ variableId: 'selected_screen', name: 'The screen the buttons act on (PGM or PRV)' },
		{ variableId: 'mode', name: 'Mode of the selected screen (LIVE, PLAYING or PAUSED)' },
		{ variableId: 'behind_live', name: 'The selected screen: LIVE, or how far behind live it plays, for example -10.4 s' },
		{ variableId: 'mode_pgm', name: 'Mode of the PGM screen' },
		{ variableId: 'mode_prv', name: 'Mode of the PRV screen' },
		{ variableId: 'updates', name: 'How the module is kept up to date (push = WebSocket, poll = HTTP polling)' },
	]
	for (let n = 1; n <= REPLAY_SLOTS; n++) defs.push({ variableId: `replay_${n}_name`, name: `Name of running replay ${n}` })
	for (let n = 1; n <= CAMERA_SLOTS; n++) defs.push({ variableId: `cam_${n}_name`, name: `Name of camera ${n} of the selected replay` })
	return defs
}

export interface LiveInfo {
	modes: Record<Screen, Mode | null>
	behind: Record<Screen, string>
	push: boolean
}

const MODE_TEXT: Record<Mode, string> = { live: 'LIVE', playing: 'PLAYING', paused: 'PAUSED' }
const modeText = (m: Mode | null) => (m ? MODE_TEXT[m] : '')

export function variableValues(replays: readonly ReplaySet[], selected: ReplaySet | null, screen: Screen, status: ScreenStatus | null, live: LiveInfo): CompanionVariableValues {
	const values: CompanionVariableValues = {
		replay_count: String(replays.length),
		selected_replay_name: selected?.name ?? '',
		selected_screen: screen === 'pgm' ? 'PGM' : 'PRV',
		mode: modeText(live.modes[screen]),
		behind_live: live.behind[screen],
		mode_pgm: modeText(live.modes.pgm),
		mode_prv: modeText(live.modes.prv),
		updates: live.push ? 'push' : 'poll',
	}
	for (let n = 1; n <= REPLAY_SLOTS; n++) values[`replay_${n}_name`] = replays[n - 1]?.name ?? ''
	for (let n = 1; n <= CAMERA_SLOTS; n++) values[`cam_${n}_name`] = cameraOf(status, n)?.label ?? ''
	return values
}

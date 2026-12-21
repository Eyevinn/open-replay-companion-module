import type { CompanionFeedbackDefinitions } from '@companion-module/base'
import { C } from './colors.js'
import { CAMERA_SLOTS, REPLAY_SLOTS, cameraOf, cameraOnBus, type Mode, type Screen } from './model.js'
import type { ModuleState } from './main.js'

const screenOption = (label: string) => ({
	id: 'screen',
	type: 'dropdown' as const,
	label,
	default: 'pgm',
	choices: [
		{ id: 'pgm', label: 'PGM' },
		{ id: 'prv', label: 'PRV' },
	],
})

export function getFeedbackDefinitions(getState: () => ModuleState): CompanionFeedbackDefinitions {
	return {
		replay_slot: {
			type: 'advanced',
			name: 'Running replay in slot (name and colour)',
			description: 'Shows the name of the running replay in this slot; the selected one is highlighted. An empty slot is blank.',
			options: [{ id: 'slot', type: 'number', label: 'Slot', default: 1, min: 1, max: REPLAY_SLOTS }],
			callback: (fb) => {
				const s = getState()
				const replay = s.replays[Number(fb.options['slot'] ?? 1) - 1]
				if (!replay) return { text: '', bgcolor: C.black }
				return { text: replay.name, color: C.white, bgcolor: replay.id === s.selectedId ? C.live : C.dark }
			},
		},
		selected_replay: {
			type: 'advanced',
			name: 'Name of the selected replay',
			options: [],
			callback: () => {
				const s = getState()
				const replay = s.replays.find((r) => r.id === s.selectedId)
				return { text: replay?.name ?? '', color: C.white, bgcolor: C.black }
			},
		},
		screen_selected: {
			type: 'boolean',
			name: 'Screen is the one the buttons act on',
			description: 'Red for PGM, green for PRV, the same as the Studio.',
			options: [screenOption('Screen')],
			defaultStyle: { bgcolor: C.pgm, color: C.white },
			callback: (fb) => getState().screen === (fb.options['screen'] as Screen),
		},
		camera_label: {
			type: 'advanced',
			name: 'Camera name',
			description: 'Shows the name of camera N of the selected replay. Blank when the replay has no such camera.',
			options: [{ id: 'camera', type: 'number', label: 'Camera', default: 1, min: 1, max: CAMERA_SLOTS }],
			callback: (fb) => {
				const cam = cameraOf(getState().status[getState().screen], Number(fb.options['camera'] ?? 1))
				return cam ? { text: cam.label, color: C.white, bgcolor: C.dark } : { text: '', bgcolor: C.black }
			},
		},
		camera_on_bus: {
			type: 'boolean',
			name: 'Camera is on a screen',
			description: 'Active when camera N is what the screen shows now (PGM red, PRV green when used on the selected screen).',
			options: [
				{ id: 'camera', type: 'number', label: 'Camera', default: 1, min: 1, max: CAMERA_SLOTS },
				screenOption('Screen'),
				{ id: 'onlySelected', type: 'checkbox', label: 'Only while this screen is the selected one', default: true },
			],
			defaultStyle: { bgcolor: C.pgm, color: C.white },
			callback: (fb) => {
				const s = getState()
				const screen = fb.options['screen'] as Screen
				if (fb.options['onlySelected'] && s.screen !== screen) return false
				return cameraOnBus(s.status[screen], Number(fb.options['camera'] ?? 1))
			},
		},
		mode_is: {
			type: 'boolean',
			name: 'Screen is live, playing or paused',
			description: 'Follows the replay over its WebSocket. Pick the selected screen, or PGM or PRV.',
			options: [
				{
					id: 'screen',
					type: 'dropdown',
					label: 'Screen',
					default: 'selected',
					choices: [
						{ id: 'selected', label: 'The selected screen' },
						{ id: 'pgm', label: 'PGM' },
						{ id: 'prv', label: 'PRV' },
					],
				},
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'live',
					choices: [
						{ id: 'live', label: 'Live' },
						{ id: 'playing', label: 'Playing' },
						{ id: 'paused', label: 'Paused' },
					],
				},
			],
			defaultStyle: { bgcolor: C.pgm, color: C.white },
			callback: (fb) => {
				const s = getState()
				const choice = String(fb.options['screen'] ?? 'selected')
				const screen: Screen = choice === 'selected' ? s.screen : (choice as Screen)
				return s.modes[screen] === (fb.options['mode'] as Mode)
			},
		},
	}
}

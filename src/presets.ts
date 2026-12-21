import type { CompanionButtonPresetDefinition, CompanionButtonStyleProps, CompanionPresetDefinitions } from '@companion-module/base'
import { C } from './colors.js'
import { CAMERA_SLOTS, REPLAY_LENGTHS, REPLAY_SLOTS } from './model.js'

const base = (text: string, bgcolor: number, size: CompanionButtonStyleProps['size'] = '14'): CompanionButtonStyleProps => ({ text, size, color: C.white, bgcolor, alignment: 'center:center', show_topbar: false })

function button(category: string, name: string, style: CompanionButtonPresetDefinition['style'], down: Array<{ actionId: string; options: Record<string, string | number | boolean> }>, feedbacks: CompanionButtonPresetDefinition['feedbacks'] = []): CompanionButtonPresetDefinition {
	return { type: 'button', category, name, style, feedbacks, steps: [{ down, up: [] }] }
}

const LANDING = '1. Replays'
const SCREEN = '2. Screen'
const CAMERAS = '3. Cameras'
const REPLAY = '4. Replay'

/** Every preset by id. The default layout (`layout.ts`) places them on the two pages by these ids. */
export function getPresets(): CompanionPresetDefinitions {
	const p: CompanionPresetDefinitions = {}

	p['refresh'] = button(LANDING, 'Refresh', base('REFRESH', C.nav), [{ actionId: 'refresh_replays', options: {} }])
	for (let slot = 1; slot <= REPLAY_SLOTS; slot++) {
		p[`replay_slot_${slot}`] = button(
			LANDING,
			`Running replay ${slot}`,
			base('', C.black),
			[{ actionId: 'select_replay_slot', options: { slot } }],
			[{ feedbackId: 'replay_slot', options: { slot } }],
		)
	}

	p['back'] = button(SCREEN, 'Back to the replays', base('REPLAYS\n\u2190', C.nav), [{ actionId: 'back_to_replays', options: {} }])
	p['selected_replay'] = button(SCREEN, 'Selected replay (name)', base('', C.black), [], [{ feedbackId: 'selected_replay', options: {} }])
	p['screen_pgm'] = button(
		SCREEN,
		'PGM',
		base('PGM', C.dark, '24'),
		[{ actionId: 'select_screen', options: { screen: 'pgm' } }],
		[{ feedbackId: 'screen_selected', options: { screen: 'pgm' }, style: { bgcolor: C.pgm, color: C.white } }],
	)
	p['screen_prv'] = button(
		SCREEN,
		'PRV',
		base('PRV', C.dark, '24'),
		[{ actionId: 'select_screen', options: { screen: 'prv' } }],
		[{ feedbackId: 'screen_selected', options: { screen: 'prv' }, style: { bgcolor: C.prv, color: C.white } }],
	)

	for (let camera = 1; camera <= CAMERA_SLOTS; camera++) {
		p[`camera_${camera}`] = button(
			CAMERAS,
			`Camera ${camera}`,
			base('', C.black),
			[{ actionId: 'cut_camera', options: { camera, screen: 'selected' } }],
			[
				{ feedbackId: 'camera_label', options: { camera } },
				{ feedbackId: 'camera_on_bus', options: { camera, screen: 'pgm', onlySelected: true }, style: { bgcolor: C.pgm, color: C.white } },
				{ feedbackId: 'camera_on_bus', options: { camera, screen: 'prv', onlySelected: true }, style: { bgcolor: C.prv, color: C.white } },
			],
		)
	}

	for (const seconds of REPLAY_LENGTHS) {
		p[`replay_${seconds}`] = button(REPLAY, `Replay last ${seconds} s`, base(`REPLAY\n${seconds}s`, C.replay), [{ actionId: 'replay_last', options: { seconds, speed: 0.5, screen: 'selected' } }])
	}
	const lit = (mode: string, bgcolor: number) => [{ feedbackId: 'mode_is', options: { screen: 'selected', mode }, style: { bgcolor, color: C.white } }]
	p['live'] = button(REPLAY, 'Go live (lit while live)', base('LIVE', C.live), [{ actionId: 'go_live', options: { screen: 'selected' } }], lit('live', C.pgm))
	p['pause'] = button(REPLAY, 'Pause (lit while paused)', base('PAUSE', C.grey), [{ actionId: 'pause', options: { screen: 'selected' } }], lit('paused', C.replay))
	p['play'] = button(REPLAY, 'Play (lit while playing)', base('PLAY', C.grey), [{ actionId: 'play', options: { speed: 1, screen: 'selected' } }], lit('playing', C.replay))
	p['mode_status'] = button(SCREEN, 'Mode and time behind live (selected screen)', base('$(OpenReplay:mode)\n$(OpenReplay:behind_live)', C.black, '14'), [])

	return p
}

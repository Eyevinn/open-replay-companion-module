// Builds config/open-replay-default.companionconfig: the two-page default layout, as a Companion "full" export (gzipped JSON).
// Run with `npm run build:config`. Import it in Companion with Import / Export, after adding an Open Replay connection labelled OpenReplay.
import { build } from 'esbuild'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const root = resolve(import.meta.dirname, '..')
const tmp = mkdtempSync(join(tmpdir(), 'or-config-'))
const out = join(tmp, 'bundle.cjs')
await build({
	stdin: { contents: "export * from './src/layout'; export * from './src/presets'", resolveDir: root, loader: 'ts' },
	bundle: true,
	platform: 'node',
	format: 'cjs',
	outfile: out,
	logLevel: 'error',
})
const { getPresets, landingLayout, controlLayout, clipsLayout, playlistsLayout, GRID } = createRequire(import.meta.url)(out)

const CONNECTION = 'EyevinnOpenReplay0001'
const id = () => randomBytes(11).toString('hex').slice(0, 22)

const action = (connectionId, definitionId, options) => ({ type: 'action', id: id(), connectionId, definitionId, options, upgradeIndex: -1 })
const setPage = (page) => action('internal', 'set_page', { controller_from_variable: false, controller: 'self', page_from_variable: false, page })

function control(preset, extraDown = []) {
	const s = preset.style
	return {
		type: 'button',
		style: {
			text: s.text ?? '',
			textExpression: false,
			size: s.size ?? '14',
			png64: null,
			alignment: s.alignment ?? 'center:center',
			pngalignment: 'center:center',
			color: s.color,
			bgcolor: s.bgcolor,
			show_topbar: s.show_topbar ?? false,
		},
		options: { rotaryActions: false, stepAutoProgress: true },
		feedbacks: preset.feedbacks.map((f) => ({ type: 'feedback', id: id(), connectionId: CONNECTION, definitionId: f.feedbackId, options: f.options, upgradeIndex: -1, ...(f.style ? { style: f.style } : {}) })),
		steps: {
			0: {
				action_sets: { down: [...preset.steps[0].down.map((a) => action(CONNECTION, a.actionId, a.options)), ...extraDown], up: preset.steps[0].up.map((a) => action(CONNECTION, a.actionId, a.options)) },
				options: { runWhileHeld: [] },
			},
		},
	}
}

function page(name, layout, presets, extraDownFor) {
	const controls = {}
	layout.forEach((row, r) =>
		row.forEach((presetId, c) => {
			if (!presetId) return
			;(controls[r] ??= {})[c] = control(presets[presetId], extraDownFor(presetId))
		}),
	)
	return { name, controls, gridSize: { minColumn: 0, maxColumn: GRID.columns - 1, minRow: 0, maxRow: GRID.rows - 1 } }
}

const presets = getPresets()
const PAGE_OF = { back: 1, tab_cameras: 2, tab_clips: 3, tab_playlists: 4 }
const turn = (p) => (PAGE_OF[p] ? [setPage(PAGE_OF[p])] : [])
const config = {
	version: 7,
	type: 'full',
	pages: {
		1: page('Replays', landingLayout(), presets, (p) => (p.startsWith('replay_slot_') ? [setPage(2)] : [])),
		2: page('Cameras', controlLayout(), presets, turn),
		3: page('Clips', clipsLayout(), presets, turn),
		4: page('Playlists', playlistsLayout(), presets, turn),
	},
	triggers: {},
	custom_variables: {},
	instances: { [CONNECTION]: { instance_type: 'eyevinn-open-replay', label: 'OpenReplay', lastUpgradeIndex: -1 } },
}

writeFileSync(join(root, 'config', 'open-replay-default.companionconfig'), gzipSync(JSON.stringify(config)))
console.log('wrote config/open-replay-default.companionconfig')

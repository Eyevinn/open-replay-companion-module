import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipsLayout, controlLayout, GRID, landingLayout, playlistsLayout } from '../src/layout.ts'
import { getPresets } from '../src/presets.ts'

test('every key of both pages is a real preset, used once', () => {
	const presets = getPresets()
	for (const layout of [landingLayout(), controlLayout(), clipsLayout(), playlistsLayout()]) {
		assert.equal(layout.length, GRID.rows)
		const ids = layout.flat().filter((x): x is string => x !== null)
		for (const id of ids) assert.ok(presets[id], `preset ${id}`)
		assert.equal(new Set(ids).size, ids.length, 'no preset twice on a page')
		for (const row of layout) assert.equal(row.length, GRID.columns)
	}
})

test('the landing page has Refresh and 31 replay slots', () => {
	const ids = landingLayout().flat()
	assert.equal(ids[0], 'refresh')
	assert.equal(ids.filter((id) => id?.startsWith('replay_slot_')).length, 31)
	assert.equal(ids.includes(null), false)
})

test('the control page has PRV and PGM at the top and the replay buttons', () => {
	const rows = controlLayout()
	assert.deepEqual(rows[0]?.slice(0, 3), ['back', 'screen_prv', 'screen_pgm'])
	assert.deepEqual(rows[1], ['camera_1', 'camera_2', 'camera_3', 'camera_4', 'camera_5', 'camera_6', 'camera_7', 'camera_8'])
	assert.deepEqual(rows[2]?.slice(0, 5), ['back_10', 'back_1', 'play_pause', 'forward_1', 'forward_10'])
	assert.deepEqual(rows[3], ['length', 'replay', 'clip_last', 'in', 'out', 'mark', 'mark_previous', 'mark_next'])
})

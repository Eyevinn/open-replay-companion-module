import assert from 'node:assert/strict'
import { test } from 'node:test'
import { controlLayout, GRID, landingLayout } from '../src/layout.ts'
import { getPresets } from '../src/presets.ts'

test('every key of both pages is a real preset, used once', () => {
	const presets = getPresets()
	for (const layout of [landingLayout(), controlLayout()]) {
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

test('the control page has PGM and PRV at the top and the replay buttons', () => {
	const rows = controlLayout()
	assert.deepEqual(rows[0]?.slice(0, 3), ['back', 'screen_pgm', 'screen_prv'])
	assert.deepEqual(rows[1], ['camera_1', 'camera_2', 'camera_3', 'camera_4', 'camera_5', 'camera_6', 'camera_7', 'camera_8'])
	assert.deepEqual(rows[2]?.slice(0, 4), ['replay_5', 'replay_10', 'replay_15', 'replay_30'])
	assert.equal(rows[2]?.[7], 'live')
})

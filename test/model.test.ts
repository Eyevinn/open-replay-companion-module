import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeReplays, cameraOnBus, cameraOf, liveCommand, replayCommand, screenIdOf, type ScreenStatus } from '../src/model.ts'

const status = (program: number | null): ScreenStatus => ({
	running: true,
	flowId: 'flow 1',
	state: 'playing',
	group: 'studio-rs-1',
	stromPath: '/api/v1/strom/',
	onAir: 'a',
	side: 'a',
	cameras: [
		{ index: 0, label: 'Skate 1', flowId: 'f0', key: 'k0' },
		{ index: 1, label: 'Skate 2', flowId: 'f1', key: 'k1' },
	],
	mixer: { program },
	liveMarginMs: null,
})

test('the PGM screen is the set id and the PRV screen has -prv', () => {
	assert.equal(screenIdOf('rs-1', 'pgm'), 'rs-1')
	assert.equal(screenIdOf('rs-1', 'prv'), 'rs-1-prv')
})

test('only running replays are listed, by name', () => {
	const sets = [
		{ id: 'c', name: 'Charlie' },
		{ id: 'a', name: 'alpha' },
		{ id: 'b', name: 'Bravo' },
	]
	assert.deepEqual(activeReplays(sets, ['c', 'a']).map((s) => s.id), ['a', 'c'])
	assert.deepEqual(activeReplays(sets, []), [])
	assert.deepEqual(activeReplays(sets, ['zzz']), [])
})

test('a camera is on the bus when the bus shows its input', () => {
	assert.equal(cameraOnBus(status(1), 2), true)
	assert.equal(cameraOnBus(status(1), 1), false)
	assert.equal(cameraOnBus(status(null), 1), false)
	assert.equal(cameraOnBus(status(1), 3), false, 'no such camera')
	assert.equal(cameraOnBus(null, 1), false)
	assert.equal(cameraOf(status(0), 2)?.label, 'Skate 2')
	assert.equal(cameraOf(status(0), 0), null)
})

test('the replay command seeks back from live at the speed', () => {
	assert.deepEqual(replayCommand(10, 0.5), { cmd: 'seek', to: { from_live_ms: 10000 }, speed: 0.5 })
})

test('live carries the replay own margin when it has one', () => {
	assert.deepEqual(liveCommand(status(0)), { cmd: 'live' })
	assert.deepEqual(liveCommand({ ...status(0), liveMarginMs: 2000 }), { cmd: 'live', margin_ms: 2000 })
})

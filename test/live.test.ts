import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WebSocketServer } from 'ws'
import { LiveSocket, behindText, modeOf, parseReplayState, parseSwitcherChange } from '../src/live.ts'
import { localInput, sideOfInput } from '../src/model.ts'

const event = (data: Record<string, unknown>, type = 'PropertyChanged') => JSON.stringify({ type, data })

test('a cut of the switcher is read from the PropertyChanged event of its selector element', () => {
	// Strom reports the element it wrote: `<block>:selector` / `<block>:selector_prv`, property `active_input`.
	assert.deepEqual(parseSwitcherChange(event({ flow_id: 'f1', element_id: 'sw:selector', property_name: 'active_input', value: 3 })), { flowId: 'f1', property: 'program', value: 3, elementId: 'sw:selector' })
	assert.equal(parseSwitcherChange(event({ flow_id: 'f1', element_id: 'sw:selector_prv', property_name: 'active_input', value: '5' }))?.property, 'preview')
	assert.equal(parseSwitcherChange(event({ flow_id: 'f1', element_id: 'sw:strip_mixer', property_name: 'strip_set', value: 1 }))?.property, 'strip_set')
})

test('anything else from Strom is ignored', () => {
	assert.equal(parseSwitcherChange(event({ flow_id: 'f1', element_id: 'sw:selector', property_name: 'volume', value: 0.5 })), null)
	assert.equal(parseSwitcherChange(event({ flow_id: 'f1', element_id: 'other:input', property_name: 'active_input', value: 1 })), null, 'a selector that is not the switcher\'s')
	assert.equal(parseSwitcherChange(event({ flow_id: 'f1', element_id: 'sw:selector', property_name: 'program', value: 1 })), null, 'the block property name is not what Strom reports')
	assert.equal(parseSwitcherChange(event({ flow_id: 'f1' }, 'FlowStateChanged')), null)
	assert.equal(parseSwitcherChange(event({ flow_id: 'f1', element_id: 'sw:selector', property_name: 'active_input', value: -1 })), null)
	assert.equal(parseSwitcherChange(event({ flow_id: 'f1', element_id: 'sw:selector', property_name: 'active_input', value: 1.5 })), null)
	assert.equal(parseSwitcherChange(event({ element_id: 'sw:selector', property_name: 'active_input', value: 1 })), null)
	assert.equal(parseSwitcherChange('not json'), null)
	assert.equal(parseSwitcherChange('null'), null)
})

test('a switcher input maps to a group-local camera, as Open Replay maps it (3 cameras per group)', () => {
	// [a: 0..2][b: 3..5][clip a: 6][clip b: 7]
	assert.equal(localInput('a', 1, 3), 1)
	assert.equal(localInput('b', 4, 3), 1)
	assert.equal(localInput('a', 6, 3), 3, 'the clip player is input N of its group')
	assert.equal(localInput('b', 7, 3), 3)
	assert.equal(localInput('a', 4, 3), null, "the other group's camera is not on this screen")
	assert.equal(localInput('a', 8, 3), null)
	assert.equal(sideOfInput(5, 3), 'b')
})

test('the replay state gives live, speed and how far behind live', () => {
	const live = parseReplayState(JSON.stringify({ type: 'state', ready: 'ready', motion: { live: true, speed: 1 }, on_air: { behind_live_ms: 0 } }))
	assert.deepEqual(live, { live: true, speed: 1, behindLiveMs: 0, ready: 'ready' })
	assert.equal(modeOf(live), 'live')
	const playing = parseReplayState(JSON.stringify({ type: 'state', motion: { live: false, speed: 0.5 }, on_air: { behind_live_ms: 10400 } }))
	assert.equal(modeOf(playing), 'playing')
	assert.equal(behindText(modeOf(playing), playing!.behindLiveMs), '-10.4 s')
	const paused = parseReplayState(JSON.stringify({ type: 'state', motion: { live: false, speed: 0 }, on_air: { behind_live_estimate_ms: 2000 } }))
	assert.equal(modeOf(paused), 'paused')
	assert.equal(behindText('paused', paused!.behindLiveMs), '-2.0 s')
})

test('a state that says nothing has no mode; other messages are not states', () => {
	assert.equal(modeOf(parseReplayState(JSON.stringify({ type: 'state' }))), null)
	assert.equal(parseReplayState(JSON.stringify({ type: 'lagged' })), null)
	assert.equal(parseReplayState('{'), null)
	assert.equal(behindText(null, null), '')
	assert.equal(behindText('live', 500), 'LIVE')
})

test('the socket sends its headers, delivers messages and reconnects after a drop', async () => {
	const seen: Array<string | undefined> = []
	const wss = new WebSocketServer({ port: 0 })
	wss.on('connection', (ws, req) => {
		seen.push(req.headers['authorization'] as string | undefined)
		ws.send('hello')
		if (seen.length === 1) setTimeout(() => ws.close(), 20)
	})
	await new Promise((r) => wss.once('listening', r))
	const port = (wss.address() as { port: number }).port
	const got: string[] = []
	let ups = 0
	let downs = 0
	const sock = new LiveSocket({
		target: async () => ({ url: `ws://127.0.0.1:${port}/x`, headers: { authorization: 'Bearer t' } }),
		onMessage: (d) => got.push(d),
		onUp: () => ups++,
		onDown: () => downs++,
		reconnectMs: 30,
	})
	sock.start()
	const until = async (f: () => boolean) => {
		for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 20))
	}
	await until(() => ups >= 2)
	assert.equal(ups, 2, 'it came up again after the drop')
	assert.ok(downs >= 1)
	assert.deepEqual(seen, ['Bearer t', 'Bearer t'])
	assert.deepEqual(got, ['hello', 'hello'])
	sock.close()
	assert.equal(sock.isUp, false)
	await new Promise((r) => wss.close(r))
})

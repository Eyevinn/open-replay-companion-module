import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { ReplaySocket, applyChanges, behindText, type ReplayView } from '../src/live.ts'

const screen = (side: 'a' | 'b', input: number) => ({ side, input, mode: { state: 'live' as const, speed: 1, behindLiveMs: 0 } })
const state: ReplayView = { running: true, flowId: 'f1', onAir: 'a', activeScreen: 'prv', screens: { pgm: screen('a', 0), prv: screen('b', 0) } }

test('a change sets its dotted paths on a copy, null included', () => {
	const next = applyChanges(state, [
		{ path: 'screens.pgm.input', value: 2 },
		{ path: 'screens.prv.mode.state', value: null },
		{ path: 'activeScreen', value: 'pgm' },
		{ path: '__proto__.polluted', value: 1 },
	])
	assert.equal(next.screens.pgm.input, 2)
	assert.equal(next.screens.prv.mode.state, null)
	assert.equal(next.activeScreen, 'pgm')
	assert.equal(state.screens.pgm.input, 0, 'the old view is not changed')
	assert.equal(({} as Record<string, unknown>)['polluted'], undefined)
})

test('time behind live as button text', () => {
	assert.equal(behindText('live', 500), 'LIVE')
	assert.equal(behindText('playing', 10400), '-10.4 s')
	assert.equal(behindText('paused', null), '')
})

async function server() {
	const wss = new WebSocketServer({ port: 0 })
	await once(wss, 'listening')
	const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`
	return { wss, url }
}

const until = async (ok: () => boolean) => {
	for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10))
	assert.ok(ok(), 'condition not reached')
}

test('the socket keeps the state, resyncs on a gap, and matches answers to commands', async () => {
	const { wss, url } = await server()
	const got: Array<Record<string, unknown>> = []
	const conns: WebSocket[] = []
	let auth = ''
	wss.on('connection', (ws, req) => {
		auth = String(req.headers['authorization'])
		conns.push(ws)
		ws.send(JSON.stringify({ type: 'snapshot', seq: 5, state }))
		ws.on('message', (d) => got.push(JSON.parse(d.toString())))
	})
	const views: ReplayView[] = []
	const sock = new ReplaySocket({ target: async () => ({ url, headers: { authorization: 'Bearer t' } }), onView: (v) => views.push(v), onUp: () => {}, onDown: () => {}, reconnectMs: 20 })
	sock.start()
	await until(() => sock.isUp)
	assert.equal(auth, 'Bearer t')

	conns[0]!.send(JSON.stringify({ type: 'change', seq: 6, changes: [{ path: 'screens.pgm.input', value: 1 }] }))
	await until(() => sock.view?.screens.pgm.input === 1)

	conns[0]!.send(JSON.stringify({ type: 'change', seq: 9, changes: [{ path: 'screens.pgm.input', value: 7 }] }))
	await until(() => got.some((m) => m['cmd'] === 'resync'))
	assert.equal(sock.view?.screens.pgm.input, 1, 'a change after a gap is not applied')
	conns[0]!.send(JSON.stringify({ type: 'snapshot', seq: 10, state }))
	await until(() => sock.view?.screens.pgm.input === 0)

	const ok = sock.command('cut', { screen: 'pgm', source: 2 })
	await until(() => got.some((m) => m['cmd'] === 'cut'))
	const sent = got.find((m) => m['cmd'] === 'cut')!
	assert.equal(sent['source'], 2)
	conns[0]!.send(JSON.stringify({ type: 'ack', seq: sent['seq'], cmd: 'cut' }))
	await ok

	const refused = sock.command('take')
	await until(() => got.some((m) => m['cmd'] === 'take'))
	conns[0]!.send(JSON.stringify({ type: 'error', seq: got.find((m) => m['cmd'] === 'take')!['seq'], error: 'This group has no replay running.' }))
	await assert.rejects(refused, /no replay running/)

	const cut = sock.command('pause', { screen: 'pgm' })
	conns[0]!.terminate()
	await assert.rejects(cut, /dropped/)
	await until(() => conns.length === 2 && sock.isUp)

	sock.close()
	await assert.rejects(sock.command('take'), /down/)
	wss.close()
})

test('a failing connection is reported once per reason, not on every retry', async () => {
	const { wss, url } = await server()
	wss.close()
	await once(wss, 'close')
	const downs: string[] = []
	const sock = new ReplaySocket({ target: async () => ({ url, headers: {} }), onView: () => {}, onUp: () => {}, onDown: (r) => downs.push(r), reconnectMs: 10 })
	sock.start()
	await new Promise((r) => setTimeout(r, 150))
	sock.close()
	assert.equal(downs.length, 1)
})

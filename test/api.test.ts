import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, OpenReplayApi } from '../src/api.ts'

type Call = { url: string; init: RequestInit }

function fakeFetch(answers: Array<{ status?: number; body?: unknown }>): { fetch: typeof fetch; calls: Call[] } {
	const calls: Call[] = []
	let i = 0
	const f = (async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), init: init ?? {} })
		const a = answers[Math.min(i++, answers.length - 1)] ?? {}
		const status = a.status ?? 200
		return new Response(a.body === undefined ? '' : JSON.stringify(a.body), { status, statusText: status === 200 ? 'OK' : 'Error' })
	}) as typeof fetch
	return { fetch: f, calls }
}

test('lists the replay sets and the running ids, with the API key as X-API-Key', async () => {
	const { fetch, calls } = fakeFetch([{ body: [{ id: 'rs-1', name: 'A' }] }, { body: { groups: ['rs-1'] } }])
	const api = new OpenReplayApi({ apiUrl: 'http://or.test/', apiKey: 'k' }, fetch)
	assert.deepEqual(await api.replaySets(), [{ id: 'rs-1', name: 'A' }])
	assert.deepEqual(await api.running(), ['rs-1'])
	assert.equal(calls[0]?.url, 'http://or.test/api/v1/replay-sets')
	assert.equal((calls[0]?.init.headers as Record<string, string>)['x-api-key'], 'k')
})

test('no key, no authorization header', async () => {
	const { fetch, calls } = fakeFetch([{ body: [] }])
	await new OpenReplayApi({ apiUrl: 'http://or.test' }, fetch).replaySets()
	assert.equal((calls[0]?.init.headers as Record<string, string>)['authorization'], undefined)
})

test('the PRV screen is read and cut by its own id', async () => {
	const { fetch, calls } = fakeFetch([{ body: { running: false } }, { body: {} }])
	const api = new OpenReplayApi({ apiUrl: 'http://or.test' }, fetch)
	assert.deepEqual(await api.status('rs-1', 'prv'), { running: false })
	await api.cut('rs-1', 'prv', 3)
	assert.equal(calls[0]?.url, 'http://or.test/api/v1/groups/rs-1-prv/playback')
	assert.equal(calls[1]?.url, 'http://or.test/api/v1/groups/rs-1-prv/playback/program')
	assert.equal(calls[1]?.init.method, 'PUT')
	assert.deepEqual(JSON.parse(String(calls[1]?.init.body)), { source: 3 })
})

test('an error answer becomes an ApiError with the server message and status', async () => {
	const { fetch } = fakeFetch([{ status: 409, body: { error: 'Start the replay again' } }])
	await assert.rejects(new OpenReplayApi({ apiUrl: 'http://or.test' }, fetch).running(), (e: unknown) => e instanceof ApiError && e.status === 409 && e.message === 'Start the replay again')
})

test('a network failure is an ApiError with status 0', async () => {
	const f = (async () => {
		throw new Error('connect ECONNREFUSED')
	}) as unknown as typeof fetch
	await assert.rejects(new OpenReplayApi({ apiUrl: 'http://or.test' }, f).running(), (e: unknown) => e instanceof ApiError && e.status === 0 && /ECONNREFUSED/.test(e.message))
})

test('a command is posted to the Strom proxy with a client_ref', async () => {
	const { fetch, calls } = fakeFetch([{ body: {} }])
	const api = new OpenReplayApi({ apiUrl: 'http://or.test' }, fetch)
	await api.command({ running: true, flowId: 'f', state: 'playing', group: 'g', stromPath: '/api/v1/strom', onAir: 'a', side: 'a', cameras: [], mixer: { program: null }, liveMarginMs: null }, { cmd: 'pause' })
	assert.equal(calls[0]?.url, 'http://or.test/api/v1/strom/api/replay/f/g/command')
	const body = JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>
	assert.equal(body['cmd'], 'pause')
	assert.equal(typeof body['client_ref'], 'string')
})

test('a hosted Open Replay: the access token is exchanged once and sent as a bearer token', async () => {
	const { fetch, calls } = fakeFetch([{ body: { token: 'sat-1', expiry: Math.floor(Date.now() / 1000) + 3600 } }, { body: [] }, { body: { groups: [] } }])
	const api = new OpenReplayApi({ apiUrl: 'https://hosted.test', pat: 'my-pat' }, fetch)
	await api.replaySets()
	await api.running()
	assert.equal(calls.length, 3, 'one exchange, two calls')
	assert.equal(calls[0]?.url, 'https://token.svc.prod.osaas.io/servicetoken')
	assert.equal((calls[0]?.init.headers as Record<string, string>)['x-pat-jwt'], 'Bearer my-pat')
	assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { serviceId: 'eyevinn-open-replay' })
	assert.equal((calls[1]?.init.headers as Record<string, string>)['authorization'], 'Bearer sat-1')
	assert.equal((calls[2]?.init.headers as Record<string, string>)['authorization'], 'Bearer sat-1')
})

test('a redirect to a sign-in page is an error that says what to do, never an answer', async () => {
	const { fetch } = fakeFetch([{ status: 302 }])
	await assert.rejects(new OpenReplayApi({ apiUrl: 'https://hosted.test' }, fetch).replaySets(), (e: unknown) => e instanceof ApiError && e.status === 401 && /Liivo access token/.test(e.message))
})

test('a refused token is renewed once, then the call fails', async () => {
	const fresh = { body: { token: 'sat', expiry: Math.floor(Date.now() / 1000) + 3600 } }
	const { fetch, calls } = fakeFetch([fresh, { status: 401 }, fresh, { status: 401 }])
	await assert.rejects(new OpenReplayApi({ apiUrl: 'https://hosted.test', pat: 'p' }, fetch).replaySets(), (e: unknown) => e instanceof ApiError && /did not accept/.test(e.message))
	assert.equal(calls.length, 4, 'exchange, call, new exchange, call')
})

test('a wrong access token gives the token service message', async () => {
	const { fetch } = fakeFetch([{ status: 400, body: {} }])
	await assert.rejects(new OpenReplayApi({ apiUrl: 'https://hosted.test', pat: 'bad' }, fetch).replaySets(), (e: unknown) => e instanceof ApiError && /token service refused/.test(e.message))
})

test('the strip set is read from the switcher block, and the strip is moved by the replay set route', async () => {
	const { fetch, calls } = fakeFetch([{ body: { properties: { strip_set: 1, program: 3 } } }, { body: { screen: 'prv', side: 'b', stripSet: 1 } }])
	const api = new OpenReplayApi({ apiUrl: 'http://or.test' }, fetch)
	const st = { flowId: 'f1', stromPath: '/api/v1/strom' } as unknown as Parameters<OpenReplayApi['stripSet']>[0]
	assert.equal(await api.stripSet(st), 1)
	await api.moveStrip('rs-1', 'prv')
	assert.equal(calls[0]?.url, 'http://or.test/api/v1/strom/api/flows/f1/blocks/sw/properties')
	assert.equal(calls[1]?.url, 'http://or.test/api/v1/replay-sets/rs-1/strip')
	assert.equal(calls[1]?.init.method, 'PUT')
	assert.deepEqual(JSON.parse(String(calls[1]?.init.body)), { screen: 'prv' })
})

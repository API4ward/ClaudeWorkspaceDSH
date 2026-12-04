import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { CalcSnapshot } from '@deepseek-ai/dsh-calc/client'
import { CalcSource, type CalcFrames, type CalcRemote } from '../src/client/source.ts'

const snapshot: CalcSnapshot = { expression: '1+1', result: 2, history: [], revision: 1 }
const ok = (value: CalcSnapshot): Promise<RemoteResult<CalcSnapshot>> => Promise.resolve({ ok: true, value })

/** A hand-fed `watch` stream. */
function frames() {
  const queue: (CalcSnapshot | Error)[] = []
  let wake: (() => void) | undefined
  let closed = false
  const accepted = vi.fn()
  const stream: CalcFrames = {
    async* [Symbol.asyncIterator]() {
      for (;;) {
        while (queue.length === 0 && !closed) await new Promise<void>((resolve) => { wake = resolve })
        if (closed) return
        const next = queue.shift()!
        if (next instanceof Error) throw next
        yield { value: next, accept: accepted }
      }
    },
    dispose: () => { closed = true; wake?.(); return Promise.resolve() },
  }
  return { stream, accepted, push: (value: CalcSnapshot | Error) => { queue.push(value); wake?.() } }
}

function setup(remote: Partial<CalcRemote> = {}) {
  const feed = frames()
  let carrierFailed = (): void => {}
  const warn = vi.fn()
  const source = new CalcSource({
    remote: { setExpression: () => ok(snapshot), clearHistory: () => ok(snapshot), ...remote },
    watch: (failed) => { carrierFailed = failed; return feed.stream },
    warn,
  })
  return { source, feed, warn, carrierFailed: () => { carrierFailed() } }
}

describe('CalcSource', () => {
  it('shows each frame and marks the stream failed while the carrier reconnects', async () => {
    const { source, feed, carrierFailed } = setup()
    expect(source.state.getSnapshot()).toEqual({ status: 'loading' })
    feed.push(snapshot)
    await vi.waitFor(() => { expect(source.state.getSnapshot()).toEqual({ status: 'ready', snapshot }) })
    expect(feed.accepted).toHaveBeenCalledTimes(1)
    carrierFailed()
    expect(source.state.getSnapshot()).toEqual({ status: 'failed', snapshot })
    expect(await source.actions.edit(() => ({ expression: '1+1', commit: false }))).toBe(true)
    expect(source.state.getSnapshot().status).toBe('failed')
    await source.dispose()
  })

  it('reports a stream that ends with an error', async () => {
    const { source, feed, warn } = setup()
    const error = new Error('gone')
    feed.push(error)
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledWith(error) })
    expect(source.state.getSnapshot().status).toBe('failed')
    await source.dispose()
  })

  it('ignores frames, answers, and failures after disposal', async () => {
    const { source, feed, warn } = setup()
    await source.dispose()
    feed.push(new Error('late'))
    feed.push(snapshot)
    expect(await source.actions.clearHistory()).toBe(false)
    expect(source.state.getSnapshot()).toEqual({ status: 'loading' })
    expect(warn).not.toHaveBeenCalled()
  })

  it('ignores an answer that arrives after disposal', async () => {
    let answer: ((result: RemoteResult<CalcSnapshot>) => void) | undefined
    const clearHistory = () => new Promise<RemoteResult<CalcSnapshot>>((resolve) => { answer = resolve })
    const { source, feed } = setup({ clearHistory })
    feed.push(snapshot)
    await vi.waitFor(() => { expect(source.state.getSnapshot().status).toBe('ready') })
    const cleared = source.actions.clearHistory()
    await vi.waitFor(() => { expect(answer).not.toBeUndefined() })
    await source.dispose()
    answer?.({ ok: true, value: { ...snapshot, history: [], revision: 2 } })
    expect(await cleared).toBe(false)
    expect(source.state.getSnapshot().snapshot?.revision).toBe(1)
  })

  it('drops a frame or a stream failure that arrives after disposal', async () => {
    const warn = vi.fn()
    const open = (frame: () => CalcSnapshot): CalcFrames => ({
      async* [Symbol.asyncIterator]() { yield { value: frame(), accept: () => {} } },
      dispose: () => Promise.resolve(),
    })
    const remote = { setExpression: () => ok(snapshot), clearHistory: () => ok(snapshot) }
    const late = new CalcSource({ remote, watch: () => open(() => snapshot), warn })
    await late.dispose()
    expect(late.state.getSnapshot()).toEqual({ status: 'loading' })
    const broken = new CalcSource({ remote, watch: () => open(() => { throw new Error('gone') }), warn })
    await broken.dispose()
    expect(broken.state.getSnapshot()).toEqual({ status: 'loading' })
    expect(warn).not.toHaveBeenCalled()
  })

  it('runs queued edits in order, each on the state the previous answer left, and drops older frames', async () => {
    let at = 0
    const setExpression = vi.fn<CalcRemote['setExpression']>((expression) => {
      at += 1
      return ok({ expression, history: [], revision: at })
    })
    const { source, feed } = setup({ setExpression })
    expect(await source.actions.edit(shown => ({ expression: `${shown.expression}1`, commit: false }))).toBe(false)
    feed.push({ expression: '', history: [], revision: 0 })
    await vi.waitFor(() => { expect(source.state.getSnapshot().status).toBe('ready') })
    const typed = ['1', '2', '+', '3'].map(key => source.actions.edit(shown => ({ expression: shown.expression + key, commit: false })))
    expect(await Promise.all(typed)).toEqual([true, true, true, true])
    expect(setExpression.mock.calls.map(call => call[0])).toEqual(['1', '12', '12+', '12+3'])
    feed.push({ expression: '12', history: [], revision: 2 })
    feed.push({ expression: '12+3', history: [], revision: 4 })
    await vi.waitFor(() => { expect(feed.accepted).toHaveBeenCalledTimes(3) })
    expect(source.state.getSnapshot().snapshot?.expression).toBe('12+3')
    await source.dispose()
    expect(await source.actions.edit(() => ({ expression: 'x', commit: false }))).toBe(false)
  })

  it('shows an accepted answer at once and keeps a refusal until the next success', async () => {
    const setExpression = vi.fn<CalcRemote['setExpression']>()
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('calc/refused', 'too long', { code: 'invalid-input' }) })
      .mockResolvedValueOnce({ ok: true, value: snapshot })
    const { source, feed } = setup({ setExpression })
    feed.push({ expression: '', history: [], revision: 0 })
    await vi.waitFor(() => { expect(source.state.getSnapshot().status).toBe('ready') })
    expect(await source.actions.edit(() => ({ expression: '1'.repeat(300), commit: false }))).toBe(false)
    expect(source.failure.getSnapshot()).toBe('too long')
    expect(await source.actions.edit(() => ({ expression: '1+1', commit: true }))).toBe(true)
    expect(setExpression).toHaveBeenLastCalledWith('1+1', true)
    expect(source.failure.getSnapshot()).toBeNull()
    expect(source.state.getSnapshot()).toEqual({ status: 'ready', snapshot })
    expect(await source.actions.clearHistory()).toBe(true)
    await source.dispose()
  })
})

/**
 * Hand a task from another machine to this machine's agent: create an ordinary
 * session in the workspace, submit the task as a user message, and wait (up to
 * a limit) for the turn to end. The agent runs with this machine's model,
 * tools, and approvals; the other machine only receives the answer.
 */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent, SessionId, TurnEndReason } from '@deepseek-ai/dsh-session'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { AioError } from './errors.ts'
import type { AgentTaskResult, WorkspaceView } from './types.ts'

/**
 * The text this machine's agent receives.
 * @param from - name of the machine that sent the task.
 * @param task - the task text.
 * @returns the user message text.
 */
export function taskMessage(from: string, task: string): string {
  return `[Task from machine "${from}" via All-in-one]\n\n${task}`
}

function lastAssistantText(ctx: Context, sessionId: SessionId): string {
  const agent = ctx.get('agents')?.get(sessionId)
  if (agent === undefined) return ''
  const messages = agent.session.deriveMessages()
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    const text = message.content
      .filter((block: ContentBlock): block is ContentBlock & { type: 'text'; text: string } => block.type === 'text')
      .map(block => block.text)
      .join('\n')
      .trim()
    if (text !== '') return text
  }
  return ''
}

/**
 * Run a task in a workspace with this machine's agent.
 * @param ctx - Host context with the session controller and agent registry.
 * @param workspace - target workspace.
 * @param from - name of the requesting machine.
 * @param task - what to do.
 * @param waitSeconds - how long to wait for the answer.
 * @param signal - cancellation of the wait (the session keeps running).
 * @returns the session and the answer, or what the agent has said so far.
 */
export async function runAgentTask(
  ctx: Context,
  workspace: WorkspaceView,
  from: string,
  task: string,
  waitSeconds: number,
  signal: AbortSignal,
): Promise<AgentTaskResult> {
  const controller = ctx.get('sessionController')
  if (controller === undefined) throw new AioError('remote-failed', 'This machine does not run agent sessions.')
  const { sessionId } = await controller.create({ workspaceId: brandString<WorkspaceId>(workspace.id) })
  let resolveEnd: (reason: TurnEndReason) => void = () => undefined
  const ended = new Promise<TurnEndReason>((resolve) => { resolveEnd = resolve })
  const stop = ctx.on('session/event', (session: Session, event: SessionEvent) => {
    if (session.id === sessionId && event.type === 'turn/end') resolveEnd((event.data as { reason: TurnEndReason }).reason)
  })
  let timer: NodeJS.Timeout | undefined
  try {
    await controller.prompt({
      requestId: brandString<SessionRequestId>(randomUUID()),
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: taskMessage(from, task) }],
    }, signal)
    const waited = await Promise.race([
      ended,
      new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, waitSeconds * 1000) }),
      new Promise<undefined>((resolve) => { signal.addEventListener('abort', () => { resolve(undefined) }, { once: true }) }),
    ])
    const answer = lastAssistantText(ctx, sessionId)
    if (waited === undefined) return { sessionId, status: 'running', answer }
    if (waited.kind === 'error') {
      const message = (waited as { error?: { message?: string } }).error?.message ?? 'the turn failed'
      return { sessionId, status: 'failed', answer: answer === '' ? message : `${answer}\n\n(${message})` }
    }
    if (waited.kind === 'completed' || waited.kind === 'max-tokens') return { sessionId, status: 'answered', answer }
    return { sessionId, status: 'failed', answer: answer === '' ? `the turn ended (${waited.kind})` : answer }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    stop()
  }
}

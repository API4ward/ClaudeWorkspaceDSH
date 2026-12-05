/** Decorative occupant of the All-in-one page's sidebar entry. */
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render two linked screens at the size the sidebar asks for; the sidebar owns the accessible label.
 * @param props - the sidebar's icon share.
 * @returns the decorative icon.
 */
export function AioIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="4" width="8" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="8" height="6.5" rx="1.5" />
      <path d="M6.5 10.5v3.5a2 2 0 0 0 2 2h5M17.5 13.5V10a2 2 0 0 0-2-2h-5" />
    </svg>
  )
}

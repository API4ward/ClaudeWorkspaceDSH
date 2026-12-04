/** Decorative occupant of the __TITLE_EN__ page's sidebar entry. TODO: pick a fitting icon from dsh-client-ui-primitives. */
import { IconLightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the glyph at the size the sidebar asks for; the sidebar owns the accessible label.
 * @param props - the sidebar's icon share.
 * @returns the decorative icon.
 */
export function __PASCAL__Icon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconLightOutlineRegular size={size} />
}

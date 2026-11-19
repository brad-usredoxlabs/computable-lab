import type { AnchorHTMLAttributes } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'

/** Journey doors change the working pane without reloading the conversation.
 * Isolated non-routed previews retain an ordinary, inspectable anchor. */
export function JourneyDoorLink({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const routed = useInRouterContext()
  return routed && href ? <Link to={href} {...props} /> : <a {...(href ? { href } : {})} {...props} />
}

export const destinations = [
  { id: 'dashboard', label: 'Dashboard', path: '/workspace' },
  { id: 'projects', label: 'Projects', path: '/projects' },
  { id: 'gather', label: 'Gather', path: '/gather' },
  { id: 'library', label: 'Library', path: '/library' },
  { id: 'analysis', label: 'Analyze', path: '/analysis' },
]
export const tools = [
  ['Runs', '/runs'],
  ['Claims', '/claims'],
  ['Lab', '/lab'],
  ['Sequences', '/sequences/library'],
  ['Chat', '/chat'],
  ['Registry', '/registry'],
  ['Browser', '/browser'],
  ['Event Editor', '/event-editor'],
  ['Paper drafts', '/library?view=drafts'],
] as const

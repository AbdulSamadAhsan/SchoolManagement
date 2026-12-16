import type { Actions } from './model'

// A shortcut from a related page opens the relevant panel for staff with multiple grants.
let panel = ''
export function openFollowups(navigate: Actions['navigate'], target: string) {
  panel = target
  navigate('followups')
}
export function selectedPanel() {
  return panel
}
export function clearPanel() {
  panel = ''
}

// Use the same disclosure control as a keyboard or pointer user before following a module.
export async function expandModules(page) {
  const menu = page.getByRole('navigation', { name: 'Main navigation' })
  await menu.waitFor()
  const expand = menu.getByRole('button', { name: 'Expand all', exact: true })
  if (await expand.isVisible()) await expand.click()
}

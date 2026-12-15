import { createContext, useContext } from 'react'
import { schoolName } from './model'

export const colors = {
  forest: '#086953',
  ocean: '#075e94',
  indigo: '#4943a3',
  berry: '#9f315e',
  slate: '#334863',
}
export type Branding = {
  name: string
  logo: string
  accent: keyof typeof colors
  tagline: string
  revision: number
}
export const defaultBranding: Branding = {
  name: schoolName,
  logo: '',
  accent: 'forest',
  tagline: '',
  revision: 0,
}
export const BrandContext = createContext(defaultBranding)
export const useBranding = () => useContext(BrandContext)

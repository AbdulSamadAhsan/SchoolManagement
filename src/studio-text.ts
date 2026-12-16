import { request } from './model'

const cap = 40000
async function office(bytes: Uint8Array) {
  const { unzipSync, strFromU8 } = await import('fflate')
  let expanded = 0
  const entries = unzipSync(bytes, {
    filter: (entry) => {
      if (
        !/^(word\/document|ppt\/slides\/slide\d+|xl\/(sharedStrings|worksheets\/sheet\d+))\.xml$/i.test(
          entry.name,
        )
      )
        return false
      expanded += Math.max(entry.originalSize, entry.size)
      if (expanded > 8 * 1024 * 1024) throw new Error('Document too large.')
      return true
    },
  })
  const parser = new DOMParser()
  let text = ''
  for (const name of Object.keys(entries).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const xml = strFromU8(entries[name])
    if (/<!DOCTYPE|<\?xml-stylesheet/i.test(xml)) throw new Error()
    const doc = parser.parseFromString(xml, 'application/xml')
    const element = name.startsWith('xl/') ? (name.includes('sharedStrings') ? 'si' : 'is') : 'p'
    for (const node of doc.getElementsByTagNameNS('*', element)) {
      text += Array.from(node.getElementsByTagNameNS('*', 't'), (t) => t.textContent).join('') + ' '
      if (text.length > cap) return text
    }
  }
  return text
}
async function pdf(bytes: Uint8Array) {
  const [pdfjs, { default: worker }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  const task = pdfjs.getDocument({
    data: bytes,
    useWorkerFetch: false,
    disableFontFace: true,
    useSystemFonts: false,
  })
  let text = ''
  try {
    const doc = await task.promise
    for (let page = 1; page <= Math.min(40, doc.numPages) && text.length <= cap; page++) {
      const pageData = await doc.getPage(page)
      const lines = await pageData.getTextContent()
      text += lines.items.map((t) => ('str' in t ? t.str : '')).join(' ') + ' '
      pageData.cleanup()
    }
  } finally {
    await task.destroy()
  }
  return text
}
export async function extract(id: string) {
  const { name, data } = await request<{ name: string; data: string }>('files/' + id)
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  return extractBytes(name, bytes)
}
export async function extractBytes(name: string, bytes: Uint8Array) {
  const text = /\.(txt|csv)$/i.test(name)
    ? new TextDecoder().decode(bytes)
    : /\.pdf$/i.test(name)
      ? await pdf(bytes)
      : await office(bytes)
  return text.replace(/\s+/g, ' ').trim().slice(0, cap)
}
export interface Source {
  url: string
  title: string
  text: string
}

export async function lookup(query: string, provider: string) {
  if (provider === 'web')
    return (await request<{ sources: Source[] }>('webcheck', { approved: true, query }, 'POST')).sources
  const url = new URL('https://en.wikipedia.org/w/api.php')
  url.search = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    origin: '*',
    generator: 'search',
    gsrnamespace: '0',
    gsrsearch: query,
    gsrlimit: '5',
    prop: 'extracts',
    exlimit: '5',
    explaintext: '1',
    exintro: '1',
    exchars: '1200',
  }).toString()
  const result = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  })
  if (!result.ok) throw new Error('Wikipedia search is unavailable.')
  const response = await result.json()
  if (response.error) throw new Error('Wikipedia search is unavailable.')
  const entries: Source[] = []
  for (const page of response.query?.pages || []) {
    if (Number.isInteger(page.pageid) && typeof page.extract === 'string' && page.extract)
      entries.push({
        url: 'https://en.wikipedia.org/?curid=' + page.pageid,
        title: String(page.title),
        text: page.extract.slice(0, 1200),
      })
  }
  return entries
}

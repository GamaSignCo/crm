const SEARCH_METHOD = 'frappe.desk.search.search_link'

export class LinkSearch {
  constructor(fetch) {
    this.fetch = fetch
    this.data = null
    this.version = 0
    this.lastKey = null
  }

  async load(doctype, txt, filters, force = false) {
    if (!doctype) return
    const request = linkSearchRequest(doctype, txt, filters)
    const key = JSON.stringify(request.params)
    if (!force && key === this.lastKey) return

    this.invalidate()
    const version = this.version
    const data = await this.fetch(request)
    if (version !== this.version) return
    this.data = data
    this.lastKey = key
  }

  invalidate() {
    this.version += 1
    this.data = null
    this.lastKey = null
  }
}

export function linkSearchRequest(doctype, txt, filters) {
  const params = { txt, doctype }
  if (filters) {
    params.filters =
      typeof filters === 'string' ? filters : JSON.stringify(filters)
  }
  return {
    url: SEARCH_METHOD,
    method: 'POST',
    params,
  }
}

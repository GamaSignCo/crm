import { describe, expect, it, vi } from 'vitest'
import { LinkSearch, linkSearchRequest } from '@/utils/linkSearch'

function pending() {
  let resolve, reject
  const promise = new Promise((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

describe('link search transport', () => {
  it('uses POST for small searches as well as filtered searches', () => {
    const request = linkSearchRequest('Address', '', [])
    expect(request.url).toBe('frappe.desk.search.search_link')
    expect(request.method).toBe('POST')
    expect(request.params).toEqual({
      doctype: 'Address',
      txt: '',
      filters: '[]',
    })
  })

  it('keeps all 2061 addresses in the request body, not the URL', () => {
    const names = Array.from(
      { length: 2061 },
      (_, i) => `Şube ${i} - Çankaya-Sevkiyat`,
    )
    const request = linkSearchRequest('Address', 'Şube', {
      name: ['in', names],
    })
    expect(request.method).toBe('POST')
    expect(request.url).not.toContain('?')
    expect(JSON.parse(request.params.filters)).toEqual({ name: ['in', names] })
    expect(request.params.txt).toBe('Şube')
  })

  it('does not double-encode an existing JSON filter', () => {
    const filters = '{"name":["in",["ADDR-1"]]}'
    expect(linkSearchRequest('Address', '', filters).params.filters).toBe(
      filters,
    )
  })

  it('preserves native array filters and an empty allowed-name list', () => {
    const filters = [['Address', 'name', 'in', []]]
    expect(
      JSON.parse(linkSearchRequest('Address', '', filters).params.filters),
    ).toEqual(filters)
  })
})

describe('link search results', () => {
  it('shows results from a successful search', async () => {
    const rows = [{ value: 'ADDR-1', label: 'Survey site' }]
    const search = new LinkSearch(vi.fn().mockResolvedValue(rows))
    await search.load('Address', '', { name: ['in', ['ADDR-1']] })
    expect(search.data).toEqual(rows)
  })

  it('clears old choices before the next request finishes', async () => {
    const next = pending()
    const fetch = vi
      .fn()
      .mockResolvedValueOnce([{ value: 'OTHER-CUSTOMER' }])
      .mockReturnValueOnce(next.promise)
    const search = new LinkSearch(fetch)
    await search.load('Address', '', [])
    const loading = search.load('Address', '', { name: ['in', ['ADDR-1']] })
    expect(search.data).toBeNull()
    next.resolve([{ value: 'ADDR-1' }])
    await loading
    expect(search.data).toEqual([{ value: 'ADDR-1' }])
  })

  it('does not restore unfiltered choices when the filtered request fails', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce([{ value: 'OTHER-CUSTOMER' }])
      .mockRejectedValueOnce(new Error('network failure'))
    const search = new LinkSearch(fetch)
    await search.load('Address', '', [])
    await expect(
      search.load('Address', '', { name: ['in', ['ADDR-1']] }),
    ).rejects.toThrow('network failure')
    expect(search.data).toBeNull()
  })

  it('ignores an earlier response that arrives after the current response', async () => {
    const old = pending()
    const fetch = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce([{ value: 'CURRENT' }])
    const search = new LinkSearch(fetch)
    const first = search.load('Address', '', [])
    await search.load('Address', '', { name: ['in', ['CURRENT']] })
    old.resolve([{ value: 'UNFILTERED' }])
    await first
    expect(search.data).toEqual([{ value: 'CURRENT' }])
  })

  it('invalidates an in-flight search before the debounce starts a replacement', async () => {
    const old = pending()
    const search = new LinkSearch(() => old.promise)
    const first = search.load('Address', '', [])
    search.invalidate()
    old.resolve([{ value: 'UNFILTERED' }])
    await first
    expect(search.data).toBeNull()
  })

  it('does not clear newer results when an older request fails', async () => {
    const old = pending()
    const fetch = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce([{ value: 'CURRENT' }])
    const search = new LinkSearch(fetch)
    const first = search.load('Address', '', [])
    await search.load('Address', '', { name: ['in', ['CURRENT']] })
    old.reject(new Error('old failure'))
    await expect(first).rejects.toThrow('old failure')
    expect(search.data).toEqual([{ value: 'CURRENT' }])
  })

  it('does not repeat a completed identical search unless forced', async () => {
    const fetch = vi.fn().mockResolvedValue([{ value: 'ADDR-1' }])
    const search = new LinkSearch(fetch)
    await search.load('Address', '', [])
    await search.load('Address', '', [])
    expect(fetch).toHaveBeenCalledTimes(1)
    await search.load('Address', '', [], true)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('allows retrying a failed search', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValueOnce([{ value: 'ADDR-1' }])
    const search = new LinkSearch(fetch)
    await expect(search.load('Address', '', [])).rejects.toThrow('failed')
    await search.load('Address', '', [])
    expect(search.data).toEqual([{ value: 'ADDR-1' }])
  })

  it('does not share results between separate fields', async () => {
    const first = new LinkSearch(vi.fn().mockResolvedValue([{ value: 'A' }]))
    const second = new LinkSearch(vi.fn().mockResolvedValue([{ value: 'B' }]))
    await Promise.all([
      first.load('Address', '', []),
      second.load('Address', '', []),
    ])
    expect(first.data).toEqual([{ value: 'A' }])
    expect(second.data).toEqual([{ value: 'B' }])
    first.invalidate()
    expect(second.data).toEqual([{ value: 'B' }])
  })

  it('does not send a request without a target doctype', async () => {
    const fetch = vi.fn()
    const search = new LinkSearch(fetch)
    await search.load('', '', [])
    expect(fetch).not.toHaveBeenCalled()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import Link from '@/components/Controls/Link.vue'

const requests = vi.hoisted(() => [])

vi.mock('@/utils', () => ({ isTranslatable: () => false }))
vi.mock('frappe-ui', () => ({
  createResource: (request) => ({
    fetch: () =>
      new Promise((resolve, reject) => {
        requests.push({ ...request, resolve, reject })
      }),
  }),
}))
vi.mock('@/components/frappe-ui/Autocomplete.vue', async () => {
  const { defineComponent, h, ref } = await import('vue')
  return {
    default: defineComponent({
      props: ['options'],
      setup(props, { expose }) {
        expose({ query: ref('') })
        return () => h('pre', JSON.stringify(props.options))
      },
    }),
  }
})

let app, host

function mount(filters = []) {
  const props = reactive({ doctype: 'Address', filters })
  host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(Link, props) })
  app.component('Button', { render: () => null })
  app.mount(host)
  return props
}

async function finish(request, data) {
  request.resolve(data)
  await Promise.resolve()
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
  requests.length = 0
})

afterEach(() => {
  app?.unmount()
  host?.remove()
  vi.useRealTimers()
})

describe('Link control search integration', () => {
  it('sends the complete large Address filter through POST', async () => {
    const names = Array.from({ length: 2061 }, (_, i) => `ADDR-${i}`)
    mount({ name: ['in', names] })
    await vi.advanceTimersByTimeAsync(350)
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe('frappe.desk.search.search_link')
    expect(requests[0].method).toBe('POST')
    expect(JSON.parse(requests[0].params.filters).name[1]).toEqual(names)
    await finish(requests[0], [{ value: 'ADDR-1', label: 'Customer site' }])
    expect(host.textContent).toContain('Customer site')
  })

  it('clears unfiltered choices immediately and keeps them hidden after failure', async () => {
    const props = mount()
    await vi.advanceTimersByTimeAsync(350)
    await finish(requests[0], [
      { value: 'OTHER-CUSTOMER', label: 'Other customer' },
    ])
    expect(host.textContent).toContain('Other customer')
    props.filters = { name: ['in', ['ALLOWED']] }
    await nextTick()
    expect(host.textContent).not.toContain('Other customer')
    expect(requests).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(350)
    requests[1].reject(new Error('search failed'))
    await Promise.resolve()
    await nextTick()
    expect(host.textContent).not.toContain('Other customer')
  })

  it('cannot restore an old result during the filter-change debounce', async () => {
    const props = mount()
    await vi.advanceTimersByTimeAsync(350)
    props.filters = { name: ['in', ['ALLOWED']] }
    await nextTick()
    await finish(requests[0], [{ value: 'OTHER-CUSTOMER' }])
    expect(host.textContent).not.toContain('OTHER-CUSTOMER')
    await vi.advanceTimersByTimeAsync(350)
    await finish(requests[1], [{ value: 'ALLOWED' }])
    expect(host.textContent).toContain('ALLOWED')
  })

  it('keeps the new party results when an old request completes last', async () => {
    const props = mount({ name: ['in', ['OLD']] })
    await vi.advanceTimersByTimeAsync(350)
    props.filters = { name: ['in', ['CURRENT']] }
    await nextTick()
    await vi.advanceTimersByTimeAsync(350)
    await finish(requests[1], [{ value: 'CURRENT' }])
    await finish(requests[0], [{ value: 'OLD' }])
    expect(host.textContent).toContain('CURRENT')
    expect(host.textContent).not.toContain('OLD')
  })
})

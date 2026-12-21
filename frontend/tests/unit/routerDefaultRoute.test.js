const state = vi.hoisted(() => ({
  call: vi.fn(),
  guard: null,
  loggedIn: true,
  permitted: true,
  defaultView: null,
  views: [],
  start: null,
}))

vi.mock('frappe-ui', () => ({ call: state.call }))
vi.mock('vue-router', () => ({
  START_LOCATION: {},
  createWebHistory: vi.fn(),
  createRouter: () => ({
    hasRoute: (name) => ['Leads', 'Deals', 'Contacts'].includes(name),
    beforeEach: (guard) => { state.guard = guard },
  }),
}))
vi.mock('@/stores/session', () => ({
  sessionStore: () => ({ isLoggedIn: state.loggedIn }),
}))
vi.mock('@/stores/users', () => ({
  usersStore: () => ({
    users: { fetched: true, promise: Promise.resolve() },
    isCrmUser: () => state.permitted,
  }),
}))
vi.mock('@/stores/views', () => ({
  viewsStore: () => ({
    views: { promise: Promise.resolve(), data: state.views },
    getDefaultView: () => state.defaultView,
  }),
}))

beforeEach(async () => {
  vi.resetModules()
  state.call.mockReset().mockResolvedValue('Leads')
  state.loggedIn = true
  state.permitted = true
  state.defaultView = null
  state.views = []
  vi.stubGlobal('window', {
    crm_setup_pending: false,
    sysdefaults: {},
    location: { href: '' },
    innerWidth: 600,
  })
  await import('@/router.js')
  state.start = (await import('vue-router')).START_LOCATION
})

afterEach(() => vi.unstubAllGlobals())

function navigate(name = 'Home', from = state.start) {
  const next = vi.fn()
  const finished = state.guard(
    { name, query: {}, params: {}, matched: [{}] }, from, next,
  )
  return { next, finished }
}

describe('v16 landing routes with Gama authorization', () => {
  it('imports call and authorizes mobile default navigation', async () => {
    const { next, finished } = navigate()
    await finished
    expect(state.call).toHaveBeenCalledExactlyOnceWith(
      'crm.api.session.get_default_route', { preferred: 'Leads' },
    )
    expect(next).toHaveBeenCalledExactlyOnceWith({ name: 'Leads' })
  })

  it('keeps an authorized mobile custom view', async () => {
    state.defaultView = {
      route_name: 'Deals', type: 'kanban', name: 'my-deals', is_standard: false,
    }
    state.call.mockResolvedValue('Deals')
    const { next, finished } = navigate()
    await finished
    expect(next).toHaveBeenCalledExactlyOnceWith({
      name: 'Deals', params: { viewType: 'kanban' }, query: { view: 'my-deals' },
    })
  })

  it('drops a disallowed custom view when the server selects a fallback', async () => {
    state.defaultView = {
      route_name: 'Deals', type: 'kanban', name: 'private-view', is_standard: false,
    }
    state.call.mockResolvedValue('Contacts')
    const { next, finished } = navigate()
    await finished
    expect(next).toHaveBeenCalledExactlyOnceWith({
      name: 'Contacts', params: { viewType: 'list' },
    })
  })

  it('does not bypass a rejected authorization request', async () => {
    const denial = new Error('Permission denied')
    state.call.mockRejectedValue(denial)
    const { next, finished } = navigate()
    await expect(finished).rejects.toBe(denial)
    expect(next).not.toHaveBeenCalled()
  })

  it('retains upstream desktop Home without a resource redirect', async () => {
    window.innerWidth = 1280
    const { next, finished } = navigate()
    await finished
    expect(next).toHaveBeenCalledExactlyOnceWith()
    expect(state.call).not.toHaveBeenCalled()
  })

  it('authorizes a configured desktop landing route', async () => {
    window.innerWidth = 1280
    window.sysdefaults.crm_landing_page = 'Deals'
    state.call.mockResolvedValue('Contacts')
    const { next, finished } = navigate()
    await finished
    expect(state.call).toHaveBeenCalledExactlyOnceWith(
      'crm.api.session.get_default_route', { preferred: 'Deals' },
    )
    expect(next).toHaveBeenCalledExactlyOnceWith({
      name: 'Contacts', params: { viewType: 'list' },
    })
  })

  it('keeps an authorized desktop saved view', async () => {
    window.innerWidth = 1280
    window.sysdefaults.crm_landing_page = 'saved'
    state.views = [{ name: 'saved', route_name: 'Deals', type: 'kanban' }]
    state.call.mockResolvedValue('Deals')
    const { next, finished } = navigate()
    await finished
    expect(next).toHaveBeenCalledExactlyOnceWith({
      name: 'Deals', params: { viewType: 'kanban' }, query: { view: 'saved' },
    })
  })

  it('does not repeat a desktop landing redirect on internal navigation', async () => {
    window.innerWidth = 1280
    window.sysdefaults.crm_landing_page = 'Deals'
    const { next, finished } = navigate('Home', { name: 'Previous' })
    await finished
    expect(next).toHaveBeenCalledExactlyOnceWith()
    expect(state.call).not.toHaveBeenCalled()
  })

  it('denies non-CRM users before calling the RPC', async () => {
    state.permitted = false
    const { next, finished } = navigate()
    await finished
    expect(next).toHaveBeenCalledExactlyOnceWith({ name: 'Not Permitted' })
    expect(state.call).not.toHaveBeenCalled()
  })

  it('redirects guests to login without the RPC', async () => {
    state.loggedIn = false
    const { next, finished } = navigate()
    await finished
    expect(window.location.href).toBe('/login?redirect-to=/crm')
    expect(next).not.toHaveBeenCalled()
    expect(state.call).not.toHaveBeenCalled()
  })

  it('retains the setup redirect', async () => {
    window.crm_setup_pending = true
    const { next, finished } = navigate()
    await finished
    expect(next).toHaveBeenCalledExactlyOnceWith({ name: 'Setup' })
    expect(state.call).not.toHaveBeenCalled()
  })

  it('leaves Setup after completion', async () => {
    const { next, finished } = navigate('Setup')
    await finished
    expect(next).toHaveBeenCalledExactlyOnceWith({ name: 'Home' })
    expect(state.call).not.toHaveBeenCalled()
  })
})

import { useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'
const TOKEN_KEY = 'solar_dashboard_token'
const USER_KEY = 'solar_dashboard_user'
const RELAY_LABELS = {
  water_heater: 'Water heater',
  water_pump: 'Water pump',
  reverse_osmosis: 'Reverse osmosis',
}

const emptyLogin = {
  email: 'admin@admin.com',
  password: 'test1234',
}

const emptyOverride = {
  battery_voltage: '',
  battery_temperature: '',
  ambient_temperature: '',
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || '')
  const [currentUser, setCurrentUser] = useState(() => {
    const saved = localStorage.getItem(USER_KEY)
    return saved ? JSON.parse(saved) : null
  })
  const [loginForm, setLoginForm] = useState(emptyLogin)
  const [loginError, setLoginError] = useState('')
  const [view, setView] = useState('dashboard')
  const [status, setStatus] = useState(null)
  const [latestReading, setLatestReading] = useState(null)
  const [system, setSystem] = useState(null)
  const [alerts, setAlerts] = useState([])
  const [errors, setErrors] = useState([])
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [newUser, setNewUser] = useState({
    email: '',
    password: '',
    role: 'user',
    status: 'active',
  })
  const [overrideForm, setOverrideForm] = useState(emptyOverride)

  const apiFetch = useCallback(
    async (path, options = {}) => {
      const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...options.headers,
        },
      })
      const text = await response.text()
      const data = text ? JSON.parse(text) : null

      if (!response.ok) {
        const error = new Error(data?.message || `Request failed: ${response.status}`)
        error.status = response.status
        throw error
      }
      return data
    },
    [token],
  )

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
    setToken('')
    setCurrentUser(null)
    setStatus(null)
    setUsers([])
  }, [])

  const loadDashboard = useCallback(async () => {
    if (!token) return
    try {
      const [statusData, systemData, alertData, errorData] = await Promise.all([
        apiFetch('/status'),
        apiFetch('/system/status').catch(() => null),
        apiFetch('/alerts').catch(() => []),
        apiFetch('/errors/recent').catch(() => []),
      ])
      setStatus(statusData)
      setSystem(systemData)
      setAlerts(Array.isArray(alertData) ? alertData : [])
      setErrors(Array.isArray(errorData) ? errorData : [])
      setMessage('')
    } catch (error) {
      if (error.status === 401 || error.status === 403) logout()
      setMessage(error.message)
    }
  }, [apiFetch, logout, token])

  const loadLatestReading = useCallback(async () => {
    if (!token) return
    try {
      const data = await apiFetch('/readings/latest')
      setLatestReading(data)
      if (data?.manual_override?.enabled) {
        setOverrideForm({
          battery_voltage: valueForInput(data.manual_override.battery_voltage),
          battery_temperature: valueForInput(data.manual_override.battery_temperature),
          ambient_temperature: valueForInput(data.manual_override.ambient_temperature),
        })
      }
    } catch (error) {
      setMessage(error.message)
    }
  }, [apiFetch, token])

  const loadUsers = useCallback(async () => {
    if (!token || currentUser?.role !== 'admin') return
    try {
      const data = await apiFetch('/admin/users')
      setUsers(data.users || [])
    } catch (error) {
      setMessage(error.message)
    }
  }, [apiFetch, currentUser?.role, token])

  useEffect(() => {
    loadDashboard()
    const interval = setInterval(loadDashboard, 8000)
    return () => clearInterval(interval)
  }, [loadDashboard])

  useEffect(() => {
    if (view === 'users') loadUsers()
    if (view === 'override') loadLatestReading()
  }, [loadLatestReading, loadUsers, view])

  async function handleLogin(event) {
    event.preventDefault()
    setLoading(true)
    setLoginError('')
    try {
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginForm),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || 'Login failed')
      localStorage.setItem(TOKEN_KEY, data.access_token)
      localStorage.setItem(USER_KEY, JSON.stringify(data.user))
      setToken(data.access_token)
      setCurrentUser(data.user)
      setView('dashboard')
    } catch (error) {
      setLoginError(error.message)
    } finally {
      setLoading(false)
    }
  }

  async function updateRelay(relayName, state) {
    const previous = status
    setStatus((value) => ({
      ...value,
      relay_states: { ...(value?.relay_states || {}), [relayName]: state },
    }))
    try {
      await apiFetch(`/relays/${relayName}`, {
        method: 'POST',
        body: JSON.stringify({ state }),
      })
      await loadDashboard()
    } catch (error) {
      setStatus(previous)
      setMessage(error.message)
    }
  }

  async function createUser(event) {
    event.preventDefault()
    setLoading(true)
    try {
      await apiFetch('/admin/users', {
        method: 'POST',
        body: JSON.stringify(newUser),
      })
      setNewUser({ email: '', password: '', role: 'user', status: 'active' })
      setMessage('User created')
      await loadUsers()
    } catch (error) {
      setMessage(error.message)
    } finally {
      setLoading(false)
    }
  }

  async function changeUserStatus(userId, action) {
    try {
      await apiFetch(`/admin/users/${userId}/${action}`, { method: 'POST' })
      await loadUsers()
    } catch (error) {
      setMessage(error.message)
    }
  }

  async function deleteUser(userId) {
    try {
      await apiFetch(`/admin/users/${userId}`, { method: 'DELETE' })
      await loadUsers()
    } catch (error) {
      setMessage(error.message)
    }
  }

  async function acknowledgeAlert(alertId) {
    try {
      await apiFetch(`/alerts/${alertId}/ack`, { method: 'POST' })
      await loadDashboard()
    } catch (error) {
      setMessage(error.message)
    }
  }

  async function saveOverride(event) {
    event.preventDefault()
    setLoading(true)
    try {
      await apiFetch('/override/readings', {
        method: 'POST',
        body: JSON.stringify({
          battery_voltage: Number(overrideForm.battery_voltage),
          battery_temperature: Number(overrideForm.battery_temperature),
          ambient_temperature: Number(overrideForm.ambient_temperature),
        }),
      })
      setMessage('Manual override enabled')
      await loadLatestReading()
      await loadDashboard()
    } catch (error) {
      setMessage(error.message)
    } finally {
      setLoading(false)
    }
  }

  async function stopOverride(mode) {
    setLoading(true)
    try {
      await apiFetch('/override/readings', {
        method: 'POST',
        body: JSON.stringify(mode === 'clear' ? { clear: true } : { enabled: false }),
      })
      setMessage(mode === 'clear' ? 'Manual override cleared' : 'Manual override disabled')
      if (mode === 'clear') setOverrideForm(emptyOverride)
      await loadLatestReading()
      await loadDashboard()
    } catch (error) {
      setMessage(error.message)
    } finally {
      setLoading(false)
    }
  }

  const metrics = useMemo(() => makeMetrics(status), [status])

  if (!token) {
    return (
      <main className="login-shell">
        <section className="login-panel">
          <div>
            <p className="eyebrow">Solar HTTP backend</p>
            <h1>Operations dashboard</h1>
            <p className="muted">
              Sign in to monitor live inverter telemetry, relay state, alerts, and user access.
            </p>
          </div>
          <form className="login-form" onSubmit={handleLogin}>
            <label>
              Email
              <input
                value={loginForm.email}
                onChange={(event) => setLoginForm({ ...loginForm, email: event.target.value })}
                type="email"
                autoComplete="email"
                required
              />
            </label>
            <label>
              Password
              <input
                value={loginForm.password}
                onChange={(event) => setLoginForm({ ...loginForm, password: event.target.value })}
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            {loginError && <p className="error-text">{loginError}</p>}
            <button className="primary-button" disabled={loading}>
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
        </section>
      </main>
    )
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div>
          <p className="eyebrow">Solar site1</p>
          <h1>Live control</h1>
        </div>
        <nav>
          <button className={view === 'dashboard' ? 'active' : ''} onClick={() => setView('dashboard')}>
            Dashboard
          </button>
          <button
            className={view === 'users' ? 'active' : ''}
            onClick={() => setView('users')}
            disabled={currentUser?.role !== 'admin'}
          >
            Users
          </button>
          <button
            className={view === 'override' ? 'active' : ''}
            onClick={() => setView('override')}
            disabled={currentUser?.role !== 'admin'}
          >
            Override
          </button>
        </nav>
        <div className="session-box">
          <span>{currentUser?.email}</span>
          <small>{currentUser?.role} / {currentUser?.status}</small>
          <button onClick={logout}>Log out</button>
        </div>
      </aside>

      <section className="content">
        {message && <button className="notice" onClick={() => setMessage('')}>{message}</button>}
        {view === 'dashboard' ? (
          <Dashboard
            acknowledgeAlert={acknowledgeAlert}
            alerts={alerts}
            errors={errors}
            loadDashboard={loadDashboard}
            metrics={metrics}
            status={status}
            system={system}
            updateRelay={updateRelay}
          />
        ) : view === 'users' ? (
          <Users
            changeUserStatus={changeUserStatus}
            createUser={createUser}
            currentUser={currentUser}
            deleteUser={deleteUser}
            loading={loading}
            newUser={newUser}
            setNewUser={setNewUser}
            users={users}
          />
        ) : (
          <ManualOverride
            latestReading={latestReading}
            loading={loading}
            overrideForm={overrideForm}
            saveOverride={saveOverride}
            setOverrideForm={setOverrideForm}
            stopOverride={stopOverride}
          />
        )}
      </section>
    </main>
  )
}

function ManualOverride({
  latestReading,
  loading,
  overrideForm,
  saveOverride,
  setOverrideForm,
  stopOverride,
}) {
  const manualOverride = latestReading?.manual_override

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Manual readings</p>
          <h2>Override telemetry</h2>
          <p className="muted">
            Set temporary dashboard values for battery voltage, battery temperature, and ambient temperature.
          </p>
        </div>
      </header>

      <section className="two-column">
        <article className="panel">
          <div className="panel-head">
            <h3>Override state</h3>
            <span>{manualOverride?.enabled ? 'enabled' : 'disabled'}</span>
          </div>
          <dl className="detail-list">
            <div><dt>System status</dt><dd>{latestReading?.system_status || 'waiting'}</dd></div>
            <div><dt>Updated by</dt><dd>{manualOverride?.updated_by || '--'}</dd></div>
            <div><dt>Updated at</dt><dd>{formatDate(manualOverride?.updated_at)}</dd></div>
            <div><dt>Battery voltage</dt><dd>{numberUnit(manualOverride?.battery_voltage, 'V')}</dd></div>
            <div><dt>Battery temp</dt><dd>{numberUnit(manualOverride?.battery_temperature, 'C')}</dd></div>
            <div><dt>Ambient temp</dt><dd>{numberUnit(manualOverride?.ambient_temperature, 'C')}</dd></div>
          </dl>
        </article>

        <article className="panel">
          <div className="panel-head">
            <h3>Set values</h3>
            <span>POST /override/readings</span>
          </div>
          <form className="override-form" onSubmit={saveOverride}>
            <label>
              Battery voltage
              <input
                min="0"
                step="0.1"
                type="number"
                value={overrideForm.battery_voltage}
                onChange={(event) => setOverrideForm({ ...overrideForm, battery_voltage: event.target.value })}
                required
              />
            </label>
            <label>
              Battery temperature
              <input
                step="0.1"
                type="number"
                value={overrideForm.battery_temperature}
                onChange={(event) => setOverrideForm({ ...overrideForm, battery_temperature: event.target.value })}
                required
              />
            </label>
            <label>
              Ambient temperature
              <input
                step="0.1"
                type="number"
                value={overrideForm.ambient_temperature}
                onChange={(event) => setOverrideForm({ ...overrideForm, ambient_temperature: event.target.value })}
                required
              />
            </label>
            <div className="override-actions">
              <button className="primary-button" disabled={loading}>
                {loading ? 'Saving...' : 'Enable override'}
              </button>
              <button type="button" onClick={() => stopOverride('disable')} disabled={loading}>
                Disable
              </button>
              <button type="button" className="danger" onClick={() => stopOverride('clear')} disabled={loading}>
                Clear
              </button>
            </div>
          </form>
        </article>
      </section>
    </>
  )
}

function Dashboard({ acknowledgeAlert, alerts, errors, loadDashboard, metrics, status, system, updateRelay }) {
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Backend 192.168.0.122:5001</p>
          <h2>System dashboard</h2>
          <p className="muted">Last reading {formatDate(status?.timestamp)} / gateway {status?.gateway_status || 'unknown'}</p>
        </div>
        <button className="secondary-button" onClick={loadDashboard}>Refresh</button>
      </header>

      <section className="status-strip">
        <StatusPill label="Backend" ok={system?.backend_online} />
        <StatusPill label="MQTT" ok={system?.mqtt_connected} />
        <StatusPill label="Gateway" ok={status?.gateway_status === 'online'} />
        <StatusPill label="Fresh data" ok={status?.data_fresh} />
      </section>

      <section className="metric-grid">
        {metrics.map((metric) => (
          <article className="metric-card" key={metric.label}>
            <span>{metric.label}</span>
            <strong>{metric.value}</strong>
            <small>{metric.detail}</small>
            <div className="meter">
              <i style={{ width: `${metric.percent}%` }} />
            </div>
          </article>
        ))}
      </section>

      <section className="two-column">
        <InverterPanel title="Main inverter" inverter={status?.main_inverter} />
        <InverterPanel title="Water inverter" inverter={status?.water_inverter} />
      </section>

      <section className="two-column">
        <article className="panel">
          <div className="panel-head">
            <h3>Relay controls</h3>
            <span>{status?.stale?.relays ? 'stale' : 'confirmed'}</span>
          </div>
          <div className="relay-list">
            {Object.entries(RELAY_LABELS).map(([key, label]) => (
              <label className="relay-row" key={key}>
                <span>
                  <strong>{label}</strong>
                  <small>{key}</small>
                </span>
                <input
                  checked={Boolean(status?.relay_states?.[key])}
                  onChange={(event) => updateRelay(key, event.target.checked)}
                  type="checkbox"
                />
              </label>
            ))}
          </div>
        </article>

        <article className="panel">
          <div className="panel-head">
            <h3>Environment</h3>
            <span>{status?.dht11?.status || 'unknown'}</span>
          </div>
          <dl className="detail-list">
            <div><dt>Ambient temperature</dt><dd>{numberUnit(status?.ambient_temperature, 'C')}</dd></div>
            <div><dt>Humidity</dt><dd>{numberUnit(status?.humidity, '%')}</dd></div>
            <div><dt>City electricity</dt><dd>{status?.utility_states?.city_electricity ? 'Available' : 'Unavailable'}</dd></div>
            <div><dt>Generator</dt><dd>{status?.utility_states?.generator ? 'On' : 'Off'}</dd></div>
          </dl>
        </article>
      </section>

      <section className="two-column">
        <ListPanel
          action={acknowledgeAlert}
          actionLabel="Ack"
          empty="No alerts returned"
          items={alerts}
          title="Alerts"
          type="alerts"
        />
        <ListPanel empty="No recent system errors" items={errors} title="Recent errors" type="errors" />
      </section>
    </>
  )
}

function Users({ changeUserStatus, createUser, currentUser, deleteUser, loading, newUser, setNewUser, users }) {
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Admin tools</p>
          <h2>User access</h2>
          <p className="muted">Create, pause, activate, disable, or remove accounts.</p>
        </div>
      </header>

      <form className="user-form" onSubmit={createUser}>
        <input
          placeholder="email"
          type="email"
          value={newUser.email}
          onChange={(event) => setNewUser({ ...newUser, email: event.target.value })}
          required
        />
        <input
          placeholder="password"
          type="password"
          value={newUser.password}
          onChange={(event) => setNewUser({ ...newUser, password: event.target.value })}
          required
        />
        <select value={newUser.role} onChange={(event) => setNewUser({ ...newUser, role: event.target.value })}>
          <option value="user">user</option>
          <option value="admin">admin</option>
        </select>
        <select value={newUser.status} onChange={(event) => setNewUser({ ...newUser, status: event.target.value })}>
          <option value="active">active</option>
          <option value="paused">paused</option>
          <option value="disabled">disabled</option>
        </select>
        <button className="primary-button" disabled={loading}>{loading ? 'Creating...' : 'Add user'}</button>
      </form>

      <article className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Updated</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>{user.email}</td>
                  <td>{user.role}</td>
                  <td><span className={`badge ${user.status}`}>{user.status}</span></td>
                  <td>{formatDate(user.updated_at)}</td>
                  <td className="actions">
                    <button onClick={() => changeUserStatus(user.id, 'activate')}>Activate</button>
                    <button onClick={() => changeUserStatus(user.id, 'pause')}>Pause</button>
                    <button onClick={() => changeUserStatus(user.id, 'disable')}>Disable</button>
                    <button
                      className="danger"
                      disabled={user.id === currentUser?.id}
                      onClick={() => deleteUser(user.id)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </>
  )
}

function InverterPanel({ inverter, title }) {
  return (
    <article className="panel">
      <div className="panel-head">
        <h3>{title}</h3>
        <span>{inverter?.work_state || inverter?.status || 'waiting'}</span>
      </div>
      <dl className="detail-list">
        <div><dt>Battery</dt><dd>{numberUnit(inverter?.battery_voltage, 'V')}</dd></div>
        <div><dt>PV voltage</dt><dd>{numberUnit(inverter?.pv_voltage, 'V')}</dd></div>
        <div><dt>PV power</dt><dd>{numberUnit(inverter?.pv_power, 'W')}</dd></div>
        <div><dt>Load</dt><dd>{numberUnit(inverter?.load_power_w, 'W')}</dd></div>
        <div><dt>AC output</dt><dd>{numberUnit(inverter?.ac_output_voltage, 'V')}</dd></div>
        <div><dt>Temperature</dt><dd>{numberUnit(inverter?.inverter_temperature_c, 'C')}</dd></div>
      </dl>
    </article>
  )
}

function ListPanel({ action, actionLabel, empty, items, title, type }) {
  return (
    <article className="panel">
      <div className="panel-head">
        <h3>{title}</h3>
        <span>{items.length}</span>
      </div>
      <div className="event-list">
        {items.length === 0 && <p className="muted">{empty}</p>}
        {items.slice(0, 5).map((item) => (
          <div className="event-row" key={item.id || `${item.timestamp}-${item.error}`}>
            <div>
              <strong>{type === 'alerts' ? item.alert_type : item.source}</strong>
              <p>{item.message || item.error}</p>
              <small>{formatDate(item.timestamp || item.published_at)}</small>
            </div>
            {action && !item.acknowledged && (
              <button onClick={() => action(item.id)}>{actionLabel}</button>
            )}
          </div>
        ))}
      </div>
    </article>
  )
}

function StatusPill({ label, ok }) {
  return (
    <div className={`status-pill ${ok ? 'ok' : 'bad'}`}>
      <i />
      <span>{label}</span>
    </div>
  )
}

function makeMetrics(status) {
  return [
    {
      label: 'Battery voltage',
      value: numberUnit(status?.battery_voltage, 'V'),
      detail: status?.system_status || 'No system state yet',
      percent: percent(status?.battery_voltage, 64),
    },
    {
      label: 'Panel voltage',
      value: numberUnit(status?.panel_voltage, 'V'),
      detail: 'Main inverter PV input',
      percent: percent(status?.panel_voltage, 180),
    },
    {
      label: 'Load current',
      value: numberUnit(status?.load_current ?? status?.current, 'A'),
      detail: 'AC output current',
      percent: percent(status?.load_current ?? status?.current, 20),
    },
    {
      label: 'Battery temp',
      value: numberUnit(status?.battery_temperature, 'C'),
      detail: 'Main inverter temperature',
      percent: percent(status?.battery_temperature, 80),
    },
  ]
}

function numberUnit(value, unit) {
  return Number.isFinite(Number(value)) ? `${Number(value).toFixed(1)} ${unit}` : '--'
}

function percent(value, max) {
  if (!Number.isFinite(Number(value))) return 0
  return Math.max(4, Math.min(100, (Number(value) / max) * 100))
}

function formatDate(value) {
  if (!value) return 'waiting'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

function valueForInput(value) {
  return Number.isFinite(Number(value)) ? String(value) : ''
}

export default App

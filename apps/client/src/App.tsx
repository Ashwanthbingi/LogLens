import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Background, Controls, ReactFlow, type Edge, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { BrowserRouter, Link, Outlet, Route, Routes, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import {
  ApiClientError,
  createIncident,
  createInvestigation,
  getBatch,
  getCorrelationGraph,
  getErrorGroups,
  getEvents,
  getHealth,
  getIncident,
  getInvestigation,
  listBatches,
  listInvestigations,
  updateIncidentStatus,
  uploadBatch,
} from './lib/apiClient'
import type {
  BatchSummary,
  CorrelationGraph,
  ErrorGroup,
  EventPage,
  HealthResult,
  Incident,
  IncidentStatus,
  InvestigationRun,
  ParserType,
} from '@loglens/contracts'
import './App.css'

type LoadState<T> = { kind: 'loading' } | { kind: 'ready'; value: T } | { kind: 'error'; message: string }

function messageOf(error: unknown): string {
  return error instanceof ApiClientError ? error.message : 'Something went wrong. Please try again.'
}

function HealthStatus() {
  const [state, setState] = useState<LoadState<HealthResult>>({ kind: 'loading' })
  useEffect(() => {
    let active = true
    const refresh = () => {
      void getHealth().then(
        (value) => {
          if (active) setState({ kind: 'ready', value })
        },
        (error: unknown) => {
          if (active) setState({ kind: 'error', message: messageOf(error) })
        },
      )
    }
    refresh()
    const timer = window.setInterval(refresh, 15000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  if (state.kind === 'loading') return <span className="health-chip">API checking…</span>
  if (state.kind === 'error') return <span className="health-chip health-chip-error">API unavailable</span>
  const healthy = state.value.status === 'ok'
  return (
    <span className={`health-chip ${healthy ? 'health-chip-good' : 'health-chip-warn'}`} role="status">
      API {healthy ? 'healthy' : 'degraded'} · Mongo {state.value.mongo} · Redis {state.value.redis}
    </span>
  )
}

function AppShell() {
  return (
    <div className="app-shell">
      <header className="topbar">
        <Link className="brand" to="/">
          LogLens
        </Link>
        <p>Evidence-driven incident investigation</p>
        <nav className="topnav" aria-label="Primary navigation">
          <Link to="/">Dashboard</Link>
          <Link to="/architecture-demo">Architecture &amp; Demo</Link>
        </nav>
        <HealthStatus />
      </header>
      <main className="page">
        <Outlet />
      </main>
      <footer className="footer">
        Local evaluation app · Use synthetic or scrubbed logs only · No authentication is configured
      </footer>
    </div>
  )
}

function ErrorNotice({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="notice notice-error" role="alert">
      <span>{message}</span>
      {retry && (
        <button type="button" className="button button-secondary" onClick={retry}>
          Retry
        </button>
      )}
    </div>
  )
}

function DashboardPage() {
  const navigate = useNavigate()
  const [batches, setBatches] = useState<LoadState<BatchSummary[]>>({ kind: 'loading' })
  const [file, setFile] = useState<File | null>(null)
  const [parserType, setParserType] = useState<ParserType>('jsonl')
  const [deploymentMarkers, setDeploymentMarkers] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uploadResult, setUploadResult] = useState('')

  const loadBatches = () => {
    setBatches({ kind: 'loading' })
    void listBatches().then(
      (result) => setBatches({ kind: 'ready', value: result.items }),
      (reason: unknown) => setBatches({ kind: 'error', message: messageOf(reason) }),
    )
  }
  useEffect(() => {
    let active = true
    void listBatches().then(
      (result) => {
        if (active) setBatches({ kind: 'ready', value: result.items })
      },
      (reason: unknown) => {
        if (active) setBatches({ kind: 'error', message: messageOf(reason) })
      },
    )
    return () => {
      active = false
    }
  }, [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!file) {
      setError('Choose a log file before uploading.')
      return
    }
    setError('')
    setUploadResult('')
    setBusy(true)
    try {
      const result = await uploadBatch(file, parserType, deploymentMarkers)
      setUploadResult(
        result.duplicate
          ? 'This file already exists; opened the existing batch.'
          : 'Upload accepted and queued for processing.',
      )
      navigate(`/batches/${encodeURIComponent(result.batchId)}`)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
      loadBatches()
    }
  }

  const uploadSample = async () => {
    setError('')
    setBusy(true)
    try {
      const response = await fetch('/samples/sample-logs.jsonl')
      if (!response.ok) throw new Error('Sample file is unavailable.')
      const content = await response.text()
      const sample = new File([content], 'sample-logs.jsonl', { type: 'application/x-ndjson' })
      const markerJson = JSON.stringify([
        {
          service: 'payment-service',
          version: '2.4.0',
          deployedAt: '2026-12-15T10:02:00.000Z',
          note: 'Synthetic demonstration deployment marker',
        },
      ])
      const result = await uploadBatch(sample, 'jsonl', markerJson)
      navigate(`/batches/${encodeURIComponent(result.batchId)}`)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
      loadBatches()
    }
  }

  return (
    <section>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Incident workspace</p>
          <h1>Investigate log evidence</h1>
          <p className="lede">
            Upload a scrubbed log bundle, inspect deterministic groups and relationships, then review bounded
            AI-assisted hypotheses.
          </p>
        </div>
      </div>
      <div className="dashboard-grid">
        <section className="panel upload-panel">
          <h2>Upload a log batch</h2>
          <p className="muted">JSONL or the documented timestamped plaintext format. Maximum 5 MB.</p>
          <form onSubmit={(event) => void submit(event)} className="form-stack">
            <label>
              Log file
              <input
                type="file"
                accept=".jsonl,.ndjson,.log,.txt"
                onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)}
                aria-describedby="upload-guidance"
              />
            </label>
            <p id="upload-guidance" className="fine-print">
              Only synthetic or scrubbed logs; redaction is best-effort.
            </p>
            <label>
              Parser
              <select value={parserType} onChange={(event) => setParserType(event.currentTarget.value as ParserType)}>
                <option value="jsonl">JSONL</option>
                <option value="plaintext">Timestamped plaintext</option>
              </select>
            </label>
            <label>
              Deployment markers (optional JSON)
              <textarea
                rows={4}
                value={deploymentMarkers}
                onChange={(event) => setDeploymentMarkers(event.currentTarget.value)}
                placeholder='[{"service":"payment-service","version":"2.4.0","deployedAt":"2026-12-15T10:02:00Z"}]'
              />
            </label>
            {error && <ErrorNotice message={error} />}
            {uploadResult && (
              <p className="notice notice-success" role="status">
                {uploadResult}
              </p>
            )}
            <div className="button-row">
              <button className="button button-primary" type="submit" disabled={busy}>
                {busy ? 'Uploading…' : 'Upload logs'}
              </button>
              <button
                className="button button-secondary"
                type="button"
                onClick={() => void uploadSample()}
                disabled={busy}
              >
                Load synthetic demo
              </button>
            </div>
          </form>
        </section>
        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Recent work</p>
              <h2>Log batches</h2>
            </div>
            <button type="button" className="button button-secondary" onClick={loadBatches}>
              Refresh
            </button>
          </div>
          {batches.kind === 'loading' && <p role="status">Loading batches…</p>}
          {batches.kind === 'error' && <ErrorNotice message={batches.message} retry={loadBatches} />}
          {batches.kind === 'ready' && batches.value.length === 0 && (
            <div className="empty-state">
              <strong>No batches yet</strong>
              <span>Upload the synthetic demo to create your first investigation.</span>
            </div>
          )}
          {batches.kind === 'ready' && batches.value.length > 0 && (
            <ul className="batch-list">
              {batches.value.map((batch) => (
                <li key={batch.batchId}>
                  <Link to={`/batches/${encodeURIComponent(batch.batchId)}`}>
                    <span>
                      <strong>{batch.parserType.toUpperCase()} batch</strong>
                      <small>{new Date(batch.createdAt).toLocaleString()}</small>
                    </span>
                    <span className={`status-badge status-${batch.status}`}>{batch.status}</span>
                    <span className="muted">
                      {batch.stats.acceptedEvents} events · {batch.stats.errorGroups} groups
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="notice notice-neutral">
        <strong>Evidence before explanation.</strong> Error groups and graph links are deterministic. AI findings are
        hypotheses, not confirmed causes; every citation must resolve to the saved evidence snapshot.
      </section>
    </section>
  )
}

function BatchFrame() {
  const { batchId = '' } = useParams()
  const [batch, setBatch] = useState<LoadState<BatchSummary>>({ kind: 'loading' })
  const [refreshKey, setRefreshKey] = useState(0)
  useEffect(() => {
    let active = true
    void getBatch(batchId).then(
      (value) => {
        if (active) setBatch({ kind: 'ready', value })
      },
      (error: unknown) => {
        if (active) setBatch({ kind: 'error', message: messageOf(error) })
      },
    )
    return () => {
      active = false
    }
  }, [batchId, refreshKey])

  if (batch.kind === 'loading') return <p role="status">Loading batch…</p>
  if (batch.kind === 'error')
    return <ErrorNotice message={batch.message} retry={() => setRefreshKey((key) => key + 1)} />
  const value = batch.value
  return (
    <section>
      <div className="page-heading compact-heading">
        <div>
          <Link className="back-link" to="/">
            ← All batches
          </Link>
          <p className="eyebrow">Batch {value.batchId}</p>
          <h1>Batch overview</h1>
        </div>
        <span className={`status-badge status-${value.status}`}>{value.status}</span>
      </div>
      <div className="stat-grid">
        <Stat label="Accepted events" value={value.stats.acceptedEvents} />
        <Stat label="Malformed records" value={value.stats.malformedRecords} />
        <Stat label="Error groups" value={value.stats.errorGroups} />
        <Stat label="Redacted fields" value={value.stats.redactedFields} />
      </div>
      {value.status === 'queued' || value.status === 'parsing' || value.status === 'correlating' ? (
        <div className="notice notice-neutral" role="status">
          Processing is still in progress. This page will refresh in a few seconds.
        </div>
      ) : null}
      {value.status === 'partial' && (
        <div className="notice notice-warn">
          Some records were malformed; the accepted events and groups remain available.
        </div>
      )}
      {value.errorCode && <div className="notice notice-error">Batch processing stopped ({value.errorCode}).</div>}
      <nav className="tabs" aria-label="Batch views">
        <Link to={`/batches/${encodeURIComponent(batchId)}`}>Overview</Link>
        <Link to={`/batches/${encodeURIComponent(batchId)}/events`}>Events</Link>
        <Link to={`/batches/${encodeURIComponent(batchId)}/groups`}>Error groups</Link>
        <Link to={`/batches/${encodeURIComponent(batchId)}/graph`}>Evidence graph</Link>
      </nav>
      <BatchRefresh batch={value} refresh={() => setRefreshKey((key) => key + 1)} />
      <Outlet context={value} />
    </section>
  )
}

function BatchRefresh({ batch, refresh }: { batch: BatchSummary; refresh: () => void }) {
  useEffect(() => {
    if (!['queued', 'parsing', 'correlating'].includes(batch.status)) return
    const timer = window.setTimeout(refresh, 2500)
    return () => window.clearTimeout(timer)
  }, [batch.status, refresh])
  return null
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat-card">
      <span>{label}</span>
      <strong>{value.toLocaleString()}</strong>
    </div>
  )
}

function BatchOverview() {
  const batch = useOutletContext<BatchSummary>()
  return (
    <div className="panel">
      <h2>Processing summary</h2>
      <dl className="detail-grid">
        <div>
          <dt>Parser</dt>
          <dd>{batch.parserType}</dd>
        </div>
        <div>
          <dt>Input size</dt>
          <dd>{(batch.byteLength / 1024).toFixed(1)} KB</dd>
        </div>
        <div>
          <dt>Total lines</dt>
          <dd>{batch.stats.totalLines.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Deployment markers</dt>
          <dd>{batch.stats.deploymentMarkerCount}</dd>
        </div>
      </dl>
      {batch.diagnostics.length > 0 && (
        <details className="diagnostics">
          <summary>Parse diagnostics ({batch.diagnostics.length} shown)</summary>
          <ul>
            {batch.diagnostics.map((diagnostic, index) => (
              <li key={`${diagnostic.sourceLine}-${index}`}>
                Line {diagnostic.sourceLine}: {diagnostic.code}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="button-row">
        <Link className="button button-secondary" to="events">
          Browse events
        </Link>
        <Link className="button button-secondary" to="groups">
          Review error groups
        </Link>
      </div>
    </div>
  )
}

function EventsPage() {
  const batch = useOutletContext<BatchSummary>()
  const [level, setLevel] = useState('')
  const [service, setService] = useState('')
  const [cursor, setCursor] = useState('')
  const queryKey = JSON.stringify([cursor, level, service])
  const [pageState, setPageState] = useState<{ queryKey: string; state: LoadState<EventPage> }>({
    queryKey: '',
    state: { kind: 'loading' },
  })
  const page = pageState.queryKey === queryKey ? pageState.state : { kind: 'loading' as const }
  const [reloadKey, setReloadKey] = useState(0)
  useEffect(() => {
    let active = true
    void getEvents(batch.batchId, {
      ...(cursor ? { cursor } : {}),
      ...(level ? { level } : {}),
      ...(service.trim() ? { service: service.trim() } : {}),
    }).then(
      (value) => {
        if (active) setPageState({ queryKey, state: { kind: 'ready', value } })
      },
      (error: unknown) => {
        if (active) setPageState({ queryKey, state: { kind: 'error', message: messageOf(error) } })
      },
    )
    return () => {
      active = false
    }
  }, [batch.batchId, cursor, level, queryKey, reloadKey, service])
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>Normalized events</h2>
          <p className="muted">
            {page.kind === 'ready' ? `${page.value.total} matching events` : 'Paginated, sanitized records'}
          </p>
        </div>
      </div>
      <div className="filters">
        <label>
          Level
          <select
            value={level}
            onChange={(event) => {
              setCursor('')
              setLevel(event.currentTarget.value)
            }}
          >
            <option value="">All levels</option>
            {['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL', 'UNKNOWN'].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Service
          <input
            value={service}
            onChange={(event) => {
              setCursor('')
              setService(event.currentTarget.value)
            }}
            placeholder="Filter by service"
          />
        </label>
      </div>
      {page.kind === 'loading' && <p role="status">Loading events…</p>}
      {page.kind === 'error' && <ErrorNotice message={page.message} retry={() => setReloadKey((key) => key + 1)} />}
      {page.kind === 'ready' && page.value.items.length === 0 && (
        <div className="empty-state">No events match these filters.</div>
      )}
      {page.kind === 'ready' && page.value.items.length > 0 && (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Level</th>
                  <th>Service</th>
                  <th>Message</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {page.value.items.map((event) => (
                  <tr key={event.eventId}>
                    <td>{event.timestamp ? new Date(event.timestamp).toLocaleTimeString() : '—'}</td>
                    <td>
                      <span className={`level level-${event.level.toLowerCase()}`}>{event.level}</span>
                    </td>
                    <td>{event.service}</td>
                    <td className="message-cell">{event.message}</td>
                    <td>
                      {event.sourceLineStart
                        ? `L${event.sourceLineStart}${event.sourceLineEnd && event.sourceLineEnd !== event.sourceLineStart ? `–${event.sourceLineEnd}` : ''}`
                        : event.eventId}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="button-row pagination">
            <span className="muted">
              Showing {page.value.items.length} of {page.value.total}
            </span>
            {page.value.nextCursor && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setCursor(page.value.nextCursor ?? '')}
              >
                Next page
              </button>
            )}
            {cursor && (
              <button type="button" className="button button-secondary" onClick={() => setCursor('')}>
                First page
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function GroupsPage() {
  const batch = useOutletContext<BatchSummary>()
  const navigate = useNavigate()
  const [groups, setGroups] = useState<LoadState<ErrorGroup[]>>({ kind: 'loading' })
  const [selected, setSelected] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    void getErrorGroups(batch.batchId).then(
      (result) => {
        if (active) setGroups({ kind: 'ready', value: result.items })
      },
      (reason: unknown) => {
        if (active) setGroups({ kind: 'error', message: messageOf(reason) })
      },
    )
    return () => {
      active = false
    }
  }, [batch.batchId])
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const incident = await createIncident({
        batchId: batch.batchId,
        title: title.trim() || `Investigation of ${selected.length} error group${selected.length === 1 ? '' : 's'}`,
        selectedGroupIds: selected,
      })
      navigate(`/incidents/${encodeURIComponent(incident.incidentId)}`)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>Error groups</h2>
          <p className="muted">Fingerprints and counts are deterministic; WARN and INFO events remain context.</p>
        </div>
      </div>
      {groups.kind === 'loading' && <p role="status">Loading groups…</p>}
      {groups.kind === 'error' && <ErrorNotice message={groups.message} />}
      {groups.kind === 'ready' && groups.value.length === 0 && (
        <div className="empty-state">No ERROR or FATAL groups were found in this batch.</div>
      )}
      {groups.kind === 'ready' && groups.value.length > 0 && (
        <form className="form-stack" onSubmit={(event) => void submit(event)}>
          <div className="group-list">
            {groups.value.map((group) => (
              <label className="group-card" key={group.groupId}>
                <input
                  type="checkbox"
                  checked={selected.includes(group.groupId)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked
                    setSelected((current) =>
                      checked ? [...current, group.groupId] : current.filter((id) => id !== group.groupId),
                    )
                  }}
                />
                <span className={`level level-${group.severity.toLowerCase()}`}>{group.severity}</span>
                <span className="group-main">
                  <strong>{group.exceptionType ?? group.messageTemplate}</strong>
                  <small>
                    {group.service} · {group.count} events · fingerprint {group.fingerprint.slice(0, 12)}
                  </small>
                  <code>{group.messageTemplate}</code>
                </span>
                <span className="muted">
                  {group.firstSeen ? new Date(group.firstSeen).toLocaleTimeString() : 'No valid time'} –{' '}
                  {group.lastSeen ? new Date(group.lastSeen).toLocaleTimeString() : 'No valid time'}
                </span>
              </label>
            ))}
          </div>
          <label>
            Incident title
            <input
              value={title}
              onChange={(event) => setTitle(event.currentTarget.value)}
              maxLength={160}
              placeholder="Optional descriptive title"
            />
          </label>
          {error && <ErrorNotice message={error} />}
          <button type="submit" className="button button-primary" disabled={busy || selected.length === 0}>
            {busy ? 'Creating incident…' : `Create incident (${selected.length} selected)`}
          </button>
        </form>
      )}
    </section>
  )
}

function GraphPage() {
  const batch = useOutletContext<BatchSummary>()
  const [state, setState] = useState<LoadState<CorrelationGraph>>({ kind: 'loading' })
  const [selectedEdgeId, setSelectedEdgeId] = useState('')
  useEffect(() => {
    let active = true
    void getCorrelationGraph(batch.batchId).then(
      (graph) => {
        if (active) setState({ kind: 'ready', value: graph })
      },
      (error: unknown) => {
        if (active) setState({ kind: 'error', message: messageOf(error) })
      },
    )
    return () => {
      active = false
    }
  }, [batch.batchId])
  const nodes = useMemo<Node[]>(
    () =>
      state.kind !== 'ready'
        ? []
        : state.value.nodes.map((node, index) => ({
            id: node.id,
            position: { x: (index % 4) * 230, y: Math.floor(index / 4) * 125 },
            data: { label: node.label },
            type: 'default',
          })),
    [state],
  )
  const edges = useMemo<Edge[]>(
    () =>
      state.kind !== 'ready'
        ? []
        : state.value.edges.map((edge) => ({
            id: edge.id,
            source: edge.source,
            target: edge.target,
            label: edge.type.replaceAll('_', ' '),
            data: { reason: edge.reason, supportingEventIds: edge.supportingEventIds },
          })),
    [state],
  )
  const selectedEdge = state.kind === 'ready' ? state.value.edges.find((edge) => edge.id === selectedEdgeId) : undefined
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>Evidence graph</h2>
          <p className="muted">Relationships show observed evidence, not causation.</p>
        </div>
      </div>
      {state.kind === 'loading' && <p role="status">Building graph view…</p>}
      {state.kind === 'error' && <ErrorNotice message={state.message} />}
      {state.kind === 'ready' && (
        <>
          {state.value.truncated && (
            <div className="notice notice-warn">
              Graph is capped at 100 nodes and 250 edges; lower-ranked evidence is omitted.
            </div>
          )}
          <div className="graph-legend">
            {state.value.nodes
              .reduce<string[]>((types, node) => (types.includes(node.type) ? types : [...types, node.type]), [])
              .map((type) => (
                <span key={type}>{type.replaceAll('_', ' ')}</span>
              ))}
          </div>
          <div className="graph-canvas">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              fitView
              nodesDraggable={false}
              nodesConnectable={false}
              onEdgeClick={(_event, edge) => setSelectedEdgeId(edge.id)}
            >
              <Background />
              <Controls />
            </ReactFlow>
          </div>
          <div className="graph-details">
            <h3>{selectedEdge ? 'Selected relationship' : 'Relationship list'}</h3>
            {selectedEdge && (
              <p>
                <strong>{selectedEdge.type.replaceAll('_', ' ')}</strong> · score {selectedEdge.score}/100
                <br />
                {selectedEdge.reason}
              </p>
            )}
            <ul className="relationship-list">
              {state.value.edges.map((edge) => (
                <li key={edge.id}>
                  <button type="button" className="link-button" onClick={() => setSelectedEdgeId(edge.id)}>
                    {edge.type.replaceAll('_', ' ')} · {edge.score}
                  </button>
                  <p>{edge.reason}</p>
                  <small>Evidence: {edge.supportingEventIds.join(', ') || 'none recorded'}</small>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  )
}

function IncidentPage() {
  const { incidentId = '' } = useParams()
  const navigate = useNavigate()
  const [incidentState, setIncidentState] = useState<{ incidentId: string; state: LoadState<Incident> }>({
    incidentId: '',
    state: { kind: 'loading' },
  })
  const incident = incidentState.incidentId === incidentId ? incidentState.state : { kind: 'loading' as const }
  const [runs, setRuns] = useState<InvestigationRun[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const load = () => setRefreshKey((key) => key + 1)
  useEffect(() => {
    let active = true
    void Promise.all([getIncident(incidentId), listInvestigations(incidentId)]).then(
      ([value, history]) => {
        if (active) {
          setIncidentState({ incidentId, state: { kind: 'ready', value } })
          setRuns(history.items)
        }
      },
      (reason: unknown) => {
        if (active) setIncidentState({ incidentId, state: { kind: 'error', message: messageOf(reason) } })
      },
    )
    return () => {
      active = false
    }
  }, [incidentId, refreshKey])
  const start = async () => {
    if (incident.kind !== 'ready') return
    setBusy(true)
    setError('')
    try {
      const run = await createInvestigation(incidentId)
      navigate(`/investigations/${encodeURIComponent(run.investigationId)}`)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }
  const changeStatus = async (status: IncidentStatus) => {
    if (incident.kind !== 'ready') return
    try {
      setIncidentState({ incidentId, state: { kind: 'ready', value: await updateIncidentStatus(incidentId, status) } })
    } catch (reason) {
      setError(messageOf(reason))
    }
  }
  if (incident.kind === 'loading') return <p role="status">Loading incident…</p>
  if (incident.kind === 'error') return <ErrorNotice message={incident.message} retry={load} />
  return (
    <section>
      <Link className="back-link" to={`/batches/${encodeURIComponent(incident.value.batchId)}/groups`}>
        ← Back to error groups
      </Link>
      <div className="page-heading compact-heading">
        <div>
          <p className="eyebrow">Incident · {incident.value.incidentId}</p>
          <h1>{incident.value.title}</h1>
        </div>
        <div className="status-control">
          <label htmlFor="incident-status">Status</label>
          <select
            id="incident-status"
            value={incident.value.status}
            onChange={(event) => void changeStatus(event.currentTarget.value as IncidentStatus)}
          >
            <option value="open">Open</option>
            <option value="triaged">Triaged</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>
      </div>
      <div className="panel">
        <div className="section-heading">
          <div>
            <h2>Investigation history</h2>
            <p className="muted">{incident.value.selectedGroupIds.length} selected error group(s)</p>
          </div>
          <button type="button" className="button button-primary" disabled={busy} onClick={() => void start()}>
            {busy ? 'Queueing…' : 'Start new investigation'}
          </button>
        </div>
        {error && <ErrorNotice message={error} />}
        {runs.length === 0 && (
          <div className="empty-state">
            No investigation runs yet. Start one to create a bounded, immutable evidence snapshot.
          </div>
        )}
        <ul className="history-list">
          {runs.map((run) => (
            <li key={run.investigationId}>
              <Link to={`/investigations/${encodeURIComponent(run.investigationId)}`}>
                <span>
                  <strong>{run.investigationId}</strong>
                  <small>{new Date(run.createdAt).toLocaleString()}</small>
                </span>
                <span className={`status-badge status-${run.status}`}>
                  {run.status} · {run.stage}
                </span>
                <span className="muted">
                  {run.provider ?? 'provider pending'}
                  {run.model ? ` · ${run.model}` : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function InvestigationPage() {
  const { investigationId = '' } = useParams()
  const [state, setState] = useState<LoadState<InvestigationRun>>({ kind: 'loading' })
  const [refreshKey, setRefreshKey] = useState(0)
  useEffect(() => {
    let active = true
    void getInvestigation(investigationId).then(
      (run) => {
        if (active) setState({ kind: 'ready', value: run })
      },
      (error: unknown) => {
        if (active) setState({ kind: 'error', message: messageOf(error) })
      },
    )
    return () => {
      active = false
    }
  }, [investigationId, refreshKey])
  useEffect(() => {
    if (state.kind !== 'ready' || (state.value.status !== 'queued' && state.value.status !== 'running')) return
    const timer = window.setTimeout(() => setRefreshKey((key) => key + 1), 2000)
    return () => window.clearTimeout(timer)
  }, [state])
  if (state.kind === 'loading') return <p role="status">Loading investigation…</p>
  if (state.kind === 'error')
    return <ErrorNotice message={state.message} retry={() => setRefreshKey((key) => key + 1)} />
  const run = state.value
  const evidence = new Map((run.snapshot?.events ?? []).map((event) => [event.eventId, event]))
  return (
    <section>
      <Link className="back-link" to={`/incidents/${encodeURIComponent(run.incidentId)}`}>
        ← Incident history
      </Link>
      <div className="page-heading compact-heading">
        <div>
          <p className="eyebrow">Investigation · {run.investigationId}</p>
          <h1>Evidence review</h1>
        </div>
        <span className={`status-badge status-${run.status}`}>
          {run.status} · {run.stage}
        </span>
      </div>
      {(run.status === 'queued' || run.status === 'running') && (
        <div className="notice notice-neutral" role="status">
          The investigation is running; this page refreshes automatically.
        </div>
      )}
      {run.status === 'failed' && (
        <div className="notice notice-error">
          Investigation could not be completed ({run.errorCode ?? 'INVESTIGATION_FAILED'}). Batch analysis remains
          available.
        </div>
      )}
      <div className="notice notice-neutral">
        <strong>AI-assisted hypotheses — not confirmed root causes.</strong> Evidence strength is a qualitative
        assessment, not a measured probability. Provider: {run.provider ?? 'pending'}
        {run.model ? ` · ${run.model}` : ''}.
      </div>
      {run.snapshot && (
        <section className="panel snapshot-panel">
          <h2>Immutable evidence snapshot</h2>
          <p className="muted">
            {run.snapshot.events.length} event excerpts · {run.snapshot.omittedEvidenceCounts.events} other relevant
            events omitted · graph v{run.snapshot.graphVersion}
          </p>
          <p>
            {run.snapshot.summaryMetrics.targetGroupCount} target-group occurrences ·{' '}
            {run.snapshot.summaryMetrics.baselineCount} counter-evidence excerpts
          </p>
          <ul className="evidence-list">
            {run.snapshot.events.map((event) => (
              <li key={event.eventId}>
                <span className={`level level-${event.level.toLowerCase()}`}>{event.level}</span>
                <span>
                  <strong>{event.service}</strong> ·{' '}
                  {event.timestamp ? new Date(event.timestamp).toLocaleString() : 'timestamp unavailable'}
                </span>
                <code>
                  {event.eventId}
                  {event.sourceLineStart
                    ? ` · lines ${event.sourceLineStart}${event.sourceLineEnd && event.sourceLineEnd !== event.sourceLineStart ? `–${event.sourceLineEnd}` : ''}`
                    : ''}
                </code>
                <p>{event.message}</p>
                <small>Selected for: {event.selectionReasons.join(', ')}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
      {run.hypotheses && (
        <section className="panel">
          <h2>Competing hypotheses</h2>
          <div className="hypothesis-grid">
            {run.hypotheses.map((hypothesis) => (
              <article className="hypothesis-card" key={hypothesis.id}>
                <div className="section-heading">
                  <h3>{hypothesis.id}</h3>
                  <span className={`strength strength-${hypothesis.evidenceStrength}`}>
                    {hypothesis.evidenceStrength} evidence strength
                  </span>
                </div>
                <p>{hypothesis.statement}</p>
                <EvidenceReferences
                  title="Supporting evidence"
                  references={hypothesis.supportingEvidence}
                  evidence={evidence}
                />
                <EvidenceReferences
                  title="Contradicting evidence"
                  references={hypothesis.contradictingEvidence}
                  evidence={evidence}
                />
                <div>
                  <h4>Unknowns</h4>
                  {hypothesis.unknowns.length ? (
                    <ul>
                      {hypothesis.unknowns.map((unknown, index) => (
                        <li key={index}>{unknown}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">None reported.</p>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {run.diagnosticChecks && (
        <section className="panel">
          <h2>Read-only diagnostic checks</h2>
          <ul className="check-list">
            {run.diagnosticChecks.map((check, index) => (
              <li key={`${check.hypothesisId}-${index}`}>
                <strong>
                  {check.hypothesisId} · {check.safety}
                </strong>
                <p>{check.check}</p>
                <p>
                  <b>Would support:</b> {check.supportsIf}
                </p>
                <p>
                  <b>Would weaken:</b> {check.weakensIf}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}

function EvidenceReferences({
  title,
  references,
  evidence,
}: {
  title: string
  references: { eventId: string; reason: string }[]
  evidence: Map<string, { eventId: string; message: string; sourceLineStart?: number; service: string }>
}) {
  return (
    <div className="reference-section">
      <h4>{title}</h4>
      {references.length === 0 ? (
        <p className="muted">No references.</p>
      ) : (
        <ul>
          {references.map((reference) => {
            const event = evidence.get(reference.eventId)
            return (
              <li key={reference.eventId}>
                <code>{reference.eventId}</code> — {reference.reason}
                {event && (
                  <p className="event-quote">
                    {event.service}
                    {event.sourceLineStart ? ` · line ${event.sourceLineStart}` : ''}: {event.message}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

const REPOSITORY_RAW_URL = 'https://raw.githubusercontent.com/Ashwanthbingi/LogLens/main'

function ArchitectureDiagram() {
  return (
    <div
      className="architecture-map"
      role="group"
      aria-label="Architecture diagram: React dashboard through Vite to Express API; MongoDB persists records; Redis and BullMQ dispatch batch and investigation jobs to workers; investigation workers send bounded snapshots to the configured provider."
    >
      <div className="architecture-lane">
        <div className="architecture-node">
          <strong>React dashboard</strong>
          <span>Upload · groups · graph · review</span>
        </div>
        <span className="architecture-arrow" aria-hidden="true">
          →
        </span>
        <div className="architecture-node">
          <strong>Vite proxy</strong>
          <span>Forwards local /api requests</span>
        </div>
        <span className="architecture-arrow" aria-hidden="true">
          →
        </span>
        <div className="architecture-node architecture-node-accent">
          <strong>Express API</strong>
          <span>Validated routes · application services</span>
        </div>
        <span className="architecture-arrow" aria-hidden="true">
          ↔
        </span>
        <div className="architecture-node architecture-node-data">
          <strong>MongoDB</strong>
          <span>Source of truth · indexes · checkpoints</span>
        </div>
      </div>
      <div className="architecture-lane architecture-lane-workers">
        <p className="architecture-api-queue">
          Express API enqueues asynchronous jobs in Redis/BullMQ
          <span aria-hidden="true">↓</span>
        </p>
        <div className="architecture-node architecture-node-queue">
          <strong>Redis + BullMQ</strong>
          <span>Batch and investigation queues</span>
        </div>
        <span className="architecture-arrow" aria-hidden="true">
          →
        </span>
        <div className="architecture-worker-stack">
          <div className="architecture-node">
            <strong>Batch worker</strong>
            <span>Parse · redact · fingerprint · group · graph</span>
          </div>
          <div className="architecture-node">
            <strong>Investigation worker</strong>
            <span>Freeze bounded evidence · validate citations</span>
          </div>
        </div>
        <span className="architecture-arrow" aria-hidden="true">
          →
        </span>
        <div className="architecture-node architecture-node-provider">
          <strong>Provider adapter</strong>
          <span>Mock by default · optional OpenAI-compatible API</span>
        </div>
        <p className="architecture-flow-note">
          Batch workers perform deterministic processing and persist results in MongoDB. Only the investigation worker
          calls the provider, using a bounded snapshot; provider failure does not invalidate batch analysis.
        </p>
      </div>
      <p className="fine-print">
        Shared Zod contracts in <code>packages/contracts</code> define the API and investigation shapes.
      </p>
    </div>
  )
}

function ArchitectureDemoPage() {
  return (
    <section className="architecture-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">LogLens 2.0 · local evaluation</p>
          <h1>Architecture &amp; Demo</h1>
          <p className="lede">
            A deterministic-first log investigation workflow with optional, evidence-bounded AI assistance.
          </p>
        </div>
        <span className="status-badge status-completed">Mock provider by default</span>
      </div>

      <section className="panel" aria-labelledby="overview-title">
        <h2 id="overview-title">Project overview</h2>
        <p>
          LogLens ingests synthetic or scrubbed JSONL and timestamped plaintext logs, then turns them into normalized
          events, repeatable error groups, and explainable evidence relationships. Investigators can open an incident
          and review competing AI-assisted hypotheses against a saved snapshot.
        </p>
        <div className="overview-tags" aria-label="Project characteristics">
          <span>Deterministic analysis</span>
          <span>Idempotent jobs</span>
          <span>Bounded evidence</span>
          <span>Local evaluation</span>
        </div>
      </section>

      <section className="panel" aria-labelledby="architecture-title">
        <div className="section-heading">
          <div>
            <h2 id="architecture-title">System architecture</h2>
            <p className="muted">The API and workers share contracts and durable MongoDB state.</p>
          </div>
          <a className="text-link" href={`${REPOSITORY_RAW_URL}/docs/ARCHITECTURE.md`} target="_blank" rel="noreferrer">
            Architecture notes
          </a>
        </div>
        <ArchitectureDiagram />
      </section>

      <section className="panel" aria-labelledby="workflow-title">
        <h2 id="workflow-title">Investigation workflow</h2>
        <ol className="workflow-steps">
          <li>
            <strong>Ingest</strong>
            <span>Upload a supported file or start with the checked-in synthetic example.</span>
          </li>
          <li>
            <strong>Normalize and protect</strong>
            <span>
              Parse records, normalize timestamps and levels, and redact sensitive-looking values before persistence.
            </span>
          </li>
          <li>
            <strong>Correlate deterministically</strong>
            <span>Fingerprint repeated errors and build a capped graph with explicit relationship reasons.</span>
          </li>
          <li>
            <strong>Open an incident</strong>
            <span>Select relevant groups and review supporting and counter-evidence in context.</span>
          </li>
          <li>
            <strong>Review bounded hypotheses</strong>
            <span>Inspect cited suggestions and Read-only checks; the output is not a confirmed root cause.</span>
          </li>
        </ol>
      </section>

      <section className="responsibility-grid" aria-label="Deterministic and AI responsibilities">
        <article className="panel responsibility-card">
          <p className="eyebrow">Always primary</p>
          <h2>Deterministic pipeline</h2>
          <ul>
            <li>Parsing, normalization, redaction, and stable event identities</li>
            <li>Versioned fingerprints, groups, and explainable graph edges</li>
            <li>MongoDB persistence and retry-safe worker checkpoints</li>
            <li>Snapshot selection, counter-evidence, and event-reference validation</li>
          </ul>
        </article>
        <article className="panel responsibility-card">
          <p className="eyebrow">Optional assistance</p>
          <h2>AI provider</h2>
          <ul>
            <li>Receives a capped, immutable snapshot—not the raw uploaded file</li>
            <li>Returns hypotheses that are parsed and checked against shared schemas</li>
            <li>Every evidence citation must resolve inside that snapshot</li>
            <li>Provider failures are isolated from completed deterministic analysis</li>
          </ul>
          <p className="fine-print">
            The mock provider is the default. No live provider request was performed for this release.
          </p>
        </article>
      </section>

      <section className="panel guided-demo" aria-labelledby="demo-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Guided synthetic demo</p>
            <h2 id="demo-title">Follow one sample incident</h2>
          </div>
          <Link className="button button-primary" to="/">
            Open dashboard
          </Link>
        </div>
        <ol className="demo-steps">
          <li>
            Choose <strong>Load synthetic demo</strong> to upload the checked-in sample and deployment marker.
          </li>
          <li>Wait for the batch to complete, then inspect Events, Error groups, and the Evidence graph.</li>
          <li>Select a group to create an incident and start a mock investigation.</li>
          <li>Review the immutable snapshot, cited excerpts, counter-evidence, and uncertainty labels.</li>
        </ol>
        <div className="demo-gallery">
          <a
            href={`${REPOSITORY_RAW_URL}/docs/screenshots/synthetic-evidence-graph.png`}
            target="_blank"
            rel="noreferrer"
          >
            <img
              src={`${REPOSITORY_RAW_URL}/docs/screenshots/synthetic-evidence-graph.png`}
              alt="Evidence graph from the synthetic payment and checkout sample"
              loading="lazy"
            />
            <span>Evidence graph · synthetic sample</span>
          </a>
          <a
            href={`${REPOSITORY_RAW_URL}/docs/screenshots/synthetic-investigation.png`}
            target="_blank"
            rel="noreferrer"
          >
            <img
              src={`${REPOSITORY_RAW_URL}/docs/screenshots/synthetic-investigation.png`}
              alt="Completed mock investigation with its evidence snapshot and citations"
              loading="lazy"
            />
            <span>Investigation · mock provider</span>
          </a>
        </div>
        <a
          className="button button-secondary"
          href={`${REPOSITORY_RAW_URL}/docs/demo-recordings/loglens-synthetic-walkthrough.webm`}
          target="_blank"
          rel="noreferrer"
        >
          Watch 16-second browser walkthrough
        </a>
      </section>

      <section className="panel" aria-labelledby="limitations-title">
        <h2 id="limitations-title">Limitations and safe use</h2>
        <ul className="limitations-list">
          <li>Local evaluation only: authentication and production deployment hardening are not included.</li>
          <li>Redaction is best-effort; use synthetic or independently scrubbed logs only.</li>
          <li>The default mock provider is deterministic and is not evidence of live-model behavior.</li>
          <li>Live provider behavior was not verified; no credential values were inspected or sent.</li>
          <li>Graph proximity and AI hypotheses describe evidence, not causation or confirmed root cause.</li>
        </ul>
        <div className="button-row">
          <a
            className="text-link"
            href={`${REPOSITORY_RAW_URL}/docs/SECURITY_AND_PRIVACY.md`}
            target="_blank"
            rel="noreferrer"
          >
            Security and privacy
          </a>
          <a
            className="text-link"
            href={`${REPOSITORY_RAW_URL}/docs/KNOWN_LIMITATIONS.md`}
            target="_blank"
            rel="noreferrer"
          >
            Known limitations
          </a>
        </div>
      </section>
    </section>
  )
}

function NotFound() {
  return (
    <div className="panel empty-state">
      <h1>Page not found</h1>
      <Link to="/">Return to dashboard</Link>
    </div>
  )
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="architecture-demo" element={<ArchitectureDemoPage />} />
          <Route path="batches/:batchId" element={<BatchFrame />}>
            <Route index element={<BatchOverview />} />
            <Route path="events" element={<EventsPage />} />
            <Route path="groups" element={<GroupsPage />} />
            <Route path="graph" element={<GraphPage />} />
          </Route>
          <Route path="incidents/:incidentId" element={<IncidentPage />} />
          <Route path="investigations/:investigationId" element={<InvestigationPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

export default App

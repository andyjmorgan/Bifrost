import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Braces, Compass, FileText, MessageSquareText, Play, Radar, Sparkles, Wrench } from 'lucide-react'
import { Button } from '../ui/components/button'
import { Input } from '../ui/components/input'
import { Switch } from '../ui/components/switch'
import { Badge } from '../ui/components/badge'
import { PageHeader } from '../components/PageHeader'
import { ListBar, ListCard, ListEmpty, ListRow, ListRows, Primary } from '../components/ListCard'
import { CapabilityInfo } from '../components/servers/CapabilitySummary'
import { MCPIcon } from '../components/MCPIcon'
import { StatusPill } from '../components/StatusPill'
import { Callout } from '../components/Callout'
import { JsonTree, type Json } from '../components/PayloadViewer'
import { FormField } from '../components/FormField'
import { Tabs, TabPanel, type Tab } from '../components/Tabs'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../ui/components/sheet'
import { SchemaForm, initialDraft, toArguments, type Draft } from '../components/SchemaForm'
import { api, errorMessage, type APIKeyDTO, type CallToolResult, type E2EResult, type ListPromptsResult, type ListResourceTemplatesResult, type ListResourcesResult, type ListSkillsResult, type ListToolsResult, type MCPTool, type PortalServerDTO, type TaskInputRequest, type TaskResult } from '../api'
import { cn } from '../lib'
import { useMe } from '../me'
import { Definition, JsonView, MUX, RequestLink, StreamPanel, TargetFields, TextOrJson, UnavailableCallout, collect, type StreamEvent } from './explorer/shared'
import { PromptsTab } from './explorer/PromptsTab'
import { ResourcesTab } from './explorer/ResourcesTab'
import { SkillsTab } from './explorer/SkillsTab'
import { TaskPanel } from './explorer/TaskPanel'
import { ElicitationDialog, type ElicitResponse } from '../components/elicitation/ElicitationDialog'

const SEARCH_STORAGE = 'mcpgw-explorer-search'
const KEY_STORAGE = 'mcpgw-explorer-key'
const TASK_STORAGE = 'mcpgw-explorer-task'

type TabKey = 'tools' | 'prompts' | 'resources' | 'skills'
const SURFACES: { key: TabKey; label: string; icon: ReactNode }[] = [
  { key: 'tools', label: 'Tools', icon: <Wrench className="size-4" /> },
  { key: 'prompts', label: 'Prompts', icon: <MessageSquareText className="size-4" /> },
  { key: 'resources', label: 'Resources', icon: <FileText className="size-4" /> },
  { key: 'skills', label: 'Skills', icon: <Sparkles className="size-4" /> },
]

/** Props every tab gets: the route and key the page discovered with. */
export interface TabProps {
  route: string
  keyId: string
}

/** What one discovery run found on a route: each list call's result, failures included. */
interface Discovery {
  tools: E2EResult<ListToolsResult>
  prompts: E2EResult<ListPromptsResult>
  resources: E2EResult<ListResourcesResult>
  templates: E2EResult<ListResourceTemplatesResult>
  /** Skills are served on a direct route only, so the mux never asks. */
  skills?: E2EResult<ListSkillsResult>
}

/** A list call that throws still yields a result, so one failing surface never hides the others. */
async function settle<T>(call: () => Promise<E2EResult<T>>): Promise<E2EResult<T>> {
  try {
    return await call()
  } catch (e) {
    return { ok: false, latencyMs: 0, endpoint: '', error: errorMessage(e) }
  }
}

/** A server that does not implement a list method answers "method not found"; that is not a failure worth showing. */
const unsupported = (r?: E2EResult) => !!r && !r.ok && /method not found|-32601|not supported|unsupported/i.test(r.error ?? '')

function countOf(d: Discovery, key: TabKey): number {
  switch (key) {
    case 'tools':
      return d.tools.result?.tools?.length ?? 0
    case 'prompts':
      return d.prompts.result?.prompts?.length ?? 0
    case 'resources':
      return (d.resources.result?.resources?.length ?? 0) + (d.templates.result?.resourceTemplates?.length ?? 0)
    case 'skills':
      return d.skills?.result?.skills?.length ?? 0
  }
}

// The explorer drives the gateway through its own front door, exactly as an agent would: your own
// session (or an API key you pick) authenticates, the route picks the mux or one server's slug, and
// every exchange lands in the audit trail with a request id we can link to. Picking a route discovers
// it: every list call runs at once, and only the surfaces the server actually offers get a tab.
export function ExplorerPage() {
  const [params, setParams] = useSearchParams()
  const route = params.get('route') || MUX
  const tabParam = params.get('tab')
  const [held, setHeld] = useState<PortalServerDTO[]>([])
  const [keys, setKeys] = useState<APIKeyDTO[]>([])
  const [keyId, setKeyId] = useState<string>(() => {
    try {
      return sessionStorage.getItem(KEY_STORAGE) ?? ''
    } catch {
      return ''
    }
  })
  const [keysLoaded, setKeysLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string>()
  const [search, setSearch] = useState(() => {
    try {
      return sessionStorage.getItem(SEARCH_STORAGE) === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(SEARCH_STORAGE, search ? '1' : '0')
    } catch {
      // ignore
    }
  }, [search])

  useEffect(() => {
    Promise.all([api.portal(), api.apiKeys.list()])
      .then(([x, k]) => {
        setHeld(x)
        setKeys(k)
        setLoadError(undefined)
      })
      .catch((e) => setLoadError(errorMessage(e)))
      .finally(() => setKeysLoaded(true))
  }, [])

  const { userId } = useMe()
  // Your own keys first: everyone sees every key, and the Explorer should act as you unless you
  // pick someone else's on purpose.
  const usableKeys = useMemo(
    () =>
      keys
        .filter((k) => !k.revokedAt && k.scopes.includes('mcp:execute'))
        .sort((a, b) => Number(b.createdBy === userId) - Number(a.createdBy === userId)),
    [keys, userId],
  )
  // An empty keyId is "you": the call goes through the front door with your own session. A remembered
  // key that is no longer usable falls back to that.
  useEffect(() => {
    if (keysLoaded && keyId && !usableKeys.some((k) => k.id === keyId)) setKeyId('')
  }, [keysLoaded, usableKeys, keyId])
  useEffect(() => {
    try {
      sessionStorage.setItem(KEY_STORAGE, keyId)
    } catch {
      // ignore
    }
  }, [keyId])

  const setParam = (name: string, value: string | undefined) => {
    const p = new URLSearchParams(params)
    if (value === undefined) p.delete(name)
    else p.set(name, value)
    setParams(p, { replace: true })
  }
  const setRoute = (r: string) => setParam('route', r === MUX ? undefined : r)

  // Discovery: every list call at once. A run number keys the tabs, so a new run starts them fresh,
  // and a late answer from an earlier run is dropped.
  const [discovery, setDiscovery] = useState<Discovery>()
  const [discovering, setDiscovering] = useState(false)
  const [run, setRun] = useState(0)
  const runRef = useRef(0)
  const discover = useCallback(async () => {
    const id = ++runRef.current
    setDiscovering(true)
    setDiscovery(undefined)
    const input = { apiKeyId: keyId || undefined }
    const [tools, prompts, resources, templates, skills] = await Promise.all([
      settle(() => api.e2e.listTools(route, { ...input, search })),
      settle(() => api.e2e.listPrompts(route, input)),
      settle(() => api.e2e.listResources(route, input)),
      settle(() => api.e2e.listResourceTemplates(route, input)),
      route === MUX ? Promise.resolve(undefined) : settle(() => api.e2e.listSkills(route, input)),
    ])
    if (id !== runRef.current) return
    setDiscovery({ tools, prompts, resources, templates, skills })
    setRun(id)
    setDiscovering(false)
  }, [route, keyId, search])
  // Wait for the keys so a remembered key that is no longer usable is dropped before the first run.
  useEffect(() => {
    if (keysLoaded) void discover()
  }, [keysLoaded, discover])

  const supported = discovery ? SURFACES.filter((s) => countOf(discovery, s.key) > 0) : []
  const tabs: Tab<TabKey>[] = supported.map((s) => ({ ...s, count: countOf(discovery!, s.key) }))
  const tab: TabKey | undefined = supported.find((s) => s.key === tabParam)?.key ?? supported[0]?.key
  const setTab = (t: TabKey) => setParam('tab', t)

  // Failures other than "this server does not do that", one line per list call.
  const failures: [string, E2EResult][] = []
  if (discovery) {
    const calls: [string, E2EResult | undefined][] = [
      ['tools/list', discovery.tools],
      ['prompts/list', discovery.prompts],
      ['resources/list', discovery.resources],
      ['resources/templates', discovery.templates],
      ['skills/list', discovery.skills],
    ]
    for (const [method, r] of calls) if (r && !r.ok && !unsupported(r)) failures.push([method, r])
  }

  // Only slugs the caller can actually reach: enabled servers.
  const routes = held.filter((x) => x.enabled)
  const key = `${route}|${keyId}|${run}`

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Gateway" title="Explorer" />

      {loadError && <Callout tone="danger">{loadError}</Callout>}

      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] md:items-end">
          <TargetFields
            route={route}
            onRouteChange={setRoute}
            routeHint={route === MUX ? 'Everything you hold, each item tagged with its server.' : 'One server, directly.'}
            keyId={keyId}
            onKeyChange={setKeyId}
            servers={routes}
            keys={usableKeys}
          />
          <FormField label="Search mode" hint="tools/list with search.">
            <div className="flex h-10 items-center">
              <Switch checked={search} onCheckedChange={setSearch} aria-label="Search mode" />
            </div>
          </FormField>
          <Button variant="primary" onClick={() => void discover()} disabled={discovering || !keysLoaded} className="md:mb-[26px]">
            <Radar /> {discovering ? 'Discovering…' : 'Discover'}
          </Button>
        </div>
        {failures.length > 0 && (
          <Callout tone="danger" className="mt-4 text-xs leading-5">
            <ul className="space-y-0.5">
              {failures.map(([method, r]) => (
                <li key={method} className="break-words">
                  <span className="font-mono">{method}</span> failed: <span className="font-mono">{r.error}</span>
                  {r.requestId && (
                    <>
                      {' '}
                      <RequestLink id={r.requestId} />
                    </>
                  )}
                </li>
              ))}
            </ul>
          </Callout>
        )}
      </div>

      {discovering && !discovery ? (
        <ListCard>
          <ListEmpty icon={Radar} title="Discovering…" hint="Listing tools, prompts, resources and skills." />
        </ListCard>
      ) : discovery && !tab ? (
        <ListCard>
          <ListEmpty icon={Compass} title="Nothing to explore" hint="This route offered no tools, prompts, resources or skills to this caller." />
        </ListCard>
      ) : (
        discovery &&
        tab && (
          <>
            <Tabs tabs={tabs} value={tab} onChange={setTab} label="Explorer surface" />
            {/* Panels stay mounted (inactive ones hidden) so switching tabs keeps each tab's selection. */}
            {supported.some((s) => s.key === 'tools') && (
              <TabPanel tabKey="tools" className={cn(tab !== 'tools' && 'hidden')}>
                <ToolsTab key={key} route={route} keyId={keyId} search={search} initial={discovery.tools} />
              </TabPanel>
            )}
            {supported.some((s) => s.key === 'prompts') && (
              <TabPanel tabKey="prompts" className={cn(tab !== 'prompts' && 'hidden')}>
                <PromptsTab key={key} route={route} keyId={keyId} initial={discovery.prompts} />
              </TabPanel>
            )}
            {supported.some((s) => s.key === 'resources') && (
              <TabPanel tabKey="resources" className={cn(tab !== 'resources' && 'hidden')}>
                <ResourcesTab key={key} route={route} keyId={keyId} initial={{ resources: discovery.resources, templates: discovery.templates }} />
              </TabPanel>
            )}
            {supported.some((s) => s.key === 'skills') && (
              <TabPanel tabKey="skills" className={cn(tab !== 'skills' && 'hidden')}>
                <SkillsTab key={key} route={route} keyId={keyId} initial={discovery.skills} />
              </TabPanel>
            )}
          </>
        )
      )}
    </div>
  )
}

/** One route's tools, as discovery listed them (`initial`), each callable with a form built from its schema. */
function ToolsTab({ route, keyId, search, initial }: TabProps & { search: boolean; initial?: E2EResult<ListToolsResult> }) {
  const listResult = initial
  const [filter, setFilter] = useState('')
  const [selectedName, setSelectedName] = useState<string>()
  const [draft, setDraft] = useState<Draft>({})
  const [calling, setCalling] = useState(false)
  const [callResult, setCallResult] = useState<E2EResult<CallToolResult>>()
  // Run as task: the call declares the tasks extension, so a server that supports it may answer
  // with a task to follow. Only the direct route passes tasks through.
  const [asTask, setAsTask] = useState(() => {
    try {
      return sessionStorage.getItem(TASK_STORAGE) === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(TASK_STORAGE, asTask ? '1' : '0')
    } catch {
      // ignore
    }
  }, [asTask])
  const [taskStart, setTaskStart] = useState<E2EResult<TaskResult>>()
  const taskMode = asTask && route !== MUX
  // A call that comes back input_required asks its questions in a dialog, then is sent again with
  // the answers and the state the gateway handed out, until it finishes.
  const [asking, setAsking] = useState<{ requests: [string, TaskInputRequest][]; state?: string; args: Record<string, unknown> }>()
  const [rounds, setRounds] = useState<Round[]>([])
  const [formError, setFormError] = useState<string>()
  const [raw, setRaw] = useState(false)
  // Notifications streamed from the upstream during the current list/call.
  const [callEvents, setCallEvents] = useState<StreamEvent[]>([])

  const tools = listResult?.result?.tools ?? []
  const visibleTools = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return q ? tools.filter((t) => t.name.toLowerCase().includes(q) || t.description?.toLowerCase().includes(q)) : tools
  }, [tools, filter])
  const selected: MCPTool | undefined = tools.find((t) => t.name === selectedName)

  const pick = (t: MCPTool) => {
    setSelectedName(t.name)
    setDraft(initialDraft(t.inputSchema))
    setCallResult(undefined)
    setTaskStart(undefined)
    setFormError(undefined)
  }

  const callTool = async () => {
    if (!selected) return
    let args: Record<string, unknown>
    try {
      args = toArguments(selected.inputSchema, draft)
    } catch (e) {
      setFormError(errorMessage(e))
      return
    }
    setFormError(undefined)
    setCallResult(undefined)
    setTaskStart(undefined)
    setCallEvents([])
    setRounds([])
    await send(selected.name, args)
  }

  const send = async (name: string, args: Record<string, unknown>, answer?: { inputResponses: Record<string, ElicitResponse>; requestState?: string }) => {
    setCalling(true)
    try {
      const r = await api.e2e.callTool(route, { apiKeyId: keyId || undefined, name, arguments: args, search, task: taskMode, ...answer }, collect(setCallEvents))
      setRounds((x) => [...x, { requestId: r.requestId, outcome: r.result?.resultType ?? (r.ok ? 'complete' : 'error'), answers: answer && summarize(answer.inputResponses) }])
      if (r.ok && r.result?.resultType === 'input_required') {
        setAsking({ requests: Object.entries(r.result.inputRequests ?? {}), state: r.result.requestState, args })
        return
      }
      // A task handle is followed in the task panel; anything else is the call's result.
      if (r.ok && r.result?.resultType === 'task') setTaskStart(r)
      else setCallResult(r)
    } catch (e) {
      setCallResult({ ok: false, latencyMs: 0, endpoint: '', error: errorMessage(e) })
    } finally {
      setCalling(false)
    }
  }

  const answered = (responses: Record<string, ElicitResponse>) => {
    const a = asking
    setAsking(undefined)
    if (a && selected) void send(selected.name, a.args, { inputResponses: responses, requestState: a.state })
  }

  return (
    <div className="space-y-6">
      {listResult?.ok && <UnavailableCallout result={listResult.result} what="tools" />}

      <ListCard>
        <ListBar>
          <span>
            {tools.length.toLocaleString()} {tools.length === 1 ? 'tool' : 'tools'}
          </span>
          {tools.length > 0 && (
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" aria-label="Filter tools" className="h-8 w-48 text-xs" />
          )}
        </ListBar>
        {visibleTools.length === 0 ? (
          <ListEmpty
            icon={Compass}
            title={listResult ? (tools.length ? 'No tools match' : 'No tools returned') : 'No tools listed yet'}
            hint={listResult ? undefined : 'Pick a route, then list tools to see what the gateway exposes.'}
          />
        ) : (
          <ListRows>
            {visibleTools.map((t) => {
              const sep = route === MUX ? t.name.indexOf('__') : -1
              const prefix = sep > 0 ? t.name.slice(0, sep) : undefined
              const name = sep > 0 ? t.name.slice(sep + 2) : t.name
              return (
                <ListRow key={t.name} cols="minmax(0,1fr) auto" className="p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <MCPIcon icons={t.icons} icon={Wrench} tone="muted" />
                    <Primary
                      title={
                        <span className="font-mono text-xs">
                          {prefix && <span className="text-muted-foreground">{prefix}__</span>}
                          {name}
                        </span>
                      }
                      subtitle={t.description}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <CapabilityInfo cap={{ kind: 'tool', name: t.name, definition: t }} />
                    <Button variant="ghost" size="sm" onClick={() => pick(t)} aria-label={`Call ${t.name}`}><Play /> Call</Button>
                  </div>
                </ListRow>
              )
            })}
          </ListRows>
        )}
      </ListCard>

      <Sheet
        open={!!selected}
        onOpenChange={(o) => {
          if (!o) {
            setSelectedName(undefined)
            setCallResult(undefined)
            setTaskStart(undefined)
          }
        }}
      >
        <SheetContent onOpenAutoFocus={(ev) => ev.preventDefault()}>
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle className="break-all font-mono text-base">{selected.name}</SheetTitle>
                <SheetDescription asChild>
                  <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
                    {(selected.title || selected.annotations?.title) && (
                      <span className="w-full text-sm font-medium text-foreground">{selected.title || selected.annotations?.title}</span>
                    )}
                    {selected.description ? (
                      <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{selected.description}</p>
                    ) : (
                      <span />
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setRaw((v) => !v)} aria-pressed={raw}>
                      <Braces /> {raw ? 'Form' : 'Raw JSON'}
                    </Button>
                  </div>
                </SheetDescription>
              </SheetHeader>
              <SheetBody>
                <div className="space-y-5">
                  <Definition value={selected} />
                  {raw ? (
                    <RawArguments schema={selected.inputSchema} draft={draft} onChange={setDraft} />
                  ) : (
                    <SchemaForm schema={selected.inputSchema} draft={draft} onChange={setDraft} disabled={calling} />
                  )}
                  {formError && <Callout tone="danger">{formError}</Callout>}
                  <div className="flex flex-wrap items-center justify-end gap-4">
                    <label className="flex items-center gap-2 text-xs text-muted-foreground" title={route === MUX ? 'Tasks pass through on a direct route only.' : 'Declare the tasks extension; the server may answer with a task to follow.'}>
                      <Switch checked={asTask && route !== MUX} onCheckedChange={setAsTask} disabled={route === MUX || calling} aria-label="Run as task" />
                      Run as task{route === MUX && ' (direct route only)'}
                    </label>
                    <Button variant="primary" onClick={callTool} disabled={calling || !!asking}>
                      <Play /> {calling ? 'Calling…' : asking ? 'Waiting for your answer…' : taskMode ? 'Start task' : 'Call tool'}
                    </Button>
                  </div>
                  {(calling || callEvents.length > 0) && <StreamPanel events={callEvents} busy={calling} />}
                  {rounds.length > 1 && <Rounds rounds={rounds} />}
                  {taskStart && <TaskPanel key={taskStart.result?.taskId} route={route} keyId={keyId} start={taskStart} raw={raw} tool={selected.name} />}
                  {callResult && <ResultPanel result={callResult} raw={raw} />}
                </div>
              </SheetBody>
            </>
          )}
        </SheetContent>
      </Sheet>
      <ElicitationDialog requests={asking?.requests} source={selected ? `${selected.name} · ${route === MUX ? 'mux' : route}` : undefined} onDone={answered} />
    </div>
  )
}

interface Round {
  requestId?: string
  outcome: string
  answers?: string
}

/** One line per answer: decline, cancel or the accepted fields. */
function summarize(responses: Record<string, ElicitResponse>): string {
  return Object.values(responses)
    .map((r) => (r.action === 'accept' ? `accept ${r.content ? Object.keys(r.content).join(', ') : ''}`.trim() : r.action))
    .join('; ')
}

/** The rounds of a call that asked questions: each tools/call, what it came back with, what was answered. */
function Rounds({ rounds }: { rounds: Round[] }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5" data-testid="call-rounds">
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Rounds ({rounds.length})</p>
      <ol className="space-y-1.5 font-mono text-xs">
        {rounds.map((r, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-muted-foreground">{i + 1}</span>
            <span>tools/call</span>
            {r.answers && <span className="text-muted-foreground">with {r.answers}</span>}
            <Badge mono variant={r.outcome === 'input_required' ? 'warning' : r.outcome === 'error' ? 'danger' : 'muted'}>{r.outcome}</Badge>
            {r.requestId && (
              <span className="ml-auto">
                <RequestLink id={r.requestId} />
              </span>
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Raw mode: one JSON object for all arguments, plus the schema for reference. */
function RawArguments({ schema, draft, onChange }: { schema?: unknown; draft: Draft; onChange: (d: Draft) => void }) {
  const [text, setText] = useState(() => JSON.stringify(draftToObject(draft), null, 2))
  const [err, setErr] = useState<string>()
  return (
    <div className="space-y-4">
      <FormField label="Arguments (JSON)" hint={err ?? 'Edits here replace the form values.'}>
        <textarea
          value={text}
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value)
            try {
              const obj = JSON.parse(e.target.value) as Record<string, unknown>
              const next: Draft = {}
              for (const [k, v] of Object.entries(obj)) next[k] = typeof v === 'string' ? v : JSON.stringify(v)
              onChange(next)
              setErr(undefined)
            } catch {
              setErr('Not valid JSON yet.')
            }
          }}
          className={cn(
            'min-h-32 w-full resize-y rounded-lg border border-border bg-code p-3 font-mono text-xs leading-5 text-code-foreground outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/15',
            err && 'border-danger/40',
          )}
        />
      </FormField>
      <div>
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Input schema</p>
        <div className="max-h-72 overflow-auto"><JsonTree value={(schema ?? {}) as Json} /></div>
      </div>
    </div>
  )
}

function draftToObject(d: Draft): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(d)) {
    try {
      out[k] = JSON.parse(v)
    } catch {
      out[k] = v
    }
  }
  return out
}

function ResultPanel({ result, raw }: { result: E2EResult<CallToolResult>; raw: boolean }) {
  const r = result.result
  const failed = !result.ok || r?.isError
  const content = r?.content ?? []
  return (
    <div className="rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-5 text-xs text-muted-foreground">
        <StatusPill tone={failed ? 'danger' : 'success'}>{!result.ok ? 'Transport error' : r?.isError ? 'Tool error' : 'Success'}</StatusPill>
        <span className="font-mono">{result.latencyMs} ms</span>
        {result.endpoint && (
          <span className="truncate font-mono" title={result.endpoint}>
            {result.endpoint}
          </span>
        )}
        {result.requestId && (
          <span className="ml-auto flex items-center gap-1.5">
            request <RequestLink id={result.requestId} />
          </span>
        )}
      </div>
      <div className="space-y-4 p-5">
        {!result.ok && result.error && (
          <Callout tone="danger">
            <span className="break-words font-mono text-xs">{result.error}</span>
          </Callout>
        )}
        {r?.isError && (
          <Callout tone="danger">The tool reported an error. Its content is shown below.</Callout>
        )}
        {raw ? (
          <JsonView value={result} />
        ) : (
          <>
            {content.map((c, i) => (
              <div key={i} className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Badge mono>{c.type}</Badge>
                  {c.mimeType && <span className="font-mono text-[11px] text-muted-foreground">{c.mimeType}</span>}
                </div>
                {c.type === 'text' ? <TextOrJson text={c.text ?? ''} /> : <JsonView value={c} />}
              </div>
            ))}
            {r?.structuredContent !== undefined && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Structured content</p>
                <JsonView value={r.structuredContent} />
              </div>
            )}
            {result.ok && !content.length && r?.structuredContent === undefined && <p className="text-xs text-muted-foreground">The tool returned no content.</p>}
          </>
        )}
      </div>
    </div>
  )
}


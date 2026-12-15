import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Activity, Pencil, Search, Server, Telescope, Trash2 } from 'lucide-react'
import { Button } from '../ui/components/button'
import { Badge } from '../ui/components/badge'
import { Switch } from '../ui/components/switch'
import { PageHeader } from '../components/PageHeader'
import { Cell, ListBar, ListCard, ListEmpty, ListHead, ListRow, ListRows, Primary, RowActions } from '../components/ListCard'
import { MCPIcon } from '../components/MCPIcon'
import { StatusPill } from '../components/StatusPill'
import { Callout } from '../components/Callout'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { CopyButton } from '../components/CopyButton'
import { SearchBox } from '../components/SearchBox'
import { ServerDialog } from '../components/servers/ServerDialog'
import { authKindBadge, authKindLabel, authKindTag, credentialStatus } from '../components/servers/credential'
import { api, errorMessage, type CreateServerResult, type ServerDTO } from '../api'
import { cn } from '../lib'
import { useMe } from '../me'

import { ServerProbeSheet, type ServerProbe } from '../components/servers/ServerProbeSheet'
import { AddButton } from '../components/AddButton'

const COLS = 'minmax(0,1.5fr) minmax(0,1.5fr) 96px 150px 80px 144px'

export function ServersPage() {
  const navigate = useNavigate()
  const { userId } = useMe()
  const [params, setParams] = useSearchParams()
  const [servers, setServers] = useState<ServerDTO[]>([])
  const [search, setSearch] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string>()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<ServerDTO>()
  const [deleting, setDeleting] = useState<ServerDTO>()
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteErr, setDeleteErr] = useState<string>()
  const [probe, setProbe] = useState<ServerProbe>()

  const load = useCallback(
    () =>
      api.servers
        .list()
        .then((items) => {
          setServers(items)
          setError(undefined)
        })
        .catch((e) => setError(errorMessage(e)))
        .finally(() => setLoaded(true)),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  // The OAuth callback lands on /servers?oauth=… only when the state was unknown or expired.
  useEffect(() => {
    const status = params.get('oauth')
    if (!status) return
    const reason = params.get('reason')
    if (status === 'ok') toast.success('Authorization complete')
    else toast.error('Authorization failed', { description: reason ?? undefined })
    const next = new URLSearchParams(params)
    next.delete('oauth')
    next.delete('reason')
    setParams(next, { replace: true })
  }, [params, setParams])

  const toggleEnabled = async (s: ServerDTO) => {
    try {
      const updated = await api.servers.update(s.id, { enabled: !s.enabled })
      setServers((list) => list.map((x) => (x.id === s.id ? updated : x)))
      toast.success(`${updated.enabled ? 'Enabled' : 'Disabled'} ${s.name}`)
    } catch (e) {
      toast.error('Could not update server', { description: errorMessage(e) })
    }
  }

  const onCreated = (result: CreateServerResult) => {
    setCreating(false)
    if (result.authorizeUrl) {
      toast('Continuing to the provider for consent…')
      window.location.assign(result.authorizeUrl)
      return
    }
    toast.success(`Added ${result.server.name}`)
    navigate(`/servers/${result.server.id}`)
  }

  const remove = async () => {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteErr(undefined)
    try {
      await api.servers.remove(deleting.id)
      toast.success(`Deleted ${deleting.name}`)
      setDeleting(undefined)
      void load()
    } catch (e) {
      setDeleteErr(errorMessage(e))
    } finally {
      setDeleteBusy(false)
    }
  }

  const enabledCount = servers.filter((s) => s.enabled).length
  // Name, slug or upstream URL; every word must match somewhere.
  const query = search.trim().toLowerCase()
  const matches = useMemo(() => {
    const terms = query.split(/\s+/).filter(Boolean)
    if (!terms.length) return servers
    return servers.filter((s) => {
      const hay = [s.name, s.slug, s.url].join(' ').toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  }, [servers, query])

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Gateway"
        title="Servers"
        actions={
          <AddButton what="server" onClick={() => setCreating(true)} />
        }
      />

      {error && <Callout tone="danger">{error}</Callout>}

      <ListCard>
        <ListBar>
          <span role="status">
            {query ? `${matches.length.toLocaleString()} of ` : ''}
            {servers.length.toLocaleString()} {servers.length === 1 ? 'server' : 'servers'}
            {servers.length > 0 && enabledCount !== servers.length ? ` · ${servers.length - enabledCount} disabled` : ''}
          </span>
          {servers.length > 0 && <SearchBox value={search} onChange={setSearch} placeholder="Search servers" />}
        </ListBar>
        {matches.length > 0 && (
          <ListHead cols={COLS} at="lg">
            <span>Server</span>
            <span>MCP URL</span>
            <span>Auth</span>
            <span>Credential</span>
            <span>Enabled</span>
            <span className="text-right">Actions</span>
          </ListHead>
        )}
        {servers.length === 0 ? (
          <ListEmpty
            icon={Server}
            title={loaded ? 'No servers yet' : 'Loading…'}
            hint={loaded ? 'Register an upstream MCP server and the gateway will expose it to your agents.' : undefined}
            action={
              loaded ? (
                <AddButton what="server" variant="secondary" onClick={() => setCreating(true)} />
              ) : undefined
            }
          />
        ) : matches.length === 0 ? (
          <ListEmpty icon={Search} title="No matching servers" hint="Try another name, slug or upstream URL." />
        ) : (
          <ListRows>
            {matches.map((s) => {
              const status = credentialStatus(s)
              // Servers lists every server; only the ones granted to you answer your keys.
              const held = !userId || (s.grants ?? []).some((g) => g.userId === userId)
              return (
                <ListRow key={s.id} cols={COLS} at="lg" onClick={() => navigate(`/servers/${s.id}`)} className={cn(!s.enabled && 'opacity-70')}>
                  <div className="flex min-w-0 items-center gap-3">
                    <MCPIcon icons={s.icons} icon={Server} tone={s.enabled ? 'accent' : 'muted'} />
                    <Primary
                      title={
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate">{s.name}</span>
                          {s.seen > 0 && (
                            <span className="shrink-0 font-mono text-[11px] font-normal text-faint-foreground" title={`${s.seen} capabilities seen on this server`}>
                              {s.seen} seen
                            </span>
                          )}
                        </span>
                      }
                      subtitle={<span title={s.url}>{s.url}</span>}
                      mono
                    />
                  </div>
                  <Cell at="lg" label="MCP URL">
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-xs">{s.slug}</span>
                        {held ? (
                          <span className="block truncate font-mono text-[11px] text-muted-foreground" title={s.mcpUrl}>
                            {s.mcpUrl}
                          </span>
                        ) : (
                          <span
                            className="block truncate text-[11px] text-warning"
                            title="You do not hold this server, so its URL will not answer your keys or sign-in. Grant yourself on its Access tab."
                          >
                            Not granted to you
                          </span>
                        )}
                      </span>
                      <CopyButton value={s.mcpUrl} label="Copy MCP URL" />
                    </span>
                  </Cell>
                  <Cell at="lg" label="Auth">
                    <Badge mono variant={authKindBadge[s.authKind]} title={authKindLabel(s.authKind)}>
                      {authKindTag(s.authKind)}
                    </Badge>
                  </Cell>
                  <Cell at="lg" label="Credential">
                    <StatusPill tone={status.tone}>
                      <span title={status.title}>{status.label}</span>
                    </StatusPill>
                  </Cell>
                  <Cell at="lg" label="Enabled">
                    <span className="inline-flex" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      <Switch checked={s.enabled} onCheckedChange={() => toggleEnabled(s)} aria-label={`${s.name} enabled`} />
                    </span>
                  </Cell>
                  <RowActions at="lg">
                    <Button variant="ghost" size="iconSm" aria-label="Ping" title="Ping" onClick={() => setProbe({ server: s, kind: 'ping' })}>
                      <Activity />
                    </Button>
                    <Button variant="ghost" size="iconSm" aria-label="Discover" title="Discover" onClick={() => setProbe({ server: s, kind: 'discover' })}>
                      <Telescope />
                    </Button>
                    <Button variant="ghost" size="iconSm" aria-label="Edit" title="Edit" onClick={() => setEditing(s)}>
                      <Pencil />
                    </Button>
                    <Button variant="ghost" size="iconSm" className="hover:text-danger" aria-label="Delete" title="Delete" onClick={() => setDeleting(s)}>
                      <Trash2 />
                    </Button>
                  </RowActions>
                </ListRow>
              )
            })}
          </ListRows>
        )}
      </ListCard>

      <ServerProbeSheet probe={probe} onClose={() => setProbe(undefined)} onComplete={() => void load()} />
      <ServerDialog open={creating} onClose={() => setCreating(false)} onCreated={onCreated} />
      <ServerDialog
        open={!!editing}
        server={editing}
        onClose={() => setEditing(undefined)}
        onUpdated={(updated) => {
          setEditing(undefined)
          setServers((list) => list.map((x) => (x.id === updated.id ? updated : x)))
          toast.success(`Saved ${updated.name}`)
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        title={`Delete ${deleting?.name ?? 'server'}?`}
        description="The server, its credential, rules and grants are removed. Agents using its slug or MCP URL will start failing."
        busy={deleteBusy}
        error={deleteErr}
        onCancel={() => {
          setDeleting(undefined)
          setDeleteErr(undefined)
        }}
        onConfirm={remove}
      />
    </div>
  )
}

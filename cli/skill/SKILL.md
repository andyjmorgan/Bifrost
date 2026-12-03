---
name: credential-manager
description: >-
  Retrieve and manage credentials from Bifrost (formerly the DonkeyWork Vault) via the
  `bifrost` CLI — API-key secrets, OAuth access tokens, and "what credentials exist + how
  to use them". Use whenever a task needs a stored secret/token (e.g. call an API, get a
  Microsoft/Google/GitHub OAuth token, fetch an API key) instead of hardcoding it.
allowed-tools: Bash(bifrost:*) Bash(~/.local/bin/bifrost:*) Bash(curl:*)
---

# credential-manager — Bifrost credentials (via the `bifrost` CLI)

`bifrost` is a small Go client for the **Bifrost keyring** HTTP API, the credential store
that was the DonkeyWork Vault. It stores self-describing credentials (API keys + OAuth
apps/tokens) encrypted at rest and returns them on demand. `bifrost` replaces the `dwvault`
CLI: same commands, same output, new name.

**Output discipline (important):** the requested secret/token is printed to **stdout
only**, with no decoration, so it is safe for shell substitution and never needs to be
echoed. All logs/errors go to stderr. **Never print a secret into the transcript** —
always consume it via `$(bifrost ...)` substitution.

## Installing the CLI

Check for it first: `bifrost version`. If it is missing, use the one-line installer — it
downloads the right prebuilt binary for your OS/arch from the newest CLI release (tagged
`cli-vX.Y.Z`), verifies it against the published checksums, and installs it (default
`~/.local/bin`):

```bash
curl -fsSL https://raw.githubusercontent.com/andyjmorgan/Bifrost/main/cli/install.sh | sh
```

If it reports that no release has been published yet, build from source instead:
`cd Bifrost/cli && ./build.sh`, then copy the binary for your platform out of `dist/`.

Keep it current with `bifrost update` (`bifrost update --check` just reports). With no
release published it says so and changes nothing.

**Coming from `dwvault`:** nothing to redo. `bifrost` finds the login `dwvault` stored and
copies it into its own store on first use, so do not ask the user to log in again unless
`bifrost auth status` fails. A symlink named `dwvault` pointing at the `bifrost` binary
keeps old scripts working under the old name.

## Connecting to Bifrost

The keyring is a plain **HTTPS** service. The CLI's default address is the keyring on the
Bifrost host; set `BIFROST_ADDR` to point it elsewhere:

```bash
export BIFROST_ADDR=https://bifrost.donkeywork.dev/keyring   # the CLI's default; self-hosters set their own
```

The address is a base URL and may carry a path prefix, as the default does: requests go to
`<base>/api/v1/...`. Precedence: `--addr`, then `BIFROST_ADDR`, then `VAULT_ADDR` (still
honoured, so an existing `VAULT_ADDR=https://vault.donkeywork.dev` keeps working), then
the default.

Default identity is **OAuth device login**. `bifrost auth login` prints a browser activation URL,
stores the IdP access/refresh token in the OS keyring (or a 0600 file fallback), and sends
`Authorization: Bearer <access-token>` to the server. Access keys (`dwv_...`) are for autonomous jobs
or environments where OAuth is not practical.

- **OAuth login (recommended for user machines):**
  ```bash
  bifrost auth login            # interactive selector; OAuth is the default
  bifrost auth login --oauth    # skip selector in scripts
  bifrost auth status
  bifrost auth logout
  ```
- **Access-key env override (wins over everything, never persisted):**
  ```bash
  export VAULT_API_KEY=dwv_...
  ```
- **Stored access key (automation/fallback):**
  ```bash
  bifrost auth login --api-key  # prompts for the key (no echo), validates it against /api/v1/me
  ```

Resolution order when no `--api-key` flag is given: `VAULT_API_KEY` → OS keyring → 0600 file.

**Getting an access key:** mint one in the web UI (Access keys → create, scope `vault:readwrite`),
or with an existing key: `bifrost keys create <name> --scope vault:readwrite`. The secret
is shown **once** on creation. Scopes: `vault:read`, `vault:readwrite`, `vault:audit`.

## Commands

```bash
bifrost credentials list                 # discovery: name + truncated description + base-url + KIND
bifrost credentials get    <name>        # the secret to stdout (for $(...) substitution)
bifrost credentials shape  <name>        # JSON: kind/description/base_url/header/prefix/scheme/username/docs_url
bifrost credentials header <name>        # the ready Authorization header line (for curl -H; HTTP kinds)
bifrost credentials create <name> --kind <kind> (--secret-stdin | --secret-env VAR | --secret <v>) \
                                       [--description ..] [--base-url ..] [--docs ..] [--header ..] [--prefix ..] [--username ..]
bifrost credentials delete <name>        # remove a stored credential

bifrost oauth list                       # connected OAuth providers (provider/account/status/scopes)
bifrost oauth get <provider> [--account <a>]   # a valid access token to stdout (auto-refreshed)

bifrost keys list                        # access keys (scoped auth credentials)
bifrost keys create <name> --scope vault:readwrite
bifrost keys enable|disable <id>
bifrost keys delete <id>
```

> `credentials` is the canonical group; the old `creds` shorthand still works as an alias.
> `create` is an **upsert** — re-running it for an existing name updates that credential's
> fields in place. A secret source is always required (one of `--secret-stdin`/`--secret-env`/`--secret`).

### Credential kinds (`--kind`)

Every credential has an explicit **kind** — the discriminator an agent reads (in `list`/`shape`)
to know how to use the secret. Set it on `create`; it defaults to `opaque`.

| kind | meaning / how to use | key fields |
|---|---|---|
| `opaque` (default) | secret returned verbatim — HMAC secrets, tokens with no header, anything bespoke | `--secret` |
| `header_api_key` | sent as `"<header>: <prefix><secret>"` | `--header` (default Authorization), `--prefix` |
| `http_basic` | `Authorization: Basic base64(username:secret)` | `--username` (secret is the password) |
| `username_password` | a username+password login **not** sent as HTTP Basic (OAuth ROPC, DSM/query-param, DB user) | `--username` (secret is the password) |
| `ssh` | SSH login | `--username`, `--base-url ssh://host:port` (secret = password or key) |
| `connection_string` | the whole DSN is the secret; returned verbatim | `--base-url` optional |
| `certificate` | a PEM certificate or key file (`.pem`, `.p8`, `.crt`, `.key`); multiline, stored and returned byte-for-byte | `--secret-file <path>` (or `--secret-stdin`, kept verbatim) |

For `header_api_key`/`http_basic`, `bifrost credentials header <name>` assembles the ready
header line. For `ssh`/`connection_string`/`opaque`/`certificate`, just `get` the secret (it *is* the usable
value). A `certificate` is printed with nothing added, so `bifrost credentials get <name> > key.p8`
writes the original file; other kinds get a trailing newline. A bare `--username` with no explicit `--kind` defaults to `http_basic`; the `kind` (not
the presence of a username) is what decides whether a Basic header is assembled, so `ssh` and
`username_password` carry a username without becoming Basic.

## Workflow: discover → select → interpret → use

Always do this in order. Never guess a credential name or how to send it — read the
catalog first.

### 1. List what's available

```bash
bifrost credentials list      # stored credentials
bifrost oauth list            # connected OAuth providers
```

`credentials list` is a light discovery table — name, a truncated description, base URL,
and kind. It carries enough to *route* (not the full usage detail):

```
NAME          DESCRIPTION                              BASE URL                  KIND
acme-api      Acme prod REST API                       https://api.acme.com      header_api_key
backups-db    Postgres backup user                     ssh://db.acme.example     ssh
warehouse-dsn Analytics warehouse connection string    postgresql://wh.acme:5432 connection_string
```

### 2. Select the right one, then shape it

Match the **DESCRIPTION** / **BASE URL** / **KIND** to the task (e.g. "I need to call
the Acme API" → `acme-api`). The **NAME** is the identifier you pass to `shape` / `get` /
`header`. `list` is intentionally light — once you've picked one, run
`bifrost credentials shape <name>` for the full record (kind, header, prefix, username, docs_url).

### 3. Interpret the shape — header, prefix, base URL

`bifrost credentials shape <name>` returns:

| Field | Meaning / how to apply |
|---|---|
| `kind`       | How to use the secret: `opaque` / `header_api_key` / `http_basic` / `username_password` / `ssh` / `connection_string` / `certificate` (see the kinds table above). |
| `base_url`   | The host the secret is for — build your request URL from this. |
| `header`     | The HTTP header to put the secret in (e.g. `Authorization`, `x-api-key`). |
| `prefix`     | Goes **immediately before** the secret in that header (e.g. `Bearer ` → `Authorization: Bearer <secret>`). Often empty. |
| `scheme`     | `header` or `basic` — `basic` means it's an HTTP Basic credential (username + password). |
| `username`   | Set for login kinds (`http_basic`, `username_password`, `ssh`); the secret is the password/key. |
| `docs_url`   | Where to read the API's auth docs if you need more. |
| `description`| Free-text — **read it**, especially when `header` is empty. |

So the rule for a normal key: send the header **`<header>: <prefix><secret>`** to a URL
under **`base_url`**.

**When `header` is empty** the secret is *not* a simple header credential — the
`description` tells you how it's used. Common cases:
- **An HMAC signing secret:** you compute an HMAC (e.g. HMAC-SHA256) of the request over
  the secret and send *that* as the API expects (e.g. an `X-Signature` header) — the
  secret itself is never sent.
- A value used as a **query param**, basic-auth pair, or by some SDK — per the description.

### 4. Use it — secret only via substitution (never printed)

```bash
# Normal header key (header + prefix + secret), built from the shape:
NAME=acme-api
read H P B < <(bifrost credentials shape "$NAME" | jq -r '"\(.header) \(.prefix) \(.base_url)"')
curl -H "$H: ${P}$(bifrost credentials get "$NAME")" "$B/health"

# Or let the CLI assemble the whole header line for you:
curl -H "$(bifrost credentials header acme-api)" https://api.acme.com/health

# OAuth: the token IS the credential; always Authorization: Bearer <token> (auto-refreshed):
TOKEN=$(bifrost oauth get microsoft) && \
  curl -H "Authorization: Bearer $TOKEN" https://graph.microsoft.com/v1.0/me
```

**`http_basic` web consoles:** request the credential's canonical URL directly — usually a
trailing-slash path like `…/admin/`. A bare `…/admin` typically 301-redirects to `…/admin/`,
and curl drops the `Authorization` header across redirects unless you pass `--location-trusted`,
so a naive `curl -H "$(bifrost credentials header sluice-admin)" https://host/admin` returns the
301 and looks like an auth failure. Hit the trailing-slash URL (or pass `--location-trusted`).

**Into an environment variable** (when several commands need it) — assign with `$(...)`,
then reference `"$VAR"`. Assigning does not print it; just never echo it afterwards:

```bash
export API_TOKEN="$(bifrost credentials get acme-api)"        # not printed
curl -H "Authorization: Bearer $API_TOKEN" https://api.acme.com/health
# ... more calls using "$API_TOKEN" ...
unset API_TOKEN                                               # optional: drop it when done
```

### ⚠️ Never echo the value

The secret/token must reach the process **only** via `$(...)` substitution or an env var
and **never appear in output**. This is imperative:

- ❌ `echo "$API_TOKEN"` / `echo "$(bifrost credentials get acme-api)"` / `printf %s "$SECRET"`
- ❌ putting it in a logged/visible command argument, a `--secret <value>` literal, a URL query string, a commit, a PR, or any transcript text
- ❌ `env`, `set`, `cat`-ing a file you wrote it to, or `curl -v` (headers print)
- ✅ `curl -H "Authorization: Bearer $(bifrost credentials get acme-api)" …` — used, never shown
- ✅ `export VAR="$(bifrost credentials get …)"` then reference `"$VAR"`
- ✅ pass secrets to `credentials create` via `--secret-stdin` (`… | bifrost credentials create … --secret-stdin`) or `--secret-env VAR`, never a `--secret <literal>`

If you need to confirm a secret was retrieved, check a **side effect** (e.g. the API
call returned 200), not the value itself.

### Storing a new credential

Pass the secret via **`--secret-stdin`** (read from stdin), **`--secret-env VAR`** (read from
an env var) or **`--secret-file PATH`** (read from a file, byte-for-byte) so it never lands in
argv — shell history, `ps`, or a transcript. `--secret <value>` still works but puts the literal
on the command line; avoid it. The four are mutually exclusive.

```bash
# Preferred: pipe the secret in on stdin; set --kind so discovery is meaningful:
some-source | bifrost credentials create acme-api --secret-stdin --kind header_api_key \
  --description "Acme prod API" --base-url https://api.acme.com --docs https://docs.acme.com \
  --header Authorization --prefix "Bearer "

# Or from an env var (the CLI reads it; the value is not on the command line):
PW=$(some-source) bifrost credentials create db-box --secret-env PW --kind ssh \
  --username ops --base-url ssh://db.acme.example:22 --description "DB box SSH"
DSN=$(some-source) bifrost credentials create warehouse-dsn --secret-env DSN --kind connection_string \
  --base-url postgresql://wh.acme:5432 --description "Analytics warehouse"

# A certificate or key file, read byte-for-byte (newlines kept), then written back out:
bifrost credentials create appstore-connect-key --kind certificate --secret-file AuthKey_ABC123.p8 \
  --description "App Store Connect API key (.p8)"
bifrost credentials get appstore-connect-key > AuthKey.p8   # openssl pkey -in AuthKey.p8 accepts it
```

For `--kind certificate` the keyring normalises a PEM's CRLF line endings to LF, adds a final
newline if missing, and rebuilds a PEM whose line breaks were flattened to spaces. It never refuses
the value: missing or mismatched BEGIN/END markers come back as `warning:` lines on stderr.

Before creating, `bifrost credentials list` to avoid a duplicate — `create` is an upsert, so
re-running it with the same name edits that credential. Pick the right `--kind` and fill
`description` / `base-url` / `docs` (and `header`/`prefix` or `username`) — that metadata is
exactly what the next agent reads in step 3 to know how to use it.

package httpapi

import (
	"github.com/andyjmorgan/Bifrost/internal/keyringref"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/andyjmorgan/Bifrost/internal/auth"
	"github.com/andyjmorgan/Bifrost/internal/store"
)

func (a *API) me(w http.ResponseWriter, r *http.Request) {
	c := auth.CallerFrom(r.Context())
	scopes := c.Scopes
	if c.Type != auth.ActorAPIKey {
		scopes = auth.AllScopes
	}
	writeJSON(w, http.StatusOK, MeDTO{MFAVerified: c.MFAVerified, UserID: c.UserID, Subject: c.Subject, Type: string(c.Type), Email: c.Email, Name: c.Name, Scopes: scopes})
}

func (a *API) config(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, a.cfgDTO)
}

func (a *API) listKeys(w http.ResponseWriter, r *http.Request) {
	keys, err := a.store.ListAPIKeys(r.Context())
	if err != nil {
		writeStoreErr(w, err)
		return
	}
	out := make([]APIKeyDTO, 0, len(keys))
	for _, k := range keys {
		out = append(out, keyDTO(k))
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *API) createKey(w http.ResponseWriter, r *http.Request) {
	c := auth.CallerFrom(r.Context())
	var in CreateAPIKeyInput
	if err := decode(r, &in); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if in.Name == "" {
		writeErr(w, http.StatusBadRequest, "name is required")
		return
	}
	rec, secret, err := a.keys.Create(r.Context(), c.UserID, in.Name, in.Scopes)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, CreateAPIKeyResult{Key: keyDTO(rec), Secret: secret})
}

func (a *API) revokeKey(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad id")
		return
	}
	if err := a.store.RevokeAPIKey(r.Context(), id); err != nil {
		writeStoreErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) listAudit(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	query := store.AuditQuery{Slug: q.Get("slug"), Hop: store.Hop(q.Get("hop")), McpMethod: q.Get("method"),
		ToolName: q.Get("tool"), Outcome: store.Outcome(q.Get("outcome")), RequestID: q.Get("requestId")}
	query.Offset, _ = strconv.Atoi(q.Get("offset"))
	query.Limit, _ = strconv.Atoi(q.Get("limit"))
	if sid := q.Get("serverId"); sid != "" {
		if id, err := uuid.Parse(sid); err == nil {
			query.ServerID = &id
		}
	}
	page, err := a.store.ListAuditEvents(r.Context(), query)
	if err != nil {
		writeStoreErr(w, err)
		return
	}
	out := PageDTO[AuditEventDTO]{Items: make([]AuditEventDTO, 0, len(page.Items)), Total: page.Total, Offset: page.Offset, Limit: page.Limit}
	for _, e := range page.Items {
		out.Items = append(out.Items, auditRow(e))
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *API) getAuditTrace(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad id")
		return
	}
	root, spans, err := a.store.GetAuditTrace(r.Context(), id)
	if err != nil {
		writeStoreErr(w, err)
		return
	}
	out := AuditTraceDTO{Spans: make([]AuditEventDTO, 0, len(spans))}
	if root != nil {
		d := auditRow(root)
		out.Root = &d
	}
	for _, s := range spans {
		out.Spans = append(out.Spans, auditRow(s))
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *API) getAudit(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad id")
		return
	}
	e, p, err := a.store.GetAuditEvent(r.Context(), id)
	if err != nil {
		writeStoreErr(w, err)
		return
	}
	out := AuditDetailDTO{Event: auditDTO(e)}
	if p != nil {
		out.Payload = &AuditPayloadDTO{RequestHeaders: p.RequestHeaders, RequestBody: p.RequestBody, ResponseHeaders: p.ResponseHeaders, ResponseBody: p.ResponseBody}
	}
	writeJSON(w, http.StatusOK, out)
}

// getAuditKeyring returns the keyring's audit rows written for the request
// an audit event belongs to: the credentials the gateway fetched to forward
// it. The two trails stay two tables; the request id is on both. With the
// keyring off, or for a request that used no keyring credential, the list
// is empty.
func (a *API) getAuditKeyring(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad id")
		return
	}
	e, _, err := a.store.GetAuditEvent(r.Context(), id)
	if err != nil {
		writeStoreErr(w, err)
		return
	}
	out := KeyringAuditDTO{RequestID: e.RequestID, Items: []KeyringAuditRowDTO{}}
	if a.keyring != nil && e.RequestID != "" {
		rows, err := a.keyring.AuditForRequest(r.Context(), e.RequestID)
		if err != nil {
			a.log.Error("keyring audit lookup failed", "requestId", e.RequestID, "err", err)
			writeErr(w, http.StatusBadGateway, "the keyring's audit trail could not be read")
			return
		}
		for _, row := range rows {
			out.Items = append(out.Items, KeyringAuditRowDTO{
				ID: row.ID, Type: row.Type, Outcome: row.Outcome, Owner: row.Owner, HeldByGateway: row.Owner == keyringref.GatewayOwner,
				TargetKind: row.TargetKind, TargetProvider: row.TargetProvider, TargetAccount: row.TargetAccount, TargetName: row.TargetName,
				Method: row.Method, Detail: row.Detail, CreatedAt: row.CreatedAt,
			})
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// listUsers returns everyone who has signed in, for naming and granting.
func (a *API) listUsers(w http.ResponseWriter, r *http.Request) {
	users, err := a.store.ListUsers(r.Context())
	if err != nil {
		writeStoreErr(w, err)
		return
	}
	out := make([]UserDTO, 0, len(users))
	for _, u := range users {
		out = append(out, UserDTO{ID: u.ID, Email: u.Email, Name: u.Name, LastSeenAt: u.LastSeenAt})
	}
	writeJSON(w, http.StatusOK, out)
}

package service

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel/attribute"

	"github.com/andyjmorgan/Bifrost/internal/keyring/audit"
	"github.com/andyjmorgan/Bifrost/internal/keyring/contracts"
	"github.com/andyjmorgan/Bifrost/internal/keyring/crypto"
	"github.com/andyjmorgan/Bifrost/internal/keyring/store"
)

// StoredAPIKey is the non-secret, self-describing view of a stored API key.
type StoredAPIKey struct {
	ID          uuid.UUID
	Name        string
	Description *string
	BaseURL     *string
	DocsURL     *string
	Header      *string
	Prefix      *string
	Username    *string
	Kind        contracts.CredentialKind
	CreatedAt   time.Time
	LastUsedAt  *time.Time
	// Warnings are notes about the value just stored (set by Create only), e.g. a certificate whose
	// PEM markers do not pair up. They never carry the secret.
	Warnings []string
}

// APIKeySecret is the revealed secret plus the metadata needed to use it.
type APIKeySecret struct {
	Secret      string
	Header      *string
	Prefix      *string
	Username    *string
	Kind        contracts.CredentialKind
	BaseURL     *string
	DocsURL     *string
	Description *string
}

// CreateAPIKeyParams mirrors the create/edit request; optional fields are nil when omitted.
type CreateAPIKeyParams struct {
	Name        string
	Secret      *string
	Description *string
	BaseURL     *string
	DocsURL     *string
	Header      *string
	Prefix      *string
	Username    *string
	Kind        contracts.CredentialKind
}

// APIKeyService manages self-describing API-key credentials.
type APIKeyService struct {
	store  store.Store
	cipher crypto.Cipher
	audit  *audit.Log
}

// NewAPIKeyService builds the service.
func NewAPIKeyService(s store.Store, c crypto.Cipher, a *audit.Log) *APIKeyService {
	return &APIKeyService{store: s, cipher: c, audit: a}
}

// Create inserts a new credential or edits an existing one of the same name. A blank secret on edit
// keeps the stored secret. A create is audited as CredentialCreated and an edit as CredentialChanged,
// whose detail says whether the secret itself was replaced. Neither carries the value.
func (s *APIKeyService) Create(ctx context.Context, p CreateAPIKeyParams) (*StoredAPIKey, error) {
	ctx, span := startSpan(ctx, "apikey.create")
	defer span.End()
	span.SetAttributes(attribute.String("credential.name", p.Name))

	if strings.TrimSpace(p.Name) == "" {
		return nil, ValidationError{"name is required."}
	}
	secret := deref(p.Secret)

	kind := contracts.CredentialKindFromWire(string(p.Kind))

	// A certificate is stored byte-for-byte apart from light PEM normalisation (CRLF to LF, a final
	// newline, flattened line breaks rebuilt); anything odd comes back as a warning, never a refusal.
	var warnings []string
	if kind == contracts.KindCertificate && secret != "" {
		secret, warnings = NormalizeCertificate(secret)
	}

	// A username may accompany several kinds (http_basic, username_password, ssh); it must not contain
	// ':' since that delimits the pair when http_basic base64-encodes username:secret.
	username := strings.TrimSpace(deref(p.Username))
	var usernamePtr *string
	if username != "" {
		if strings.Contains(username, ":") {
			return nil, ValidationError{"username must not contain ':' (it delimits Basic credentials)."}
		}
		usernamePtr = &username
	}

	caller := contracts.CallerFrom(ctx)
	existing, err := s.store.GetAPIKeyByName(ctx, caller.UserID, p.Name)
	if err != nil {
		return nil, err
	}
	isNew := existing == nil
	if isNew {
		if secret == "" {
			return nil, ValidationError{"secret is required."}
		}
		existing = &store.APIKey{UserID: caller.UserID, TenantID: caller.TenantID, ProviderKey: "", Name: p.Name, Kind: string(contracts.KindOpaque)}
	}

	// A username-bearing login (Basic, username+password, SSH) needs a secret; on edit a blank secret
	// keeps the stored one.
	if usernamePtr != nil && secret == "" && (isNew || len(existing.FieldsCipher) == 0) {
		return nil, ValidationError{"a password (secret) is required alongside the username."}
	}

	existing.Description = p.Description
	existing.BaseURL = p.BaseURL
	existing.DocsURL = p.DocsURL
	existing.Username = usernamePtr
	existing.Kind = string(kind)

	// Only http_basic carries an HTTP header: the secret is combined with the username into an
	// Authorization: Basic header at use time, so default the header name and drop any prefix.
	// header_api_key keeps the caller's header/prefix; every other kind has no HTTP header.
	header := strings.TrimSpace(deref(p.Header))
	switch kind {
	case contracts.KindHTTPBasic:
		hn := "Authorization"
		if header != "" {
			hn = header
		}
		existing.HeaderName = &hn
		existing.Prefix = nil
	case contracts.KindHeaderAPIKey:
		existing.HeaderName = ptrIfNotEmpty(header)
		existing.Prefix = p.Prefix
	default:
		existing.HeaderName = nil
		existing.Prefix = nil
	}

	if secret != "" { // blank on edit keeps the existing secret
		blob, err := s.cipher.EncryptString(secret)
		if err != nil {
			return nil, err
		}
		existing.FieldsCipher = blob
	}

	if isNew {
		if err := s.store.InsertAPIKey(ctx, existing); err != nil {
			return nil, err
		}
		s.audit.Emit(ctx, audit.EmitParams{Type: audit.EventCredentialCreated, Outcome: audit.OutcomeSuccess,
			TargetKind: "api_key", TargetName: existing.Name})
	} else {
		if err := s.store.UpdateAPIKey(ctx, existing); err != nil {
			return nil, err
		}
		detail := "details edited; secret kept"
		if secret != "" {
			detail = "secret replaced"
		}
		s.audit.Emit(ctx, audit.EmitParams{Type: audit.EventCredentialChanged, Outcome: audit.OutcomeSuccess,
			TargetKind: "api_key", TargetName: existing.Name, Detail: detail})
	}

	out := toStoredAPIKey(existing)
	out.Warnings = warnings
	return out, nil
}

// List returns the caller's API keys (newest first).
func (s *APIKeyService) List(ctx context.Context) ([]StoredAPIKey, error) {
	ctx, span := startSpan(ctx, "apikey.list")
	defer span.End()
	rows, err := s.store.ListAPIKeys(ctx, contracts.CallerFrom(ctx).UserID)
	if err != nil {
		return nil, err
	}
	out := make([]StoredAPIKey, len(rows))
	for i := range rows {
		out[i] = *toStoredAPIKey(&rows[i])
	}
	return out, nil
}

// GetByName reveals the secret for a credential, recording the access (success or not-found failure).
func (s *APIKeyService) GetByName(ctx context.Context, name string) (*APIKeySecret, error) {
	ctx, span := startSpan(ctx, "apikey.reveal")
	defer span.End()
	span.SetAttributes(attribute.String("credential.name", name))

	caller := contracts.CallerFrom(ctx)
	entity, err := s.store.GetAPIKeyByName(ctx, caller.UserID, name)
	if err != nil {
		return nil, err
	}
	if entity == nil {
		s.audit.Emit(ctx, audit.EmitParams{Type: audit.EventTokenAccessed, Outcome: audit.OutcomeFailure,
			TargetKind: "api_key", TargetName: name, Detail: "credential not found"})
		return nil, nil
	}
	secret, err := s.cipher.DecryptToString(entity.FieldsCipher)
	if err != nil {
		return nil, err
	}
	if err := s.store.TouchAPIKeyLastUsed(ctx, entity.ID); err != nil {
		return nil, err
	}
	s.audit.Emit(ctx, audit.EmitParams{Type: audit.EventTokenAccessed, Outcome: audit.OutcomeSuccess,
		TargetKind: "api_key", TargetName: entity.Name})

	return &APIKeySecret{
		Secret: secret, Header: entity.HeaderName, Prefix: entity.Prefix, Username: entity.Username,
		Kind: contracts.CredentialKindFromWire(entity.Kind), BaseURL: entity.BaseURL, DocsURL: entity.DocsURL, Description: entity.Description,
	}, nil
}

// Delete removes one of the caller's credentials, and records the removal under the credential's
// name.
func (s *APIKeyService) Delete(ctx context.Context, id uuid.UUID) (bool, error) {
	ctx, span := startSpan(ctx, "apikey.delete")
	defer span.End()
	caller := contracts.CallerFrom(ctx)
	// The row is read first for its name: the audit trail says which secret went, not only its id.
	name := ""
	rows, err := s.store.ListAPIKeys(ctx, caller.UserID)
	if err != nil {
		return false, err
	}
	for i := range rows {
		if rows[i].ID == id {
			name = rows[i].Name
		}
	}
	ok, err := s.store.DeleteAPIKey(ctx, caller.UserID, id)
	if err != nil || !ok {
		return ok, err
	}
	s.audit.Emit(ctx, audit.EmitParams{Type: audit.EventCredentialRemoved, Outcome: audit.OutcomeSuccess,
		TargetKind: "api_key", TargetName: name})
	return true, nil
}

func toStoredAPIKey(k *store.APIKey) *StoredAPIKey {
	return &StoredAPIKey{
		ID: k.ID, Name: k.Name, Description: k.Description, BaseURL: k.BaseURL, DocsURL: k.DocsURL,
		Header: k.HeaderName, Prefix: k.Prefix, Username: k.Username,
		Kind: contracts.CredentialKindFromWire(k.Kind), CreatedAt: k.CreatedAt, LastUsedAt: k.LastUsedAt,
	}
}

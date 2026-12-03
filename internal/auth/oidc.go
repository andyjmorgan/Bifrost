package auth

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/coreos/go-oidc/v3/oidc"
)

// ErrForbidden means the token verified but the caller lacks the operator role.
var ErrForbidden = errors.New("auth: caller lacks required role")

// OIDC verifies Keycloak access tokens for the front door and the API.
type OIDC struct {
	verifier     *oidc.IDTokenVerifier
	audiences    []string // any of these satisfies the audience check
	requiredRole string
	requiredACR  string
}

// NewOIDC builds a verifier against issuer's JWKS. audiences lists the
// accepted aud values (SPA client id, MCP resource URLs).
func NewOIDC(ctx context.Context, issuer string, audiences []string, requiredRole, requiredACR string) (*OIDC, error) {
	provider, err := oidc.NewProvider(ctx, issuer)
	if err != nil {
		return nil, fmt.Errorf("auth: oidc discovery: %w", err)
	}
	return &OIDC{
		verifier:     provider.Verifier(&oidc.Config{SkipClientIDCheck: true}),
		audiences:    audiences,
		requiredRole: requiredRole,
		requiredACR:  requiredACR,
	}, nil
}

type keycloakClaims struct {
	Email             string `json:"email"`
	Name              string `json:"name"`
	PreferredUsername string `json:"preferred_username"`
	Scope             string `json:"scope"`
	AZP               string `json:"azp"`
	RealmAccess       struct {
		Roles []string `json:"roles"`
	} `json:"realm_access"`
	ResourceAccess map[string]struct {
		Roles []string `json:"roles"`
	} `json:"resource_access"`
}

// Verify checks signature, issuer, expiry, audience (extraAudiences are
// accepted in addition to the configured ones, e.g. the exact resource URL
// of the request) and the role gate.
func (o *OIDC) Verify(ctx context.Context, raw string, extraAudiences ...string) (*Caller, error) {
	tok, err := o.verifier.Verify(ctx, raw)
	if err != nil {
		return nil, fmt.Errorf("auth: %w", err)
	}
	ok := false
	for _, a := range tok.Audience {
		if slices.Contains(o.audiences, a) || slices.Contains(extraAudiences, a) {
			ok = true
			break
		}
	}
	if !ok {
		return nil, fmt.Errorf("auth: audience %v not accepted", tok.Audience)
	}
	var c keycloakClaims
	if err := tok.Claims(&c); err != nil {
		return nil, fmt.Errorf("auth: %w", err)
	}
	if o.requiredRole != "" && !hasRole(c, o.requiredRole) {
		return nil, ErrForbidden
	}
	if err := CheckACR(tok, o.requiredACR); err != nil {
		return nil, err
	}
	subject := c.Email
	if subject == "" {
		subject = c.PreferredUsername
	}
	return &Caller{
		UserID: tok.Subject, Subject: subject, Type: ActorOIDC, MFAVerified: o.requiredACR != "",
		Scopes: strings.Fields(c.Scope), Email: c.Email, Name: c.Name,
	}, nil
}

// MFARequired describes the level to request from the issuer (RFC 9470).
type MFARequired struct{ ACR string }

func (e *MFARequired) Error() string { return "two-factor authentication required" }

func (e *MFARequired) ChallengeParams() string {
	return fmt.Sprintf(`error="insufficient_user_authentication", acr_values=%q`, e.ACR)
}

// CheckACR checks the issuer-defined authentication level on an already verified token.
// The gateway and keyring use the same policy. An empty requirement preserves existing sessions.
func CheckACR(token *oidc.IDToken, required string) *MFARequired {
	if required == "" {
		return nil
	}
	var claims struct {
		ACR string `json:"acr"`
	}
	if err := token.Claims(&claims); err != nil || claims.ACR != required {
		return &MFARequired{ACR: required}
	}
	return nil
}

func hasRole(c keycloakClaims, role string) bool {
	if slices.Contains(c.RealmAccess.Roles, role) {
		return true
	}
	for _, ra := range c.ResourceAccess {
		if slices.Contains(ra.Roles, role) {
			return true
		}
	}
	return false
}

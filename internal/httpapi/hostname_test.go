package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/andyjmorgan/Bifrost/internal/auth"
	"github.com/andyjmorgan/Bifrost/internal/oauthclient"
)

func TestPublicHostMigration(t *testing.T) {
	const current = "https://new.example"
	const previous = "https://old.example"
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "index.html"), []byte("spa"), 0600); err != nil {
		t.Fatal(err)
	}
	a := New(Deps{
		Authn: &auth.Authenticator{PublicBase: current, LegacyPublicHosts: []string{"old.example"}},
		OAuth: oauthclient.New(current, http.DefaultClient), PublicBase: current, WebRoot: root,
	})
	h := a.Router()
	for _, tc := range []struct{ url, location string }{
		{previous + "/", current + "/"},
		{previous + "/servers/a%2Fb?tab=x%20y", current + "/servers/a%2Fb?tab=x%20y"},
		{previous + "/auth/callback?code=example", ""},
		{current + "/profile", ""},
		{"https://unlisted.example/profile", ""},
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, tc.url, nil))
		if tc.location != "" {
			if w.Code != http.StatusPermanentRedirect || w.Header().Get("Location") != tc.location {
				t.Errorf("%s returned %d %q", tc.url, w.Code, w.Header().Get("Location"))
			}
		} else if w.Code != http.StatusOK || w.Body.String() != "spa" {
			t.Errorf("%s returned %d %q", tc.url, w.Code, w.Body.String())
		}
	}
	for host, origin := range map[string]string{previous: previous, current: current, "https://unlisted.example": current} {
		for path, field := range map[string]string{"/.well-known/mcp-client-metadata.json": "client_id", "/.well-known/oauth-protected-resource/example/mcp": "resource"} {
			w := httptest.NewRecorder()
			h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, host+path, nil))
			var metadata map[string]any
			if err := json.Unmarshal(w.Body.Bytes(), &metadata); err != nil {
				t.Fatal(err)
			}
			want := origin + path
			if field == "resource" {
				want = origin + "/example/mcp"
			}
			if metadata[field] != want {
				t.Errorf("%s%s: %s = %v, want %s", host, path, field, metadata[field], want)
			}
		}
	}
}

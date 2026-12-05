package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"time"

	"github.com/andyjmorgan/Bifrost/internal/auth"
)

var accountHTTP = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (a *API) mfaStatus(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if auth.CallerFrom(r.Context()).Type != auth.ActorOIDC {
		writeErr(w, http.StatusForbidden, "Interactive sign-in required")
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, a.accountStatusURL, nil)
	if err != nil {
		writeErr(w, 502, "Account status unavailable")
		return
	}
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	res, err := accountHTTP.Do(req)
	if err != nil {
		writeErr(w, 502, "Account status unavailable")
		return
	}
	defer res.Body.Close()
	if res.StatusCode == 401 || res.StatusCode == 403 {
		writeErr(w, res.StatusCode, "Interactive account status unavailable")
		return
	}
	var counts struct {
		AuthenticatorApps *int `json:"authenticatorApps"`
		Passkeys          *int `json:"passkeys"`
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&counts) != nil || counts.AuthenticatorApps == nil || counts.Passkeys == nil || *counts.AuthenticatorApps < 0 || *counts.Passkeys < 0 {
		writeErr(w, 502, "Account status unavailable")
		return
	}
	writeJSON(w, 200, counts)
}

package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// testP8 returns a fresh PKCS#8 EC private key in PEM form: the shape of an App Store Connect .p8.
func testP8(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

// storingServer is a keyring that keeps what `credentials create` posts and hands it back on reveal,
// so a test can follow a secret through the CLI and back out byte-for-byte.
func storingServer(t *testing.T) (*httptest.Server, func(name string) map[string]any) {
	t.Helper()
	var mu sync.Mutex
	stored := map[string]map[string]any{}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/v1/api-keys", func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		name, _ := body["name"].(string)
		mu.Lock()
		stored[name] = body
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id": "7b0c1c7e-4b55-4c0e-9d0a-1f0e3c6f8a11", "name": name, "warnings": []string{"a note from the server"},
		})
	})
	mux.HandleFunc("GET /api/v1/api-keys/{name}/reveal", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		body, ok := stored[r.PathValue("name")]
		mu.Unlock()
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"secret": body["secret"], "kind": body["kind"], "header": "Authorization", "headerValue": "", "prefix": "",
			"baseUrl": "", "docsUrl": "", "description": "", "scheme": "header", "username": "",
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, func(name string) map[string]any {
		mu.Lock()
		defer mu.Unlock()
		return stored[name]
	}
}

// A certificate goes in through --secret-file or --secret-stdin and comes back out of `get`
// byte-for-byte: every newline kept, the trailing one included, nothing added. The output is a
// key file openssl (when installed) and Go's own PEM parser accept.
func TestCertificateRoundTrip(t *testing.T) {
	p8 := testP8(t)
	if !strings.HasSuffix(p8, "\n") || strings.Count(p8, "\n") < 4 {
		t.Fatalf("fixture is not a multiline PEM: %q", p8)
	}
	keyFile := filepath.Join(t.TempDir(), "AuthKey.p8")
	if err := os.WriteFile(keyFile, []byte(p8), 0o600); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name  string
		args  []string
		stdin bool
	}{
		{"secret-file", []string{"--secret-file", keyFile}, false},
		{"secret-stdin", []string{"--secret-stdin"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resetClientGlobals(t)
			srv, stored := storingServer(t)
			t.Setenv("VAULT_API_KEY", "dwv_test")
			if tc.stdin {
				withStdin(t, p8)
			}

			args := append([]string{"--addr", srv.URL, "credentials", "create", "asc-key", "--kind", "certificate"}, tc.args...)
			_, stderr, err := run(t, args...)
			if err != nil {
				t.Fatalf("create: %v (stderr %q)", err, stderr)
			}
			if !strings.Contains(stderr, "kind=certificate") || !strings.Contains(stderr, "warning: a note from the server") {
				t.Fatalf("create stderr = %q", stderr)
			}
			if got := stored("asc-key"); got["secret"] != p8 || got["kind"] != "certificate" {
				t.Fatalf("server received secret %q kind %v, want the file byte-for-byte", got["secret"], got["kind"])
			}

			stdout, stderr, err := run(t, "--addr", srv.URL, "credentials", "get", "asc-key")
			if err != nil || stderr != "" {
				t.Fatalf("get: err=%v stderr=%q", err, stderr)
			}
			if stdout != p8 {
				t.Fatalf("get printed %q, want %q", stdout, p8)
			}

			out := filepath.Join(t.TempDir(), "key.p8")
			if err := os.WriteFile(out, []byte(stdout), 0o600); err != nil {
				t.Fatal(err)
			}
			block, rest := pem.Decode([]byte(stdout))
			if block == nil || len(rest) != 0 {
				t.Fatalf("output is not one PEM block (rest %q)", rest)
			}
			if _, err := x509.ParsePKCS8PrivateKey(block.Bytes); err != nil {
				t.Fatalf("output does not parse as a PKCS#8 key: %v", err)
			}
			if openssl, err := exec.LookPath("openssl"); err == nil {
				if b, err := exec.Command(openssl, "pkey", "-in", out, "-noout").CombinedOutput(); err != nil { //nolint:gosec // G204: openssl from PATH on a test temp file
					t.Fatalf("openssl pkey rejected the output: %v\n%s", err, b)
				}
			}
		})
	}
}

// Other kinds keep their old behaviour: stdin loses one trailing newline, and get adds one back.
func TestNonCertificateStdinAndGetUnchanged(t *testing.T) {
	resetClientGlobals(t)
	srv, stored := storingServer(t)
	t.Setenv("VAULT_API_KEY", "dwv_test")
	withStdin(t, "hmac-secret\n")
	if _, stderr, err := run(t, "--addr", srv.URL, "credentials", "create", "hmac", "--secret-stdin"); err != nil {
		t.Fatalf("create: %v (stderr %q)", err, stderr)
	}
	if got := stored("hmac")["secret"]; got != "hmac-secret" {
		t.Fatalf("stored %q, want the trailing newline dropped", got)
	}
	stdout, _, err := run(t, "--addr", srv.URL, "credentials", "get", "hmac")
	if err != nil || stdout != "hmac-secret\n" {
		t.Fatalf("get: err=%v stdout=%q", err, stdout)
	}
}

func TestCreateRejectsUnknownKindListingCertificate(t *testing.T) {
	resetClientGlobals(t)
	t.Setenv("VAULT_API_KEY", "dwv_test")
	_, _, err := run(t, "--addr", "http://127.0.0.1:1", "credentials", "create", "x", "--secret", "v", "--kind", "pem")
	if err == nil || !strings.Contains(err.Error(), "certificate") {
		t.Fatalf("err = %v, want the kind list to name certificate", err)
	}
}

func TestResolveCreateSecretFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "k.pem")
	if err := os.WriteFile(path, []byte("line1\r\nline2\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	c := newCreateFlagCmd(t, "--secret-file", path)
	got, err := resolveCreateSecret(c, secretSources{file: path})
	if err != nil || got != "line1\r\nline2\n" {
		t.Fatalf("got (%q, %v), want the file byte-for-byte", got, err)
	}

	c = newCreateFlagCmd(t, "--secret-file", filepath.Join(t.TempDir(), "missing"))
	if _, err := resolveCreateSecret(c, secretSources{file: filepath.Join(t.TempDir(), "missing")}); err == nil {
		t.Fatal("expected an error for a missing file")
	}

	c = newCreateFlagCmd(t, "--secret-file", path, "--secret", "x")
	if _, err := resolveCreateSecret(c, secretSources{file: path, secret: "x"}); err == nil {
		t.Fatal("expected --secret-file and --secret to be mutually exclusive")
	}
}

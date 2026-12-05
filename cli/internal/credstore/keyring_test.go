package credstore

import (
	"errors"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/zalando/go-keyring"

	"github.com/andyjmorgan/Bifrost/cli/internal/config"
)

// The keyring paths run against the in-memory mock on every platform; the tests below
// that cover the Linux behaviour turn it off again.
func TestMain(m *testing.M) {
	SetKeyringEnabled(true)
	os.Exit(m.Run())
}

// hangKeyring makes every keyring call block the way a locked Secret Service does when
// its unlock prompt is never answered.
func hangKeyring(t *testing.T) {
	t.Helper()
	orig := keyringOps
	release := make(chan struct{})
	calls := make(chan struct{}, 64)
	hangCalls = calls
	keyringOps.get = func(string, string) (string, error) {
		calls <- struct{}{}
		<-release
		return "", keyring.ErrNotFound
	}
	keyringOps.set = func(string, string, string) error { calls <- struct{}{}; <-release; return nil }
	keyringOps.del = func(string, string) error { calls <- struct{}{}; <-release; return nil }
	t.Setenv(keyringTimeoutEnv, "50ms")
	t.Cleanup(func() {
		close(release)
		keyringOps = orig
		keyringStuck = nil
	})
}

// hangCalls receives one value per call that reached the hung keyring.
var hangCalls chan struct{}

// within fails the test if fn does not return promptly: a hang is the bug under test.
func within(t *testing.T, fn func()) {
	t.Helper()
	done := make(chan struct{})
	go func() { defer close(done); fn() }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("call did not return: a keyring that never answers must not hang the CLI")
	}
}

func TestHungKeyring_ResolveFallsBackToFile(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("VAULT_API_KEY", "")
	const host = "https://vault.example"
	if err := fileSet(host, "dwv_file"); err != nil {
		t.Fatal(err)
	}
	hangKeyring(t)

	within(t, func() {
		k, src, err := Resolve(host)
		if err != nil || k != "dwv_file" || src != SourceFile {
			t.Fatalf("Resolve: k=%q src=%q err=%v, want the file credential", k, src, err)
		}
		// The first call paid the timeout; later ones must not wait on the keyring again.
		if _, _, err := Resolve(host); err != nil {
			t.Fatalf("second Resolve: %v", err)
		}
		if got := len(hangCalls); got != 1 {
			t.Fatalf("keyring was called %d times, want 1 (a stuck keyring is not retried)", got)
		}
	})
}

func TestHungKeyring_NoFileIsAClearError(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("VAULT_API_KEY", "")
	hangKeyring(t)

	within(t, func() {
		_, _, err := ResolveCredential("https://vault.example")
		if !errors.Is(err, ErrKeyringTimeout) {
			t.Fatalf("got %v, want ErrKeyringTimeout", err)
		}
		if !strings.Contains(err.Error(), "locked") {
			t.Fatalf("error %q does not say what is likely wrong", err)
		}
	})
}

func TestHungKeyring_StoreAndDeleteUseFile(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("VAULT_API_KEY", "")
	const host = "https://vault.example"
	hangKeyring(t)

	within(t, func() {
		kind, err := Store(host, "dwv_new")
		if err != nil || kind != config.StoreFile {
			t.Fatalf("Store: kind=%q err=%v, want the file fallback", kind, err)
		}
		if k, src, err := Resolve(host); err != nil || k != "dwv_new" || src != SourceFile {
			t.Fatalf("Resolve: k=%q src=%q err=%v", k, src, err)
		}
		if err := Delete(host); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		if _, _, err := Resolve(host); !errors.Is(err, ErrKeyringTimeout) {
			t.Fatalf("after delete: got %v", err)
		}
	})
}

// With the keyring off (Linux), no call may reach it at all: not to read, write or delete.
func TestKeyringDisabled_NeverTouchesKeyring(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("VAULT_API_KEY", "")
	const host = "https://vault.example"
	hangKeyring(t)
	SetKeyringEnabled(false)
	t.Cleanup(func() { SetKeyringEnabled(true) })

	within(t, func() {
		if _, _, err := Resolve(host); !errors.Is(err, ErrNotFound) {
			t.Fatalf("empty: got %v, want ErrNotFound", err)
		}
		kind, err := Store(host, "dwv_file")
		if err != nil || kind != config.StoreFile {
			t.Fatalf("Store: kind=%q err=%v", kind, err)
		}
		if k, src, err := Resolve(host); err != nil || k != "dwv_file" || src != SourceFile {
			t.Fatalf("Resolve: k=%q src=%q err=%v", k, src, err)
		}
		if _, err := StorageHost(host); err != nil {
			t.Fatalf("StorageHost: %v", err)
		}
		if err := Delete(host); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		if _, _, err := Resolve(host); !errors.Is(err, ErrNotFound) {
			t.Fatalf("after delete: got %v, want ErrNotFound", err)
		}
	})
	if got := len(hangCalls); got != 0 {
		t.Fatalf("keyring was called %d times with the keyring disabled", got)
	}
}

func TestKeyringDisabled_StoreReportsFileError(t *testing.T) {
	blocker := t.TempDir() + "/notadir"
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("XDG_CONFIG_HOME", blocker)
	SetKeyringEnabled(false)
	t.Cleanup(func() { SetKeyringEnabled(true) })
	if _, err := Store("https://vault.example", "dwv_file"); err == nil {
		t.Fatal("Store: want an error when the file cannot be written")
	}
}

func TestKeyringOffByDefaultOnLinux(t *testing.T) {
	if want := runtime.GOOS != "linux"; keyringDefault != want {
		t.Fatalf("keyring default on %s = %v, want %v", runtime.GOOS, keyringDefault, want)
	}
}

func TestKeyringTimeout(t *testing.T) {
	t.Setenv(keyringTimeoutEnv, "")
	if got := keyringTimeout(); got != keyringTimeoutUnattended {
		t.Fatalf("default = %s, want %s", got, keyringTimeoutUnattended)
	}
	t.Setenv(keyringTimeoutEnv, "nonsense")
	if got := keyringTimeout(); got != keyringTimeoutUnattended {
		t.Fatalf("bad override = %s, want the default", got)
	}
	t.Setenv(keyringTimeoutEnv, "2s")
	if got := keyringTimeout(); got != 2*time.Second {
		t.Fatalf("override = %s, want 2s", got)
	}
}

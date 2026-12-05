package credstore

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"time"

	"github.com/zalando/go-keyring"
)

// keyringTimeoutEnv overrides how long one OS keyring call may take (a Go duration, e.g. "20s").
const keyringTimeoutEnv = "BIFROST_KEYRING_TIMEOUT"

const (
	// A person at a terminal may be answering the keyring's own unlock or access dialog.
	keyringTimeoutInteractive = 60 * time.Second
	// A script or agent has nobody to answer one, so it moves on to the file quickly.
	keyringTimeoutUnattended = 5 * time.Second
)

// ErrKeyringTimeout means the OS keyring did not answer in time, typically because it is
// locked and waiting on an unlock prompt that nobody can see.
var ErrKeyringTimeout = errors.New("OS keyring did not answer in time")

// keyringDefault is whether this platform's keyring is used at all. Linux is excluded:
// its Secret Service asks for an unlock prompt whenever the collection is locked, which
// a headless session can never answer, so a Linux login lives in the 0600 file only.
const keyringDefault = runtime.GOOS != "linux"

var keyringEnabled = keyringDefault

// keyringStuck is set once a call has timed out, so the rest of the run does not wait again.
var keyringStuck error

// keyringOps is the platform keyring; a variable so tests can make it block.
var keyringOps = struct {
	get func(service, user string) (string, error)
	set func(service, user, secret string) error
	del func(service, user string) error
}{keyring.Get, keyring.Set, keyring.Delete}

// SetKeyringEnabled turns the OS keyring on or off for this process. Tests use it to run
// the keyring paths on a Linux host against the in-memory mock.
func SetKeyringEnabled(on bool) { keyringEnabled = on }

func keyringTimeout() time.Duration {
	if d, err := time.ParseDuration(os.Getenv(keyringTimeoutEnv)); err == nil && d > 0 {
		return d
	}
	if fi, err := os.Stderr.Stat(); err == nil && fi.Mode()&os.ModeCharDevice != 0 {
		return keyringTimeoutInteractive //coverage:ignore stderr is not a terminal under go test
	}
	return keyringTimeoutUnattended
}

// bounded runs one keyring call and gives up after the timeout. The abandoned call cannot
// be cancelled; it is left behind and ends with the process.
func bounded[T any](op func() (T, error)) (T, error) {
	var zero T
	if keyringStuck != nil {
		return zero, keyringStuck
	}
	type result struct {
		v   T
		err error
	}
	limit := keyringTimeout()
	done := make(chan result, 1)
	go func() {
		v, err := op()
		done <- result{v, err}
	}()
	timer := time.NewTimer(limit)
	defer timer.Stop()
	select {
	case r := <-done:
		return r.v, r.err
	case <-timer.C:
		keyringStuck = fmt.Errorf("%w (waited %s; it may be locked and waiting for an unlock prompt)", ErrKeyringTimeout, limit)
		return zero, keyringStuck
	}
}

// keyringGet reads a secret. With the keyring off it reports not-found, so callers go
// straight to the file.
func keyringGet(service, user string) (string, error) {
	if !keyringEnabled {
		return "", keyring.ErrNotFound
	}
	get := keyringOps.get
	return bounded(func() (string, error) { return get(service, user) })
}

func keyringSet(service, user, secret string) error {
	set := keyringOps.set
	_, err := bounded(func() (struct{}, error) { return struct{}{}, set(service, user, secret) })
	return err
}

func keyringDelete(service, user string) error {
	if !keyringEnabled {
		return nil
	}
	del := keyringOps.del
	_, err := bounded(func() (struct{}, error) { return struct{}{}, del(service, user) })
	return err
}

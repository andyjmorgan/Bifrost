package service

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/pem"
	"strings"
	"testing"

	"github.com/andyjmorgan/Bifrost/internal/keyring/audit"
	"github.com/andyjmorgan/Bifrost/internal/keyring/contracts"
	"github.com/andyjmorgan/Bifrost/internal/keyring/store/memstore"
)

// testPEM returns a PKCS#8 EC private key in PEM form, the shape of an App Store Connect .p8.
func testPEM(t *testing.T) string {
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

func TestNormalizeCertificateKeepsAGoodPEM(t *testing.T) {
	p8 := testPEM(t)
	got, warnings := NormalizeCertificate(p8)
	if got != p8 || len(warnings) != 0 {
		t.Fatalf("got %q %v, want the PEM unchanged and no warnings", got, warnings)
	}
}

func TestNormalizeCertificateCRLFAndTrailingNewline(t *testing.T) {
	p8 := testPEM(t)
	crlf := strings.TrimSuffix(strings.ReplaceAll(p8, "\n", "\r\n"), "\r\n")
	got, warnings := NormalizeCertificate(crlf)
	if got != p8 || len(warnings) != 0 {
		t.Fatalf("got %q %v, want %q", got, warnings, p8)
	}
}

func TestNormalizeCertificateRebuildsFlattenedPEM(t *testing.T) {
	// A chain of two blocks, as a single-line input would flatten it.
	two := testPEM(t) + testPEM(t)
	flat := strings.Join(strings.Fields(two), " ")
	if strings.Contains(flat, "\n") {
		t.Fatal("fixture still has newlines")
	}
	got, warnings := NormalizeCertificate(flat)
	if got != two {
		t.Fatalf("rebuilt\n%s\nwant\n%s", got, two)
	}
	if len(warnings) != 1 || !strings.Contains(warnings[0], "rebuilt") {
		t.Fatalf("warnings = %v", warnings)
	}
}

func TestNormalizeCertificateWarnings(t *testing.T) {
	body := "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg"
	for _, tc := range []struct {
		name, in, want, warn string
	}{
		{"not PEM", "MIIBase64DER==", "MIIBase64DER==", "not PEM"},
		{"missing END", "-----BEGIN PRIVATE KEY-----\n" + body + "\n", "-----BEGIN PRIVATE KEY-----\n" + body + "\n", "has no END"},
		{"mismatched", "-----BEGIN PRIVATE KEY-----\n" + body + "\n-----END CERTIFICATE-----\n", "", "mismatched END CERTIFICATE"},
		{"END without BEGIN", "-----BEGIN CERTIFICATE-----\n" + body + "\n-----END CERTIFICATE-----\n-----END CERTIFICATE-----\n", "", "no matching BEGIN"},
		{"BEGIN inside BEGIN", "-----BEGIN A-----\n" + body + "\n-----BEGIN B-----\n" + body + "\n-----END B-----\n", "", "no END before the next BEGIN B"},
		{"no complete marker", "-----BEGIN private key\n" + body + "\n", "", "no complete"},
		{"flat with headers", "-----BEGIN RSA PRIVATE KEY----- Proc-Type: 4,ENCRYPTED " + body + " -----END RSA PRIVATE KEY-----", "", "could not be rebuilt (a block carries headers"},
		{"flat not base64", "-----BEGIN X----- not*base64 -----END X-----", "", "could not be rebuilt (a block's body is not base64"},
		{"flat with stray text", "junk -----BEGIN X----- " + body + " -----END X-----", "", "text outside"},
		{"flat with trailing text", "-----BEGIN X----- " + body + " -----END X----- junk", "", "text outside"},
		{"flat mismatched", "-----BEGIN X----- " + body + " -----END Y-----", "", "mismatched END Y"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, warnings := NormalizeCertificate(tc.in)
			if tc.want != "" && got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
			if !strings.Contains(strings.Join(warnings, " | "), tc.warn) {
				t.Fatalf("warnings = %v, want one containing %q", warnings, tc.warn)
			}
		})
	}
}

// The service normalises only certificate secrets, returns the warnings, and stores the result.
func TestAPIKeyCreateCertificate(t *testing.T) {
	ms := memstore.New()
	svc := NewAPIKeyService(ms, testCipher(t), audit.NewLog(10, nil, nil))
	ctx := callerCtx()

	p8 := testPEM(t)
	crlf := strings.ReplaceAll(p8, "\n", "\r\n")
	out, err := svc.Create(ctx, CreateAPIKeyParams{Name: "asc", Secret: &crlf, Kind: contracts.KindCertificate})
	if err != nil || len(out.Warnings) != 0 || out.Kind != contracts.KindCertificate {
		t.Fatalf("create: %v %+v", err, out)
	}
	got, err := svc.GetByName(ctx, "asc")
	if err != nil || got.Secret != p8 {
		t.Fatalf("reveal = %q (%v), want %q", got.Secret, err, p8)
	}

	// Editing with a blank secret keeps the stored value and has nothing to say.
	out, err = svc.Create(ctx, CreateAPIKeyParams{Name: "asc", Kind: contracts.KindCertificate})
	if err != nil || len(out.Warnings) != 0 {
		t.Fatalf("edit: %v %+v", err, out)
	}

	// An opaque secret is never touched, CRLF and all.
	if _, err := svc.Create(ctx, CreateAPIKeyParams{Name: "raw", Secret: &crlf, Kind: contracts.KindOpaque}); err != nil {
		t.Fatal(err)
	}
	if got, _ := svc.GetByName(ctx, "raw"); got.Secret != crlf {
		t.Fatalf("opaque secret changed: %q", got.Secret)
	}

	bad := "-----BEGIN PRIVATE KEY-----\nAAAA\n"
	out, err = svc.Create(ctx, CreateAPIKeyParams{Name: "half", Secret: &bad, Kind: contracts.KindCertificate})
	if err != nil || len(out.Warnings) != 1 {
		t.Fatalf("a malformed PEM is stored with a warning, not refused: %v %+v", err, out)
	}
}

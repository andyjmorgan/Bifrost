package service

import (
	"encoding/base64"
	"fmt"
	"regexp"
	"strings"
)

// pemMarker matches one PEM boundary line: -----BEGIN <label>----- or -----END <label>-----.
var pemMarker = regexp.MustCompile(`-----(BEGIN|END) ([A-Z0-9][A-Z0-9 ]*)-----`)

// pemBlock matches one whole PEM block, body included, across lines.
var pemBlock = regexp.MustCompile(`(?s)-----BEGIN ([A-Z0-9][A-Z0-9 ]*)-----(.*?)-----END ([A-Z0-9][A-Z0-9 ]*)-----`)

// pemLineWidth is the base64 line length RFC 7468 writers use (and Apple's .p8 files carry).
const pemLineWidth = 64

// NormalizeCertificate prepares the value of a certificate credential for storage and says what it
// noticed. The checks are light and never reject:
//
//   - A value that does not look like PEM (no -----BEGIN) is kept byte-for-byte, with a warning.
//   - CRLF line endings in a PEM value become LF, and a missing final newline is added, so the
//     stored value can be written straight to a file that openssl and friends accept.
//   - A PEM value whose line breaks were flattened to spaces (a single-line paste) has its blocks
//     rebuilt, with a warning saying so. A block with RFC 1421 headers (Proc-Type, DEK-Info) or a
//     body that is not base64 is left alone, since rebuilding it would be a guess.
//   - BEGIN/END markers that are missing, unmatched or mismatched produce a warning.
func NormalizeCertificate(secret string) (string, []string) {
	if !strings.Contains(secret, "-----BEGIN") {
		return secret, []string{"no -----BEGIN marker found, so this is not PEM; it was stored exactly as given."}
	}
	var warnings []string
	s := strings.ReplaceAll(secret, "\r\n", "\n")

	if !strings.Contains(strings.TrimRight(s, "\n"), "\n") {
		rebuilt, why := rebuildFlattenedPEM(s)
		switch {
		case rebuilt != "":
			s = rebuilt
			warnings = append(warnings, "the PEM was on a single line; its line breaks were rebuilt.")
		case why != "":
			warnings = append(warnings, "the PEM is on a single line and its line breaks could not be rebuilt ("+why+"); tools such as openssl may reject it.")
		}
	}

	warnings = append(warnings, checkPEMMarkers(s)...)
	if !strings.HasSuffix(s, "\n") {
		s += "\n"
	}
	return s, warnings
}

// rebuildFlattenedPEM rebuilds a single-line PEM value, returning the rebuilt value, or "" and the
// reason it could not.
func rebuildFlattenedPEM(s string) (string, string) {
	matches := pemBlock.FindAllStringSubmatchIndex(s, -1)
	if len(matches) == 0 {
		return "", "" // no complete block; the marker check reports it
	}
	var b strings.Builder
	last := 0
	for _, m := range matches {
		if strings.TrimSpace(s[last:m[0]]) != "" {
			return "", "it has text outside its BEGIN/END blocks"
		}
		begin, body, end := s[m[2]:m[3]], s[m[4]:m[5]], s[m[6]:m[7]]
		if begin != end {
			return "", "" // the marker check reports the mismatch
		}
		if strings.Contains(body, ":") {
			return "", "a block carries headers such as Proc-Type"
		}
		data := strings.Join(strings.Fields(body), "")
		if _, err := base64.StdEncoding.DecodeString(data); err != nil || data == "" {
			return "", "a block's body is not base64"
		}
		fmt.Fprintf(&b, "-----BEGIN %s-----\n", begin)
		for len(data) > pemLineWidth {
			b.WriteString(data[:pemLineWidth] + "\n")
			data = data[pemLineWidth:]
		}
		fmt.Fprintf(&b, "%s\n-----END %s-----\n", data, end)
		last = m[1]
	}
	if strings.TrimSpace(s[last:]) != "" {
		return "", "it has text outside its BEGIN/END blocks"
	}
	return b.String(), ""
}

// checkPEMMarkers walks the BEGIN/END markers in order and reports any that do not pair up.
func checkPEMMarkers(s string) []string {
	var warnings []string
	markers := pemMarker.FindAllStringSubmatch(s, -1)
	if len(markers) == 0 {
		return []string{"no complete -----BEGIN <LABEL>----- / -----END <LABEL>----- markers were found."}
	}
	open := ""
	for _, m := range markers {
		which, label := m[1], m[2]
		switch {
		case which == "BEGIN" && open != "":
			warnings = append(warnings, fmt.Sprintf("BEGIN %s has no END before the next BEGIN %s.", open, label))
			open = label
		case which == "BEGIN":
			open = label
		case open == "":
			warnings = append(warnings, fmt.Sprintf("END %s has no matching BEGIN.", label))
		case open != label:
			warnings = append(warnings, fmt.Sprintf("BEGIN %s is closed by a mismatched END %s.", open, label))
			open = ""
		default:
			open = ""
		}
	}
	if open != "" {
		warnings = append(warnings, fmt.Sprintf("BEGIN %s has no END marker.", open))
	}
	return warnings
}

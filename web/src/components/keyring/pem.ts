// A light read of a PEM value for the secret form, mirroring what the keyring does on save
// (internal/keyring/service/certificate.go): it describes the value, it never blocks a save.

const MARKER = /-----(BEGIN|END) ([A-Z0-9][A-Z0-9 ]*)-----/g

export type PemHint = { tone: 'info' | 'warning'; text: string }

/** What the form should say about a certificate value, or undefined when there is nothing to say. */
export function pemHint(value: string): PemHint | undefined {
  if (!value.trim()) return undefined
  if (!value.includes('-----BEGIN')) {
    return { tone: 'warning', text: 'No -----BEGIN marker, so this is not PEM. It will be stored exactly as entered.' }
  }
  const problems: string[] = []
  let open = ''
  let blocks = 0
  for (const [, which, label] of value.matchAll(MARKER)) {
    if (which === 'BEGIN') {
      if (open) problems.push(`BEGIN ${open} has no END before the next BEGIN ${label}.`)
      open = label
    } else if (!open) {
      problems.push(`END ${label} has no matching BEGIN.`)
    } else {
      if (open !== label) problems.push(`BEGIN ${open} is closed by a mismatched END ${label}.`)
      else blocks++
      open = ''
    }
  }
  if (open) problems.push(`BEGIN ${open} has no END marker.`)
  if (problems.length) return { tone: 'warning', text: problems.join(' ') }
  if (blocks === 0) return { tone: 'warning', text: 'No complete -----BEGIN <LABEL>----- / -----END <LABEL>----- markers found.' }
  if (!value.replace(/\n+$/, '').includes('\n')) {
    return { tone: 'warning', text: 'This PEM is on one line. The keyring will try to rebuild its line breaks when you save.' }
  }
  return { tone: 'info', text: `PEM, ${blocks} ${blocks === 1 ? 'block' : 'blocks'}.` }
}

/** File types the certificate editor offers in its picker. Any text file can still be dropped. */
export const CERT_FILE_ACCEPT = '.pem,.p8,.crt,.cer,.key,.pub,.csr,.txt'

/**
 * Read a dropped or picked file as text, byte-for-byte. A binary file (DER, PKCS#12) is refused
 * with advice, since a secret travels as a JSON string and would be mangled.
 */
export async function readTextFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    text = '\0'
  }
  if (text.includes('\0')) {
    throw new Error(
      `${file.name} is a binary file (DER or PKCS#12?). Convert it to PEM first, e.g. openssl x509 -inform der -in ${file.name} -out cert.pem.`,
    )
  }
  return text
}

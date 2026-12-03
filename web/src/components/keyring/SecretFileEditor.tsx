import { useRef, useState, type DragEvent } from 'react'
import { Upload } from 'lucide-react'
import { Button } from '../../ui/components/button'
import { Textarea } from '../../ui/components/textarea'
import { Callout } from '../Callout'
import { cn } from '../../lib'
import { CERT_FILE_ACCEPT, pemHint, readTextFile } from './pem'

/**
 * A multiline, monospace editor for a secret that is file content: a PEM certificate, a private key,
 * an Apple .p8. Unlike an <input>, a textarea keeps every newline, so the value is stored exactly as
 * pasted. A file can be dropped onto it or picked with the upload button, and is read byte-for-byte.
 */
export function SecretFileEditor({
  value,
  onChange,
  placeholder,
  autoFocus,
  pem = true,
  label,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  autoFocus?: boolean
  /** Describe the value as PEM (markers, block count) under the editor. */
  pem?: boolean
  /** Accessible name for the textarea. */
  label: string
}) {
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [loaded, setLoaded] = useState<string>()
  const [error, setError] = useState<string>()

  const load = async (file?: File) => {
    if (!file) return
    setError(undefined)
    try {
      onChange(await readTextFile(file))
      setLoaded(`${file.name} (${file.size.toLocaleString()} bytes)`)
    } catch (e) {
      setLoaded(undefined)
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    void load(e.dataTransfer.files[0])
  }

  const hint = pem ? pemHint(value) : undefined
  return (
    <div className="space-y-2">
      <div
        className={cn('relative rounded-xl', dragging && 'ring-2 ring-accent ring-offset-2 ring-offset-background')}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <Textarea
          aria-label={label}
          rows={8}
          value={value}
          autoFocus={autoFocus}
          onChange={(e) => {
            setLoaded(undefined)
            onChange(e.target.value)
          }}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          data-1p-ignore
          className="min-h-40 whitespace-pre font-mono text-xs leading-5"
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="secondary" size="sm" onClick={() => picker.current?.click()}>
          <Upload /> Upload file
        </Button>
        <span className="text-xs leading-5 text-faint-foreground">{loaded ? `Loaded ${loaded}.` : 'Or drop a .pem, .p8, .crt or .key file on the box.'}</span>
        <input
          ref={picker}
          type="file"
          accept={CERT_FILE_ACCEPT}
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            void load(e.target.files?.[0])
            e.target.value = '' // picking the same file again still fires
          }}
        />
      </div>
      {error && <Callout tone="danger">{error}</Callout>}
      {hint && <Callout tone={hint.tone}>{hint.text}</Callout>}
    </div>
  )
}

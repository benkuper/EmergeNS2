type EditorPreference = string | boolean | string[]

function read<T extends EditorPreference>(name: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const stored = localStorage.getItem('emergens-editor-' + name)
    if (stored !== null) {
      const value: unknown = JSON.parse(stored)
      if (Array.isArray(fallback)) {
        if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value as T
      } else if (typeof value === typeof fallback) {
        return value as T
      }
    }
  } catch {
    // Keep the editor usable when browser storage is unavailable or invalid.
  }
  return fallback
}

function save(name: string, value: EditorPreference) {
  try {
    localStorage.setItem('emergens-editor-' + name, JSON.stringify(value))
  } catch {
    // Keep the current preference in memory when it cannot be saved.
  }
}

export function editorPreference<T extends EditorPreference>(name: string, fallback: T) {
  let current = $state<T>(read(name, fallback))
  return {
    get value() {
      return current
    },
    set value(value: T) {
      current = value
      save(name, value)
    },
  }
}

export function rememberDisclosure(name: string) {
  return (details: HTMLDetailsElement) => {
    details.open = read(name, details.open)
    const toggle = () => save(name, details.open)
    details.addEventListener('toggle', toggle)
    return () => details.removeEventListener('toggle', toggle)
  }
}

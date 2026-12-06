export interface SafeJsonResult<T> {
  ok: boolean;
  status: number;
  statusText: string;
  data: T | null;
  errorMessage: string | null;
  rawBodyPreview: string | null;
}

function extractHtmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match?.[1]) return null;
  const cleaned = match[1].replace(/\s+/g, ' ').trim();
  return cleaned || null;
}

function buildBodyPreview(trimmed: string): string | null {
  if (!trimmed) return null;
  const collapsed = trimmed.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  return collapsed.length > 400 ? `${collapsed.slice(0, 397)}...` : collapsed;
}

export async function readJsonSafely<T>(res: Response): Promise<SafeJsonResult<T>> {
  const text = await res.text();
  const trimmed = text.trim();
  const statusText = res.statusText || '';

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as T & { error?: unknown; message?: unknown };
      const errField =
        parsed && typeof parsed === 'object'
          ? (typeof parsed.error === 'string' && parsed.error) ||
            (typeof parsed.message === 'string' && !res.ok ? parsed.message : null)
          : null;
      return {
        ok: res.ok,
        status: res.status,
        statusText,
        data: parsed,
        errorMessage: res.ok ? null : errField || `Request failed (HTTP ${res.status})`,
        rawBodyPreview: res.ok ? null : buildBodyPreview(trimmed),
      };
    } catch {
      // Fall through to non-JSON diagnostic
    }
  }

  const title = trimmed.startsWith('<') ? extractHtmlTitle(trimmed) : null;
  const detail = title
    ? `HTTP ${res.status} (${title})`
    : `HTTP ${res.status}${statusText ? ` ${statusText}` : ''}`;

  return {
    ok: false,
    status: res.status,
    statusText,
    data: null,
    errorMessage: trimmed.startsWith('<')
      ? `Server returned an HTML error page instead of JSON (${detail}). Check that the backend service is running and reachable.`
      : trimmed || `Unexpected non-JSON response (${detail})`,
    rawBodyPreview: buildBodyPreview(trimmed),
  };
}

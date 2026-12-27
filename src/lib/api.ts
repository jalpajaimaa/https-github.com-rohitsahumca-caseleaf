let memoryToken = '';

export function setAuthToken(token: string) {
  memoryToken = token;
}

export function getAuthToken(): string {
  return memoryToken;
}

export function clearAuthToken() {
  memoryToken = '';
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiFetch<T = Record<string, unknown>>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const isFormData = options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...options, headers });
  const contentType = res.headers.get('content-type') || '';

  if (!res.ok) {
    let data: Record<string, unknown> = {};
    let msg = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof data.error === 'string') msg = data.error;
    } else {
      const txt = await res.text().catch(() => '');
      if (txt) msg = txt.slice(0, 200);
    }
    throw new ApiError(msg, res.status, data);
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.blob()) as unknown as T;
}

export async function downloadExportFile(
  caseId: string,
  payload: {
    format: 'pdf' | 'docx';
    title: string;
    contentMarkdown: string;
    citations: unknown[];
    gaps: string[];
    contraryNotes: string[];
  }
) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (memoryToken) headers.set('Authorization', `Bearer ${memoryToken}`);
  const res = await fetch(`/api/cases/${caseId}/export`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Export failed.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = payload.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50) || 'caseleaf-report';
  a.href = url;
  a.download = `${slug}.${payload.format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

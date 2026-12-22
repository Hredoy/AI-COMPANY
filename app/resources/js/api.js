export async function api(path, body) {
    const token = document.cookie.match(/XSRF-TOKEN=([^;]+)/);
    const res = await fetch(`/api/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-XSRF-TOKEN': token ? decodeURIComponent(token[1]) : '',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw Object.assign(new Error(data.message || `Request failed (${res.status})`), { status: res.status });
    }
    return data;
}

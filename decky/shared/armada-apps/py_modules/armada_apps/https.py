"""Downloads of small files, bounded in size and time, HTTPS at every redirect."""
import http.client
import time
import urllib.error
import urllib.request

from . import installers

REQUEST_TIMEOUT = 10.0
REQUEST_DEADLINE = 20.0
THROTTLE_BACKOFF = 900.0


class Unavailable(RuntimeError):
    pass


class Throttled(Unavailable):
    def __init__(self, retry_after):
        super().__init__("Throttled")
        self.retry_after = retry_after


class _HttpsRedirects(urllib.request.HTTPRedirectHandler):
    max_redirections = 4

    def __init__(self, deadline):
        super().__init__()
        self.deadline = deadline

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith("https://"):
            raise Unavailable("Refusing redirect to non-HTTPS URL")
        if time.monotonic() >= self.deadline:
            raise Unavailable("Timed out following redirects to " + newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(request, timeout, deadline):
    opener = urllib.request.build_opener(
        _HttpsRedirects(deadline), urllib.request.HTTPSHandler(context=installers._ssl_context()))
    return opener.open(request, timeout=timeout)


def get(url, limit, etag=None, accept="*/*"):
    """(bytes, etag), or (None, etag) when the server says nothing changed."""
    if not url.startswith("https://"):
        raise Unavailable("Refusing non-HTTPS URL")
    deadline = time.monotonic() + REQUEST_DEADLINE
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "armada/1.0", "Accept": accept})
        if etag:
            request.add_header("If-None-Match", etag)
        with _open(request, REQUEST_TIMEOUT, deadline) as resp:
            sock = getattr(getattr(getattr(resp, "fp", None), "raw", None), "_sock", None)
            chunks, size = [], 0
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise Unavailable("Timed out reading " + url)
                # The socket timeout only bounds silence, so a server trickling
                # bytes would outlast it; cap each wait by what is left overall.
                if sock is not None:
                    try:
                        sock.settimeout(min(REQUEST_TIMEOUT, remaining))
                    except OSError:
                        sock = None  # closed once the body is in: nothing left to wait on
                chunk = resp.read1(65536) if hasattr(resp, "read1") else resp.read(65536)
                if not chunk:
                    break
                size += len(chunk)
                if size > limit:
                    raise Unavailable("Larger than {} bytes: {}".format(limit, url))
                chunks.append(chunk)
            return b"".join(chunks), resp.headers.get("ETag")
    except urllib.error.HTTPError as error:
        if error.code == 304:
            return None, etag
        if error.code in (403, 429):
            try:
                retry = float(error.headers.get("Retry-After") or THROTTLE_BACKOFF)
            except ValueError:
                retry = THROTTLE_BACKOFF
            raise Throttled(max(60.0, retry))
        raise Unavailable("{} for {}".format(error.code, url))
    except (OSError, ValueError, http.client.HTTPException) as error:
        # A server's malformed reply is as unavailable as a dead one.
        raise Unavailable(str(error) or type(error).__name__)

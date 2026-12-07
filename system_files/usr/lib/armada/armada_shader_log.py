"""One line to syslog and to stderr, without doubling up where stderr is the journal."""
import os
import sys
import syslog


def _stderr_is_journal():
    stream = os.environ.get("JOURNAL_STREAM", "")
    try:
        status = os.fstat(2)
    except OSError:
        return False
    return stream == f"{status.st_dev}:{status.st_ino}"


def logger(prefix):
    to_syslog = not _stderr_is_journal()

    def log(message):
        if to_syslog:
            syslog.syslog(f"{prefix}: {message}")
        try:
            print(f"{prefix}: {message}", file=sys.stderr, flush=True)
        except OSError:
            pass

    return log

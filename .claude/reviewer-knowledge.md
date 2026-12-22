# Reviewer knowledge

- Model output, code output and file text may hold NUL bytes or bad UTF-8: clean before storing in PostgreSQL.
- Anything slow in a queued job needs the job timeout raised and Redis retry_after above it.
- Anything a model proposes is stored as a proposal; effects only through Gateway, restricted ones only after a click bound to a hash.
- A child process must never be able to hang its parent: no pipes to untrusted code, keep the deadline in the parent.

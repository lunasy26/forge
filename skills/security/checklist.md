# Security checklist

Report only findings with a concrete exploit scenario: who controls the input, what path it takes, what the attacker gains. This is a list of places to look, not findings by itself. Skip items the change doesn't touch, and say which you skipped.

## Injection
- SQL: queries built by string concatenation or f-strings; ORM raw-query escape hatches; dynamic `ORDER BY` or column names.
- Shell: `exec`, `system`, `child_process` with `shell: true`, backticks; user text inside a command string instead of an argument array.
- Templates: user input rendered as a template (SSTI), not passed as data.
- LDAP, NoSQL, XPath, header and log injection: operators or newlines in unvalidated values (`{"$ne": null}`).

## Authentication and sessions
- Missing or bypassable login checks on new routes, handlers, jobs and webhooks; checks done only on the client.
- Password handling: plain or fast hashes instead of bcrypt/scrypt/argon2; comparison without constant time.
- Sessions and tokens: no expiry or rotation after login, predictable ids, tokens in URLs, cookies without `HttpOnly`/`Secure`/`SameSite`, JWT with `alg: none` or unverified signature.
- Reset and invite flows: guessable or reusable tokens, no rate limit on login or code checks.

## Authorization and IDOR
- A request-supplied id (user, order, file) used without checking it belongs to the caller.
- Role checks missing on admin or internal operations; check done in the UI only.
- Mass assignment: request body copied wholesale into a model (`isAdmin`, `role`, `ownerId`).
- Tenant isolation: queries without the tenant filter.

## Secrets and sensitive data
- Keys, tokens, passwords, connection strings in code, config, fixtures, Dockerfiles, CI files, committed `.env`.
- Secrets, tokens, personal data or full request bodies written to logs, error messages, analytics or stack traces shown to users.
- Secrets passed on command lines or in URLs.

## Files and paths
- Path traversal: user input joined into a path without normalizing and checking the result stays inside the base directory; `..`, absolute paths, symlinks.
- Uploads: type judged by name or client header, stored in a served directory, executable extensions, no size limit.
- Archives: zip-slip (entry names escaping the target), decompression bombs, symlinks inside archives.
- Temporary files: predictable names, world-readable permissions.

## SSRF and outbound requests
- Server fetches a URL from user input (webhooks, previews, imports) with no allow-list; internal addresses, cloud metadata (`169.254.169.254`), redirects to them.
- Disabled TLS verification; credentials forwarded to a redirect target.

## Deserialization and eval
- `eval`, `new Function`, `exec`, `vm`, dynamic `import`/`require` of user-controlled strings.
- `pickle`, `yaml.load` without safe loader, Java/.NET native deserialization, object revivers on untrusted JSON.
- Prototype pollution through recursive merge of user objects.

## XSS, output encoding and CSRF
- `innerHTML`, `dangerouslySetInnerHTML`, `v-html`, unescaped template output, `javascript:` URLs, user input in inline scripts or styles.
- State-changing requests that rely only on cookies, with no CSRF token or `SameSite`; GET requests that change state.
- Open redirects: a redirect target taken from a request parameter.

## Cryptography
- Weak or broken algorithms (MD5, SHA-1, DES, ECB mode) for security purposes; home-made schemes.
- Hard-coded keys, IVs or salts; reused nonces.
- `Math.random`, `rand()` or timestamps for tokens, ids or secrets instead of a CSPRNG.
- Signatures or MACs not verified, or compared with `==`.

## Input validation and resource limits
- Missing validation of type, length, range and format at the trust boundary; validation only on the client.
- Unbounded loops, pagination, body size, recursion or memory from user input; missing timeouts.
- Regexes with nested quantifiers on user input (ReDoS).

## Dependencies and supply chain
- New dependencies: necessity, maintenance, typosquatted names, install or postinstall scripts.
- Unpinned versions, `latest`, missing or edited lockfile entries, packages pulled from a git URL or an unusual registry.
- Known-vulnerable versions that the audit tool reports on code the change reaches.

## Configuration and defaults
- Debug mode, verbose errors, default credentials or open admin ports left on in production paths.
- CORS with `*` or reflected origin together with credentials; missing security headers; TLS off or weak.
- Overly broad permissions: world-writable files, containers as root, wildcard IAM or database grants.

## CI and workflows
- Workflow `permissions` broader than needed; untrusted input (PR title, branch name, issue text) interpolated into `run:` steps.
- `pull_request_target` or similar triggers that check out and run code from forks.
- Secrets exposed to untrusted jobs, printed in logs, or passed to third-party actions pinned by tag instead of commit.

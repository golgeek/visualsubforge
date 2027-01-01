# Shared review upload contract v1

The [service library](../crates/review-service/src/lib.rs) validates an upload
and renders its comparison in memory. It has no network listener or storage.
There is no live endpoint or desktop sharing command in this increment.
Use [offline review packages](review-packages.md) for file exchange.

## Request

Send a single HTTPS `POST /v1/reviews/{ttl}/{mode}` with
`Content-Type: application/vnd.visualsubforge.review+json`. The request body
is the complete [version 1 package](review-packages.md#version-1-wire-format)
as UTF-8 JSON. Both modes send **both subtitle files and the discussion**.

- Use exactly `1d`, `7d`, `15d` or `30d` for the lifetime and `html` or
  `full` for the mode. Reject query strings, extra segments, escaped aliases,
  trailing slashes, multipart bodies, content encodings and duplicate
  content type or display headers.
- The receiver must cap the incoming stream at 64 MiB even without a
  declared length. Each decoded subtitle has a 16 MiB limit. The package
  reader validates both subtitle formats, fingerprints, comparison settings
  and discussion identities. WebVTT requires UTF-8. A leading UTF-8 BOM
  on the JSON is accepted. Use standard JSON whitespace, named objects and
  string enum values. Omit absent optional fields. A saved HTML report is
  never an upload, even when the offline importer can extract a valid package from it.
- Optionally supply one `VSF-Review-Display` header with up to 512 bytes
  of printable ASCII JSON. Omission uses the defaults below. Reject unknown
  or duplicate fields, null values and out-of-range or mistyped values.

```json
{"include_unchanged":false,"line_limit":42,"offset_minutes":0}
```

| Display choice | Meaning |
| --- | --- |
| `include_unchanged` | Boolean. Unchanged cues with discussion keep that discussion even when other unchanged rows are hidden. |
| `line_limit` | Integer 1–10,000. Highlight longer lines. The default is 42 characters. |
| `offset_minutes` | Integer −840 to 840 east of UTC for export and discussion dates. This does not shift cues or alter expiry. |

These choices are outside the package. The desktop can supply its active
line limit and date offset without transmitting the quality profile.
Scene markers, attached translation references, memory links, local folders,
media, review filters and drafts stay local. Do not include them in the
header or body. The package itself conveys the complete comparison options.
A display filter cannot redact discussion, author names or visible text.

## Rendering and retention

Both modes return the same readable report to the publication layer. Its
HTML includes escaped text, filters, timing, rendering notices, discussion
and print styles. It contains no embedded review block. The 64 MiB report
limit applies to the complete UTF-8 output. Do not publish a partial page.

- **HTML only** drops the input and returns no package. Never store, spool,
  log or cache the upload. The rendered HTML still discloses visible text.
- **Full review** also returns a separate validated package, limited to
  64 MiB. The service serializes it with sanitized filenames and sorted
  discussions. JSON whitespace and ordering may change. Both subtitle byte
  sequences and fingerprints remain intact. Only the full mode supports
  subsequent downloads and reopening.

The worker takes ownership of the upload. Errors and cancellation drop its
buffers. This is ordinary memory reclamation, with no secure erasure claim.
The worker checks cancellation during comparison, anchoring, discussion and
row generation and checks size between rows and on the complete page. Size
limits concern accepted data and output. They do not bound peak process
memory. Parsing, individual rows and serialization can run between checks.
Before operating a service, isolate workers with external time, memory and
concurrency limits. Disable request buffering to disk and content logging.

## Publication response

The following response contract applies once private publication is connected.
Only after the final HTML object is available, return `201 Created` with
`Content-Type: application/json` and `Cache-Control: no-store`. For example,
a seven-day full review might return this synthetic response.

```json
{"version":1,"url":"https://reviews.example.invalid/7d/4b8cb0eb126fa67803205db48392a03f","expires_at_ms":1893456000000}
```

The URL uses the configured HTTPS origin, the exact lifetime segment and a
fresh 128-bit random ID in 32 lowercase hexadecimal digits. The link is
private to its holders. Never use a filename or a client-selected ID.
Expiry is an absolute Unix timestamp in milliseconds, set by the server at
publication using 86,400,000 milliseconds per day. All routes must refuse
content at and after that instant. The submitted export timestamp has no
authority over the link. A lost response leaves the outcome uncertain.
Do not retry an upload silently.

Failures use a stable code, for example `{"version":1,"error":"invalid_package"}`.
Never echo submitted bytes, parser details, filenames or links.

| HTTP status | Code | Next step |
| --- | --- | --- |
| 400 | `invalid_display` | Correct or omit the display header. |
| 404 | `invalid_route` | Check the version, lifetime and mode. |
| 413 | `package_too_large`, `report_too_large` | Reduce the review or omit unchanged rows for a large report. |
| 415 | `unsupported_media_type` | Send the standalone JSON package with the specified media type. |
| 422 | `invalid_package`, `comparison_failed` | Validate both files and the review locally. Export a fresh supported package. |
| 503 | `cancelled` | Rendering stopped before publication. Retry explicitly if still needed. |

Run `cargo test --locked -p vsf-review-service` for the in-memory contract,
including comparisons against the readable offline report. For a larger
synthetic input and the real report size limit, run
`cargo test --release --locked -p vsf-review-service large_shared_reports -- --ignored --nocapture`.

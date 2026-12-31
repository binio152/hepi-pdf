# Hepi PDF 1.0.1 — secure export progress and adaptive stages
- Before a raster page is complete, the progress view shows an indeterminate meter and the real preparation/checking status, not an estimated percentage.
- After each completed raster page, the first meter advances; a separate durable counter advances only after the entire range is saved and verified. Pause or error displays only verified pages. Source hashes, security review, exact-plan checks, OPFS persistence and raster validation remain in force.
- Normal export/restore automatically stages large, dense and mixed-edit PDF jobs. Removed the normal manual per-stage review/start buttons; a changed prior plan fails closed and requires restoring the exact mask plan or explicitly clearing the old checkpoint and exporting again.
- Conservative planning targets a mobile device with 4 GB and a PC with 8 GB, considering total source bytes, bytes/page, and mixed edits. Mobile part sizes 1/2/5/10, PC 2/5/10/20/25, with existing per-part and merge limits and backward-compatible 5/10/20/25/50 stage manifests. A browser memory hint is not actual free RAM. These are estimates, not guarantees for physical devices or arbitrary PDFs.
- If final output exceeds the existing merge budget (30 MiB constrained / 80 MiB normal), individual verified stages remain available for download; the app does not attempt a large in-memory merge.

## Focused verification (Dot cloud only)
- TypeScript + Vite production build passed.
- 6 progress and automatic-stage tests passed. 8 selected secure-job tests passed (identity, fail-closed, persistence, quota, stale, preflight). Large stress fixtures were not rerun.
- Real browser smoke at mobile 390×844, touch and deviceMemory=4 emulated: one synthetic 11-page PDF, manual cover and one export from the visible mobile UI. It automatically staged 10+1 pages. Captured UI transitions from indeterminate preparation to rendered 1/11, 2/11 … 10/11 while verified remained 0/11; after saving part 1, verified became 10/11. Final 11/11 verified, two stages merged, file downloaded. Verified all 11 pages and zero extracted text; no page errors or horizontal overflow. No manual stage button. The earlier independent 300-page V1.0.0 QA is not repeated.
- Android 4 GB physical performance and every scan type are not verified. No change to source upload ceiling or original-byte handling.

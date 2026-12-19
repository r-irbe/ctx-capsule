# EGM Contract: src/devtools

Playwright-based TUI screencast and inline terminal graphics audit harness.

## Interface

- `[tui_playwright_harness.ts:runComprehensiveTuiScreencastAndAudit]`: Captures TUI frames (`TuiRecordedFrame`), runs inline graphics checks (`[tui_playwright_harness.ts:auditPiTuiInlineGraphics]`), and produces `TuiPlaywrightAuditReport` (`RunTuiScreencastOptions`, `TuiPlaywrightPage`, `TuiInlineGraphicsAuditEntry`).

## Invariants

- **Safe HTML/ANSI rendering**: Escapes HTML (`escapeHtml`) and strips ANSI sequences (`stripAnsiCodes`) when generating audit report artifacts.

## Side Effects

- Writes recorded screencast frames and HTML/JSON audit reports to configured output paths via `writeTextFileSafe`.

## Verification

```sh
npm run typecheck
```

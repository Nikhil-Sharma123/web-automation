const fs   = require('fs');
const path = require('path');

// A failed step whose name matches one of these is treated as blocking the
// whole flow (auth/session gates) rather than a single broken feature —
// weighted as CRITICAL in the health score. Kept identical to the pattern
// used by ui-passfail-reporter.js so the console and HTML reports agree.
const CRITICAL_NAME_PATTERN = /login|auth|\bsession\b/i;

// Fixed status palette (not themed, never reused for series/identity) —
// validated for CVD-safe adjacent separation and ink contrast on a light
// surface. "warning" and "serious" are sub-3:1 as text on white by design,
// so they're only ever used on an icon/stroke/fill, paired with a label in
// normal ink — never as the color of the label text itself.
const STATUS = {
    good:     '#0ca30c',
    warning:  '#fab219',
    serious:  '#ec835a',
    critical: '#d03b3b',
};
const INK = { primary: '#0b0b0b', secondary: '#52514e', muted: '#898781' };
// Sequential blue ramp (one hue, light→dark) — used for the per-module
// duration meter: step 450 as the fill, step 100 as the unfilled track.
const SEQ_BLUE = { fill: '#2a78d6', track: '#cde2fb' };

function hexToRgba(hex, alpha) {
    const h = hex.replace('#', '');
    const r = parseInt(h.substring(0, 2), 16);
    const g = parseInt(h.substring(2, 4), 16);
    const b = parseInt(h.substring(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Styled after the reference "Mondofi Platform — Full QA Test Report" PDF:
// gradient header banner with meta chips, an executive-summary card with a
// health score, a module status overview list, and a prioritized findings
// list with severity badges — rather than the earlier dashboard/sidebar layout.
class UiHtmlReporter {
    constructor(options = {}) {
        this.outputFileOverride = options.outputFile; // optional fixed filename (pins every test to the same file)
        this.envUrl    = process.env.BASE_URL || '';
        this.testCredential = process.env.EMAIL || process.env.CARSHARE_EMAIL || process.env.USER_NAME || '';
    }

    // Writes a report the instant each test finishes, keyed by that test's own
    // suite/steps — so running the whole tests/ folder produces one report per
    // spec file instead of a single report merging every suite together.
    onTestEnd(test, result) {
        // This reporter is registered top-level, so Playwright calls it for every
        // project's tests — including api-tests, which has its own dedicated reporter
        // and a many-tests-per-describe shape that doesn't fit this one-test-per-report
        // model. Only handle specs that live alongside this file (tests/*.spec.js).
        const specDir = path.dirname(test.location?.file || '');
        if (specDir !== __dirname) return;

        const modules = [];

        // Walk the full step tree and collect every top-level test.step() as a "module" —
        // don't recurse into a step's own children so nested assertions stay out of the table.
        const collect = (steps) => {
            for (const s of steps || []) {
                if (s.category === 'test.step') {
                    const st = s.status || (s.error ? 'failed' : 'passed');
                    modules.push({
                        name:   s.title || 'Step',
                        status: st === 'passed' ? 'PASS' : st === 'skipped' ? 'SKIP' : 'FAIL',
                        dur:    s.duration || 0,
                        error:  s.error
                            ? String(s.error.message || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').split('\n')[0].trim()
                            : '',
                    });
                } else {
                    collect(s.steps || []);
                }
            }
        };
        collect(result.steps || []);

        // A non-critical test.step() can swallow its own error internally (logged to
        // a script's own results array, not rethrown) so Playwright sees it as
        // "passed" — the failure only surfaces as a final throw after all steps
        // finished, failing the overall test despite every individual step reporting
        // green. Without this, that failure would silently vanish from the report.
        if (result.status === 'failed' || result.status === 'timedOut') {
            const anyStepFailed = modules.some(m => m.status === 'FAIL');
            if (!anyStepFailed) {
                modules.push({
                    name:   `${test.title}  (overall test result)`,
                    status: 'FAIL',
                    dur:    result.duration || 0,
                    error:  result.error
                        ? String(result.error.message || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').split('\n')[0].trim()
                        : '',
                });
            }
        }

        if (modules.length === 0) return; // not a step-based UI test — nothing to report

        const suiteName = test.parent?.title || this._titleFromFile(test.location?.file) || 'UI Test';
        this._write({
            suiteName,
            testTitle: test.title,
            modules,
            startTime: result.startTime,
            durationMs: result.duration,
        });
    }

    // ─── Helpers ──────────────────────────────────────────────────────────────

    _titleFromFile(file) {
        if (!file) return '';
        return path.basename(file).replace(/\.spec\.js$/i, '');
    }

    _slug(str) {
        return String(str || 'ui')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'ui';
    }

    _fmtMs(ms) {
        if (!ms || ms < 0) return '0ms';
        if (ms < 1000) return `${ms}ms`;
        const s = (ms / 1000).toFixed(2);
        return `${s}s`;
    }

    _fmtDuration(ms) {
        if (!ms || ms < 0) return '0s';
        const s = Math.floor(ms / 1000);
        const m = Math.floor(s / 60);
        return m > 0 ? `${m}m ${s % 60}s` : `${s}s`;
    }

    _e(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // Status never rides on color alone — every pill/badge pairs this icon
    // with a text label. Thin (2.5px) stroke, currentColor so one draw call
    // works for any status color it's placed inside.
    _statusIcon(status) {
        if (status === 'PASS') {
            return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
        }
        if (status === 'FAIL') {
            return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
        }
        return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 12h6"/></svg>`;
    }

    _write({ suiteName, testTitle, modules, startTime, durationMs }) {
        const total   = modules.length;
        const passed  = modules.filter(m => m.status === 'PASS').length;
        const failedMods = modules.filter(m => m.status === 'FAIL');
        const skipped = modules.filter(m => m.status === 'SKIP').length;
        const rate    = total > 0 ? ((passed / total) * 100) : 0;

        const critical = failedMods.filter(m => CRITICAL_NAME_PATTERN.test(m.name));
        const high     = failedMods.filter(m => !CRITICAL_NAME_PATTERN.test(m.name));
        const healthScore = Math.max(0, Math.min(100,
            Math.round(rate) - critical.length * 15 - high.length * 5
        ));

        const elapsed = this._fmtDuration(durationMs);
        const now     = startTime ? new Date(startTime) : new Date();
        const dateStr = now.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: '2-digit' });
        const weekday = now.toLocaleDateString('en-US', { weekday: 'long' });
        const genStr  = now.toLocaleString('en-US', { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });

        const outputFile = path.resolve(
            process.cwd(),
            this.outputFileOverride || `${this._slug(suiteName)}-report.html`
        );

        const maxDur = Math.max(1, ...modules.map(m => m.dur || 0));

        const html = this._buildHtml({
            suiteName, testTitle, modules, total, passed, failedMods, skipped, rate, healthScore,
            critical, high, elapsed, dateStr, weekday, genStr, maxDur,
        });

        fs.writeFileSync(outputFile, html, 'utf8');
        console.log(`\n\x1b[36m📊 ${suiteName} Report → ${outputFile}\x1b[0m`);
    }

    // ─── HTML ─────────────────────────────────────────────────────────────────

    _buildHtml({ suiteName: rawSuiteName, testTitle, modules, total, passed, failedMods, skipped,
                 rate, healthScore, critical, high, elapsed, dateStr, weekday, genStr, maxDur }) {
        const suiteName = this._e(rawSuiteName || 'UI Test');
        const scoreColor = healthScore >= 90 ? STATUS.good : healthScore >= 70 ? STATUS.warning : STATUS.critical;

        // SVG ring: 2π·40 ≈ 251.33 circumference, dash-offset carries the score.
        const RING_R = 40, RING_C = 2 * Math.PI * RING_R;
        const ringOffset = RING_C * (1 - healthScore / 100);

        // Stacked run meter (pass/fail/skip as % of total) — a 2px surface
        // gap between segments (never a border) is what separates them.
        const passPct = total ? (passed / total) * 100 : 0;
        const failPct = total ? (failedMods.length / total) * 100 : 0;
        const skipPct = total ? (skipped / total) * 100 : 0;

        const allPassed = failedMods.length === 0;
        const ribbonColor = allPassed ? STATUS.good : STATUS.critical;
        const ribbonText  = allPassed ? 'All Passed' : `${failedMods.length} Failure${failedMods.length === 1 ? '' : 's'}`;
        const ribbonIcon  = this._statusIcon(allPassed ? 'PASS' : 'FAIL');

        const summaryText = failedMods.length === 0
            ? `All ${total} modules in this suite passed. No failures detected in this run.`
            : `${passed} of ${total} modules passed. ${critical.length ? `${critical.length} critical (auth/session-blocking) ` : ''}` +
              `${critical.length && high.length ? 'and ' : ''}${high.length ? `${high.length} high-severity module failure(s) ` : ''}` +
              `were found in this run${skipped ? `, and ${skipped} module(s) were skipped as a result` : ''}.`;

        const statusPill = (status) => {
            const cls = status === 'PASS' ? 'pill-pass' : status === 'FAIL' ? 'pill-fail' : 'pill-skip';
            return `<span class="pill ${cls}">${this._statusIcon(status)}${status}</span>`;
        };

        const moduleRows = modules.map((m, i) => {
            const durPct = Math.max(4, Math.round(((m.dur || 0) / maxDur) * 100));
            return `
            <div class="mod-row ${i % 2 === 0 ? 're' : 'ro'}">
                <div class="mod-info">
                    <div class="mod-name">${this._e(m.name)}</div>
                    ${m.error ? `<div class="mod-sub">${this._e(m.error.slice(0, 140))}${m.error.length > 140 ? '…' : ''}</div>` : ''}
                    <div class="mod-meter"><div class="mod-meter-fill" style="width:${durPct}%"></div></div>
                </div>
                <div class="mod-dur">${this._fmtMs(m.dur)}</div>
                ${statusPill(m.status)}
            </div>`;
        }).join('');

        const ranked = [...critical, ...high];
        const findingCards = ranked.length === 0
            ? `<div class="no-find">${this._statusIcon('PASS')}<span>No findings — every module passed</span></div>`
            : ranked.map((m, i) => {
                const isCritical = CRITICAL_NAME_PATTERN.test(m.name);
                const sevLabel = isCritical ? 'CRITICAL' : 'HIGH';
                const sevClass = isCritical ? 'sev-critical' : 'sev-high';
                const barClass = isCritical ? 'bar-critical' : 'bar-high';
                return `
                <div class="finding ${barClass}">
                    <div class="finding-hdr">
                        <span class="finding-id">F-${String(i + 1).padStart(3, '0')}</span>
                        <span class="finding-title">${this._e(m.name)}</span>
                        <span class="sev-badge ${sevClass}">${this._statusIcon('FAIL')}${sevLabel}</span>
                    </div>
                    ${m.error ? `<div class="finding-body">${this._e(m.error)}</div>` : ''}
                    <div class="finding-loc">↗ ${this._e(rawSuiteName || 'Suite')} › ${this._e(m.name)}</div>
                </div>`;
            }).join('');

        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${suiteName} QA Test Report</title>
<style>
:root{
  --good:${STATUS.good}; --warning:${STATUS.warning}; --serious:${STATUS.serious}; --critical:${STATUS.critical};
  --ink-primary:${INK.primary}; --ink-secondary:${INK.secondary}; --ink-muted:${INK.muted};
  --seq-fill:${SEQ_BLUE.fill}; --seq-track:${SEQ_BLUE.track};
}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',system-ui,-apple-system,sans-serif;background:#eef1f6;color:var(--ink-primary);padding:36px 0}
.wrap{max-width:940px;margin:0 auto;padding:0 20px;animation:fadeIn .4s ease-out}
@keyframes fadeIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
svg{display:block}

.header{background:linear-gradient(135deg,#7f1d1d,#b91c1c);border-radius:16px;padding:28px 32px;color:#fff;margin-bottom:22px;box-shadow:0 8px 24px rgba(127,29,29,.25)}
.header-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.header h1{font-size:25px;font-weight:800;letter-spacing:-.2px;margin-bottom:4px}
.header .sub{font-size:13px;opacity:.85;margin-bottom:18px}
.ribbon{display:flex;align-items:center;gap:6px;background:#fff;color:${ribbonColor};font-size:12px;font-weight:800;padding:7px 14px;border-radius:20px;flex-shrink:0;white-space:nowrap}

.run-meter{display:flex;gap:2px;height:8px;border-radius:5px;overflow:hidden;background:rgba(255,255,255,.18);margin-bottom:18px}
.run-meter-seg{height:100%}
.run-meter-seg.pass{background:var(--good)}
.run-meter-seg.fail{background:var(--critical)}
.run-meter-seg.skip{background:rgba(255,255,255,.55)}

.chips{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.chip{background:rgba(255,255,255,.14);border-radius:10px;padding:10px 14px}
.chip-lbl{font-size:9px;text-transform:uppercase;letter-spacing:.8px;opacity:.75;margin-bottom:4px}
.chip-val{font-size:14px;font-weight:700}
.chip-sub{font-size:11px;opacity:.8;margin-top:1px}

.card{background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:22px 26px;margin-bottom:22px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.exec{display:flex;gap:26px;align-items:center}
.score-ring{flex-shrink:0}
.score-num{font-size:22px;font-weight:800;font-variant-numeric:normal}
.score-den{font-size:9px;fill:var(--ink-muted)}
.exec-body h2{font-size:15px;font-weight:700;margin-bottom:6px;display:flex;align-items:center;gap:8px}
.exec-body h2::before{content:'';width:4px;height:15px;background:${scoreColor};border-radius:2px;display:inline-block}
.exec-body p{font-size:13px;color:var(--ink-secondary);line-height:1.6;margin-bottom:12px}
.pills-row{display:flex;flex-wrap:wrap;gap:8px}
.badge{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;padding:5px 12px;border-radius:14px}
.b-critical{background:${hexToRgba(STATUS.critical, .12)};color:#9a1f1f}
.b-high{background:${hexToRgba(STATUS.serious, .16)};color:#9a3b1f}
.b-pass{background:${hexToRgba(STATUS.good, .12)};color:#0a7d0a}

.sec-title{font-size:14px;font-weight:700;margin:0 0 12px 4px;text-transform:uppercase;letter-spacing:.5px;color:var(--ink-secondary);display:flex;align-items:center;gap:8px}
.sec-title::before{content:'';width:4px;height:4px;border-radius:50%;background:var(--ink-muted)}

.mod-list{background:#fff;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden;margin-bottom:22px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.mod-row{display:flex;align-items:center;gap:16px;padding:13px 22px;transition:background .15s}
.mod-row.re{background:#fff}
.mod-row.ro{background:#fafbfc}
.mod-row:hover{background:#f1f5f9}
.mod-info{flex:1;min-width:0}
.mod-name{font-size:13px;font-weight:600;color:var(--ink-primary)}
.mod-sub{font-size:11px;color:var(--ink-muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mod-meter{height:3px;border-radius:2px;background:var(--seq-track);margin-top:6px;width:100%;max-width:220px}
.mod-meter-fill{height:100%;border-radius:2px;background:var(--seq-fill)}
.mod-dur{font-size:11px;color:var(--ink-muted);font-family:Consolas,monospace;flex-shrink:0;width:56px;text-align:right;font-variant-numeric:tabular-nums}
.pill{display:inline-flex;align-items:center;gap:5px;font-size:10px;font-weight:700;padding:5px 12px;border-radius:12px;flex-shrink:0;justify-content:center;min-width:64px}
.pill-pass{background:${hexToRgba(STATUS.good, .12)};color:#0a7d0a}
.pill-fail{background:${hexToRgba(STATUS.critical, .12)};color:#9a1f1f}
.pill-skip{background:#f1f5f9;color:var(--ink-secondary)}

.finding{background:#fff;border:1px solid #e5e7eb;border-left:4px solid #cbd5e1;border-radius:10px;padding:15px 20px;margin-bottom:12px;transition:box-shadow .15s}
.finding:hover{box-shadow:0 4px 14px rgba(15,23,42,.08)}
.finding.bar-critical{border-left-color:var(--critical)}
.finding.bar-high{border-left-color:var(--serious)}
.finding-hdr{display:flex;align-items:center;gap:10px;margin-bottom:6px}
.finding-id{font-size:12px;font-weight:700;color:var(--ink-muted)}
.finding-title{font-size:13px;font-weight:700;color:var(--ink-primary);flex:1}
.sev-badge{display:inline-flex;align-items:center;gap:5px;font-size:9px;font-weight:800;padding:4px 10px;border-radius:10px;letter-spacing:.4px}
.sev-critical{background:${hexToRgba(STATUS.critical, .12)};color:#9a1f1f}
.sev-high{background:${hexToRgba(STATUS.serious, .16)};color:#9a3b1f}
.finding-body{font-size:12px;color:var(--ink-secondary);font-family:Consolas,monospace;margin-bottom:6px;word-break:break-word;background:#f8fafc;padding:8px 10px;border-radius:6px}
.finding-loc{font-size:11px;color:var(--ink-muted)}
.no-find{display:flex;align-items:center;justify-content:center;gap:8px;text-align:center;font-size:13px;color:#0a7d0a;font-weight:600;padding:28px 0;background:#fff;border:1px solid #e5e7eb;border-radius:14px}

.footer{text-align:center;font-size:11px;color:var(--ink-muted);padding:18px 0}
</style>
</head>
<body>
<div class="wrap">

  <div class="header">
    <div class="header-top">
      <div>
        <h1>${suiteName} — QA Test Report</h1>
        <div class="sub">${this._e(testTitle || '')}</div>
      </div>
      <div class="ribbon">${ribbonIcon}${ribbonText}</div>
    </div>
    <div class="run-meter" title="${passed} passed · ${failedMods.length} failed · ${skipped} skipped">
      <div class="run-meter-seg pass" style="width:${passPct}%"></div>
      <div class="run-meter-seg fail" style="width:${failPct}%"></div>
      <div class="run-meter-seg skip" style="width:${skipPct}%"></div>
    </div>
    <div class="chips">
      <div class="chip">
        <div class="chip-lbl">Test Date</div>
        <div class="chip-val">${dateStr}</div>
        <div class="chip-sub">${weekday}</div>
      </div>
      <div class="chip">
        <div class="chip-lbl">Platform URL</div>
        <div class="chip-val">${this._e(this.envUrl || 'app.mondofi.co')}</div>
        <div class="chip-sub">Staging environment</div>
      </div>
      <div class="chip">
        <div class="chip-lbl">Test Credential</div>
        <div class="chip-val">${this._e(this.testCredential || '—')}</div>
      </div>
      <div class="chip">
        <div class="chip-lbl">Health Score</div>
        <div class="chip-val">${healthScore} / 100</div>
        <div class="chip-sub">${failedMods.length} failure(s) · ${skipped} skipped</div>
      </div>
    </div>
  </div>

  <div class="card exec">
    <svg class="score-ring" width="100" height="100" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="${RING_R}" fill="none" stroke="#e5e7eb" stroke-width="9"/>
      <circle cx="50" cy="50" r="${RING_R}" fill="none" stroke="${scoreColor}" stroke-width="9"
        stroke-linecap="round" stroke-dasharray="${RING_C}" stroke-dashoffset="${ringOffset}"
        transform="rotate(-90 50 50)"/>
      <text x="50" y="47" text-anchor="middle" class="score-num" fill="var(--ink-primary)">${healthScore}</text>
      <text x="50" y="63" text-anchor="middle" class="score-den">/100</text>
    </svg>
    <div class="exec-body">
      <h2>Executive Summary</h2>
      <p>${summaryText}</p>
      <div class="pills-row">
        <span class="badge b-critical">${this._statusIcon(critical.length ? 'FAIL' : 'PASS')}${critical.length} Critical</span>
        <span class="badge b-high">${this._statusIcon(high.length ? 'FAIL' : 'PASS')}${high.length} High</span>
        <span class="badge b-pass">${this._statusIcon('PASS')}${passed} Passed</span>
      </div>
    </div>
  </div>

  <div class="sec-title">Module Status Overview</div>
  <div class="mod-list">
    ${moduleRows}
  </div>

  <div class="sec-title">All Findings — Prioritized</div>
  <div>
    ${findingCards}
  </div>

  <div class="footer">${suiteName} QA Report · Generated ${genStr} · ${total} Modules · ✓ ${passed} Passed · ✗ ${failedMods.length} Failed · ⚠ ${skipped} Skipped</div>

</div>
</body>
</html>`;
    }
}

module.exports = UiHtmlReporter;

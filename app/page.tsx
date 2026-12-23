"use client";

import { useEffect, useRef, useState } from "react";

interface Repo {
  githubId: number;
  name: string;
  fullName: string;
  ownerLogin: string;
  private: boolean;
  updatedAt: string;
}

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

interface ScanResult {
  scanId?: string | null;
  ml?: { level: "LOW" | "MEDIUM" | "HIGH"; score: number; observed?: { repos: number; failed: number } | null } | null;
  riskScore: number;
  scannedFiles: number;
  appRoot?: string;
  branch?: string;
  commitSha?: string;
  totalCodeFiles?: number;
  partial?: boolean;
  issuesFound: number;
  findings: Finding[];
}

const SEVERITY_STYLES: Record<Finding["severity"], string> = {
  HIGH: "bg-[#FBE1DC] text-[#C0392B]",
  MEDIUM: "bg-[#FCEBD3] text-[#B4700E]",
  LOW: "bg-[#E1F0E7] text-[#2E7D5B]",
};


const VERDICT_STYLE: Record<Finding["severity"], { badge: string; text: string }> = {
  HIGH: { badge: "bg-[#FBE1DC] text-[#C0392B] border-[#F5C6C0]", text: "text-[#C0392B]" },
  MEDIUM: { badge: "bg-[#FCEBD3] text-[#B4700E] border-[#F5DDB0]", text: "text-[#B4700E]" },
  LOW: { badge: "bg-[#E1F0E7] text-[#2E7D5B] border-[#C4E3D2]", text: "text-[#2E7D5B]" },
};

// One verdict per scan: the ML model's level, or, when the ML service is unavailable, the most
// severe finding. The rule-based score is shown beside it for comparison, not as a second verdict.
function VerdictCard({ result }: { result: ScanResult }) {
  const worst: Finding["severity"] = result.findings.some((f) => f.severity === "HIGH")
    ? "HIGH"
    : result.findings.some((f) => f.severity === "MEDIUM")
    ? "MEDIUM"
    : "LOW";
  const level = result.ml?.level ?? worst;
  const o = result.ml?.observed;
  return (
    <div className="bg-white border border-[#E7ECE9] rounded-xl p-5 sm:w-64 shrink-0">
      <div className="text-xs text-[#5E7A70] mb-2">Deployment risk</div>
      <span className={`inline-block text-sm font-extrabold tracking-wide px-3 py-1 rounded-lg border ${VERDICT_STYLE[level].badge}`}>
        {level} RISK
      </span>
      <p className="text-xs text-[#5E7A70] mt-3 leading-relaxed">
        {result.ml
          ? o && o.repos > 0
            ? `ML model. In testing, ${o.failed} of ${o.repos} repo${o.repos === 1 ? "" : "s"} at this level failed to deploy.`
            : "From the ML model."
          : "From the most severe finding (the ML service did not respond)."}
      </p>
      <p className="text-xs text-[#9AA6A0] mt-2">Rule score {result.riskScore}/100</p>
    </div>
  );
}

// Renders explanation text: ```fenced``` blocks as code blocks, `backticks` as inline code.
function RichText({ text }: { text: string }) {
  const parts = text.split(/```(?:[a-zA-Z0-9]+)?\n?([\s\S]*?)```/g);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <pre key={i} className="my-2 bg-[#F4F6F5] border border-[#E7ECE9] rounded-lg px-3 py-2 text-xs font-mono overflow-x-auto whitespace-pre">
            {part.replace(/\n$/, "")}
          </pre>
        ) : (
          <span key={i}>
            {part.split(/`([^`\n]+)`/g).map((t, j) =>
              j % 2 === 1 ? (
                <code key={j} className="bg-[#F4F6F5] rounded px-1 py-0.5 text-[0.85em] font-mono break-words">{t}</code>
              ) : (
                <span key={j}>{t}</span>
              )
            )}
          </span>
        )
      )}
    </>
  );
}

function FindingRow({ f }: { f: Finding }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<{ explanation: string; fix: string; source?: "model" | "taxonomy" } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function toggle() {
    setOpen(!open);
    if (open || info || loading) return;
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(f),
      });
      const data = await res.json();
      if (!res.ok) setErr(data.error || "Could not get an explanation.");
      else setInfo(data);
    } catch {
      setErr("Could not reach the explanation service.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="border-b border-[#F2F4F3] last:border-b-0 text-sm">
      <button onClick={toggle} aria-expanded={open} className="w-full flex items-start gap-3 px-5 py-3.5 text-left hover:bg-[#F8FAF9]">
        <span className={`w-[66px] shrink-0 text-center text-[10px] font-bold py-1 mt-0.5 rounded ${SEVERITY_STYLES[f.severity]}`}>
          {f.severity}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block font-semibold break-words">{f.title}</span>
          <span className="block mt-0.5 text-xs text-[#7A8B84] break-all">
            <span className="font-mono">{f.filePath}{f.lineNumber ? `:${f.lineNumber}` : ""}</span>
            <span className="text-[#B5BFBA]"> · </span>
            <span>{f.patternId}</span>
          </span>
        </span>
        <span className="text-[#0B4F3E] text-xs font-semibold shrink-0 mt-0.5 whitespace-nowrap">{open ? "Hide" : "Explain & fix"}</span>
      </button>
      {open && (
        <div className="px-5 pb-4 sm:pl-[98px] space-y-3 leading-relaxed">
          {loading && <p className="text-[#5E7A70]">Writing an explanation…</p>}
          {err && <p className="text-[#C0392B]">{err}</p>}
          {info && (
            <>
              <div><span className="font-bold">Why it fails: </span><RichText text={info.explanation} /></div>
              <div><span className="font-bold">Fix: </span><RichText text={info.fix} /></div>
              {info.source === "taxonomy" && (
                <p className="text-xs text-[#9AA6A0]">Standard explanation for this pattern (the AI explainer is unavailable right now).</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface Metrics {
  threshold?: number;
  failLevel?: string;
  total: number;
  correct: number;
  accuracy: number | null;
  precision: number | null;
  recall: number | null;
}
interface Accuracy {
  recorded: number;
  ml: Metrics;
  rules: Metrics;
}

function pct(v: number | null) {
  return v == null ? "—" : `${Math.round(v * 100)}%`;
}

// Dashboard-level panel: how well predictions matched real deployments. Loads on its own,
// so it is there after a page refresh, and reloads whenever `refreshKey` changes.
function AccuracyPanel({ refreshKey }: { refreshKey: number }) {
  const [acc, setAcc] = useState<Accuracy | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/outcomes/accuracy")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Accuracy) => { if (!cancelled) { setAcc(d); setErr(false); } })
      .catch(() => { if (!cancelled) setErr(true); });
    return () => { cancelled = true; };
  }, [refreshKey]);

  const ml = acc?.ml;
  return (
    <div className="bg-white border border-[#E7ECE9] rounded-xl px-5 py-4 mb-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h2 className="text-sm font-bold">ML prediction accuracy</h2>
        {ml && (
          <span className="text-xs text-[#5E7A70]">
            Counts a {ml.failLevel ?? "HIGH"} risk level as a predicted failure
          </span>
        )}
      </div>
      {err && <p className="text-sm text-[#C0392B]">Could not load accuracy figures.</p>}
      {!acc && !err && <p className="text-sm text-[#5E7A70]">Loading…</p>}
      {acc && ml && (
        <>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <div className="text-2xl font-extrabold">{ml.total}</div>
              <div className="text-xs text-[#5E7A70]">Recorded outcomes</div>
            </div>
            <div>
              <div className="text-2xl font-extrabold">{pct(ml.accuracy)}</div>
              <div className="text-xs text-[#5E7A70]">Accuracy</div>
            </div>
            <div>
              <div className="text-2xl font-extrabold">{pct(ml.precision)}</div>
              <div className="text-xs text-[#5E7A70]">Precision</div>
            </div>
          </div>
          <p className="text-xs text-[#5E7A70] mt-3">
            {ml.total === 0
              ? "No outcomes yet. Scan a repo, deploy it, then record what happened."
              : ml.precision == null
              ? "Precision appears once the model has predicted at least one failure."
              : `${ml.correct} of ${ml.total} predictions correct.`}
            {acc.rules.total > 0 && ` Rule-based risk score for comparison: ${pct(acc.rules.accuracy)} accuracy over ${acc.rules.total}.`}
            {acc.recorded > ml.total && ` ${acc.recorded - ml.total} outcome${acc.recorded - ml.total === 1 ? " had no ML prediction and is" : "s had no ML prediction and are"} not counted.`}
          </p>
        </>
      )}
    </div>
  );
}

function OutcomePanel({ scanId, onSaved }: { scanId: string; onSaved: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recorded, setRecorded] = useState<"SUCCESS" | "FAILED" | null>(null);

  async function record(result: "SUCCESS" | "FAILED") {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/outcome", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanId, result }),
      });
      const data = await res.json();
      if (!res.ok) setMsg(data.error || "Could not save the outcome.");
      else {
        const correct = data.outcome.mlPredictionCorrect;
        setRecorded(result);
        setMsg(
          correct == null
            ? "Saved. This scan had no ML prediction, so it is not counted in ML accuracy."
            : correct
            ? "Saved. The ML prediction was correct."
            : "Saved. The ML prediction was wrong."
        );
        onSaved();
      }
    } catch {
      setMsg("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bg-white border border-[#E7ECE9] rounded-xl px-5 py-4 text-sm space-y-2">
      <h2 className="font-bold">After you deploy: what happened?</h2>
      <p className="text-xs text-[#5E7A70]">Record the real result so Preflight can measure how accurate it is.</p>
      <div className="flex flex-wrap gap-2">
        {(["SUCCESS", "FAILED"] as const).map((r) => (
          <button
            key={r}
            disabled={busy || recorded === r}
            onClick={() => record(r)}
            className={`px-3 py-1.5 rounded font-semibold disabled:cursor-default ${
              r === "SUCCESS" ? "bg-[#E1F0E7] text-[#2E7D5B]" : "bg-[#FBE1DC] text-[#C0392B]"
            } ${recorded && recorded !== r ? "opacity-50" : ""} ${recorded === r ? "ring-2 ring-offset-1 ring-current" : ""}`}
          >
            {recorded === r ? "✓ " : ""}
            {r === "SUCCESS" ? "Deploy succeeded" : "Deploy failed"}
          </button>
        ))}
      </div>
      {msg && <p className="text-[#5E7A70]">{msg}{recorded && " Clicked the wrong one? Press the other button to change it."}</p>}
    </div>
  );
}

export default function Home() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);

  const [selected, setSelected] = useState<Repo | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [accKey, setAccKey] = useState(0);
  // Branch picker: the selected repo's branches (default first) and the one being scanned.
  const [branches, setBranches] = useState<string[]>([]);
  const [branch, setBranch] = useState<string>("");
  const currentRepo = useRef<number | null>(null);
  const resultsRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    loadRepos();
  }, []);

  // On narrow screens the results sit below the repo list: bring them into view when a repo is picked.
  const selectedId = selected?.githubId;
  useEffect(() => {
    if (selectedId == null || !window.matchMedia("(max-width: 767px)").matches) return;
    const t = setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    return () => clearTimeout(t);
  }, [selectedId]);

  async function loadRepos() {
    setReposLoading(true);
    setReposError(null);
    try {
      const res = await fetch("/api/github/repos");
      if (res.status === 401) {
        setAuthed(false);
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setReposError(body.error || `Failed to load repositories (${res.status}).`);
        setAuthed(true);
        return;
      }
      const data = await res.json();
      setAuthed(true);
      setRepos(data.repos || []);
    } catch {
      setReposError("Could not reach Preflight. Check your connection and try again.");
    } finally {
      setReposLoading(false);
    }
  }

  // Picking a repo scans its default branch and loads its branches for the picker.
  function selectRepo(repo: Repo) {
    currentRepo.current = repo.githubId;
    setBranches([]);
    setBranch("");
    loadBranches(repo);
    runScan(repo);
  }

  async function loadBranches(repo: Repo) {
    try {
      const res = await fetch(`/api/github/branches?owner=${encodeURIComponent(repo.ownerLogin)}&repo=${encodeURIComponent(repo.name)}`);
      if (!res.ok || currentRepo.current !== repo.githubId) return;
      const data: { defaultBranch: string; branches: string[] } = await res.json();
      if (currentRepo.current !== repo.githubId) return;
      setBranches(data.branches);
      setBranch((b) => b || data.defaultBranch);
    } catch {
      // No picker: the scan still covers the default branch.
    }
  }

  async function runScan(repo: Repo, scanBranch?: string) {
    setSelected(repo);
    setScanning(true);
    setScanError(null);
    setResult(null);
    try {
      const res = await fetch("/api/github/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owner: repo.ownerLogin, repo: repo.name, githubId: repo.githubId, ...(scanBranch ? { branch: scanBranch } : {}) }),
      });
      if (res.status === 401) {
        setAuthed(false); // GitHub session expired: show the Connect screen again
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setScanError(data.error || `The scan failed (error ${res.status}). Try again.`);
        return;
      }
      if (currentRepo.current !== null && currentRepo.current !== repo.githubId) return; // another repo was picked meanwhile
      setResult(data as ScanResult);
      if (data.branch) setBranch(data.branch);
    } catch {
      setScanError("Could not reach Preflight. Check your connection and try again.");
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F6F5] text-[#0B2E24]">
      {/* Top bar */}
      <header className="h-16 bg-[#0B4F3E] flex items-center justify-between px-7">
        <div className="flex items-center gap-2.5 text-white font-bold text-lg">
          <span className="w-2.5 h-2.5 rounded-full bg-[#D85A30]" />
          Preflight
        </div>
        {authed && (
          <span className="text-[#CDE8DE] text-xs">
            Deployment risk, caught before you ship
          </span>
        )}
      </header>

      <main className="max-w-5xl mx-auto px-6 py-10">
        {authed === null && (
          <p className="text-sm text-[#5E7A70]">Checking GitHub connection…</p>
        )}

        {authed === false && (
          <div className="bg-white border border-[#E7ECE9] rounded-xl p-10 text-center max-w-md mx-auto mt-12">
            <h1 className="text-xl font-bold mb-2">Connect your GitHub account</h1>
            <p className="text-sm text-[#5E7A70] mb-6">
              Preflight scans your repositories for deployment-failure patterns
              before you ship — environment variables the build needs, out-of-date
              lockfiles, browser code that breaks prerendering, and more.
            </p>
            <a
              href="/api/auth/github"
              className="inline-block bg-[#D85A30] text-white text-sm font-semibold px-5 py-2.5 rounded-lg hover:bg-[#c04f28] transition-colors"
            >
              Connect GitHub
            </a>
          </div>
        )}

        {authed && <AccuracyPanel refreshKey={accKey} />}

        {authed && (
<div className="grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)] gap-6">            {/* Repo list */}
            <aside className="bg-white border border-[#E7ECE9] rounded-xl overflow-hidden h-fit max-h-[45vh] md:max-h-none overflow-y-auto">
              <div className="px-4 py-3 border-b border-[#EEF1EF] flex items-center justify-between">
                <h2 className="text-sm font-bold">Your repositories</h2>
                <button
                  onClick={loadRepos}
                  className="text-xs text-[#5E7A70] hover:text-[#0B2E24]"
                  title="Refresh"
                >
                  ↻
                </button>
              </div>
              {reposLoading && (
                <p className="px-4 py-4 text-xs text-[#5E7A70]">Loading…</p>
              )}
              {reposError && (
                <p className="px-4 py-4 text-xs text-[#C0392B]">{reposError}</p>
              )}
              <ul>
                {repos.map((r) => (
                  <li key={r.githubId}>
                    <button
                      onClick={() => selectRepo(r)}
                      className={`w-full text-left px-4 py-3 border-b border-[#F2F4F3] last:border-b-0 hover:bg-[#F4F6F5] transition-colors ${
                        selected?.githubId === r.githubId ? "bg-[#EAF5F0]" : ""
                      }`}
                    >
                      <div className="text-sm font-semibold truncate">{r.name}</div>
                      <div className="text-xs text-[#9AA6A0]">{r.ownerLogin}</div>
                    </button>
                  </li>
                ))}
              </ul>
              {!reposLoading && !reposError && repos.length === 0 && (
                <p className="px-4 py-4 text-xs text-[#5E7A70]">
                  No repositories found.
                </p>
              )}
            </aside>

            {/* Scan results */}
            <section ref={resultsRef} className={`min-w-0 scroll-mt-4 ${selected ? "min-h-[85vh] md:min-h-0" : ""}`}>
              {!selected && (
                <div className="h-full flex items-center justify-center text-sm text-[#5E7A70] bg-white border border-dashed border-[#E7ECE9] rounded-xl py-24">
                  Pick a repository to scan it for deployment risks.
                </div>
              )}

              {selected && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div className="min-w-0">
                      <h1 className="text-lg font-bold break-words">{selected.fullName}</h1>
                      <p className="text-xs text-[#5E7A70]">
                        {scanning
                          ? "Scanning…"
                          : result
                          ? `${result.scannedFiles} files analyzed${result.appRoot ? ` in ${result.appRoot}/` : ""}${result.commitSha ? ` · commit ${result.commitSha.slice(0, 7)}` : ""}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {branches.length > 1 && (
                        <label className="flex items-center gap-1.5 text-xs text-[#5E7A70]">
                          Branch
                          <select
                            value={branch}
                            disabled={scanning}
                            onChange={(e) => {
                              setBranch(e.target.value);
                              runScan(selected, e.target.value);
                            }}
                            className="max-w-[200px] bg-white border border-[#E7ECE9] rounded-lg px-2 py-1.5 text-xs text-[#0B2E24] disabled:opacity-50"
                          >
                            {branches.map((b) => (
                              <option key={b} value={b}>{b}</option>
                            ))}
                          </select>
                        </label>
                      )}
                    <button
                      onClick={() => runScan(selected, branch || undefined)}
                      disabled={scanning}
                      className="whitespace-nowrap bg-[#D85A30] text-white text-xs font-semibold px-4 py-2 rounded-lg hover:bg-[#c04f28] disabled:opacity-50 transition-colors"
                    >
                      {scanning ? "Scanning…" : "Re-scan"}
                    </button>
                    </div>
                  </div>

                  {scanError && (
                    <div className="bg-[#FBE1DC] text-[#C0392B] text-sm rounded-lg px-4 py-3 mb-4">
                      {scanError}
                    </div>
                  )}

                  {scanning && !result && (
                    <div className="bg-white border border-[#E7ECE9] rounded-xl py-16 text-center text-sm text-[#5E7A70]">
                      Fetching files from GitHub and running the detectors…
                    </div>
                  )}

                  {result && (
                    <div className="space-y-4">
                      <div className="flex flex-col sm:flex-row gap-4">
                        <VerdictCard result={result} />
                        <div className="bg-white border border-[#E7ECE9] rounded-xl p-5 flex-1 min-w-0 grid grid-cols-3 gap-4 content-center">
                          {(["HIGH", "MEDIUM", "LOW"] as const).map((sev) => (
                            <div key={sev}>
                              <div
                                className={`text-2xl font-extrabold ${
                                  sev === "HIGH"
                                    ? "text-[#C0392B]"
                                    : sev === "MEDIUM"
                                    ? "text-[#C97A1E]"
                                    : "text-[#2E7D5B]"
                                }`}
                              >
                                {result.findings.filter((f) => f.severity === sev).length}
                              </div>
                              <div className="text-xs text-[#5E7A70] break-words">{sev.charAt(0) + sev.slice(1).toLowerCase()}</div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {result.partial && result.totalCodeFiles != null && (
                        <p className="text-xs text-[#5E7A70] bg-white border border-[#E7ECE9] rounded-xl px-5 py-3">
                          Large repository: the scan read every config file and the most relevant code files, not all {result.totalCodeFiles} code files.
                        </p>
                      )}
                      {result.scanId && <OutcomePanel key={result.scanId} scanId={result.scanId} onSaved={() => setAccKey((k) => k + 1)} />}
                      <div className="bg-white border border-[#E7ECE9] rounded-xl overflow-hidden">
                        <h2 className="text-sm font-bold px-5 py-3 border-b border-[#EEF1EF]">
                          Findings ({result.issuesFound})
                        </h2>
                        {result.findings.length === 0 && (
                          <p className="px-5 py-5 text-sm text-[#5E7A70]">
                            No deployment-risk patterns found in the scanned files. 🎉
                          </p>
                        )}
                        {result.findings.map((f, i) => (
                          <FindingRow key={`${result.scanId ?? ""}-${i}`} f={f} />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

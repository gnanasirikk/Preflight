"use client";

import { useEffect, useState } from "react";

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
  riskScore: number;
  scannedFiles: number;
  issuesFound: number;
  findings: Finding[];
}

const SEVERITY_STYLES: Record<Finding["severity"], string> = {
  HIGH: "bg-[#FBE1DC] text-[#C0392B]",
  MEDIUM: "bg-[#FCEBD3] text-[#B4700E]",
  LOW: "bg-[#E1F0E7] text-[#2E7D5B]",
};

function riskScore(findings: Finding[]) {
  const weight = { HIGH: 15, MEDIUM: 7, LOW: 3 };
  const raw = findings.reduce((sum, f) => sum + weight[f.severity], 0);
  return Math.min(100, raw);
}

function riskLabel(score: number) {
  if (score >= 50) return { text: "HIGH RISK", cls: "bg-[#FBE7DF] text-[#B84A26]" };
  if (score >= 20) return { text: "MEDIUM RISK", cls: "bg-[#FCEBD3] text-[#B4700E]" };
  return { text: "LOW RISK", cls: "bg-[#E1F0E7] text-[#2E7D5B]" };
}

function FindingRow({ f }: { f: Finding }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<{ explanation: string; fix: string } | null>(null);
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
      <button onClick={toggle} className="w-full flex items-center gap-3 px-5 py-3 text-left hover:bg-[#F8FAF9]">
        <span className={`w-[66px] shrink-0 text-center text-[10px] font-bold py-1 rounded ${SEVERITY_STYLES[f.severity]}`}>
          {f.severity}
        </span>
        <span className="font-semibold w-64 shrink-0 truncate">{f.title}</span>
        <span className="text-[#7A8B84] font-mono text-xs flex-1 truncate">
          {f.filePath}:{f.lineNumber}
        </span>
        <span className="text-[#9AA6A0] text-xs shrink-0">{f.patternId}</span>
        <span className="text-[#0B4F3E] text-xs font-semibold shrink-0">{open ? "Hide" : "Explain & fix"}</span>
      </button>
      {open && (
        <div className="px-5 pb-4 pl-[98px] space-y-2">
          {loading && <p className="text-[#5E7A70]">Generating explanation...</p>}
          {err && <p className="text-[#C0392B]">{err}</p>}
          {info && (
            <>
              <p><span className="font-bold">Why it fails: </span>{info.explanation}</p>
              <p><span className="font-bold">Fix: </span>{info.fix}</p>
            </>
          )}
        </div>
      )}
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

  useEffect(() => {
    loadRepos();
  }, []);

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
      setReposError("Could not reach the server. Is your dev server running?");
    } finally {
      setReposLoading(false);
    }
  }

  async function runScan(repo: Repo) {
    setSelected(repo);
    setScanning(true);
    setScanError(null);
    setResult(null);
    try {
      const res = await fetch("/api/github/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
body: JSON.stringify({ owner: repo.ownerLogin, repo: repo.name, githubId: repo.githubId }),      });
      const data = await res.json();
      if (!res.ok) {
        setScanError(data.error || `Scan failed (${res.status}).`);
        return;
      }
      setResult(data as ScanResult);
    } catch {
      setScanError("Could not reach the scan endpoint.");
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
              before you ship — missing runtime exports, hardcoded URLs, bad
              environment config, and more.
            </p>
            <a
              href="/api/auth/github"
              className="inline-block bg-[#D85A30] text-white text-sm font-semibold px-5 py-2.5 rounded-lg hover:bg-[#c04f28] transition-colors"
            >
              Connect GitHub
            </a>
          </div>
        )}

        {authed && (
<div className="grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)] gap-6">            {/* Repo list */}
            <aside className="bg-white border border-[#E7ECE9] rounded-xl overflow-hidden h-fit">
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
                      onClick={() => runScan(r)}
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
            <section className="min-w-0">
              {!selected && (
                <div className="h-full flex items-center justify-center text-sm text-[#5E7A70] bg-white border border-dashed border-[#E7ECE9] rounded-xl py-24">
                  Pick a repository on the left to scan it.
                </div>
              )}

              {selected && (
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h1 className="text-lg font-bold">{selected.fullName}</h1>
                      <p className="text-xs text-[#5E7A70]">
                        {scanning ? "Scanning…" : result ? `${result.scannedFiles} files analyzed` : ""}
                      </p>
                    </div>
                    <button
                      onClick={() => runScan(selected)}
                      disabled={scanning}
                      className="bg-[#D85A30] text-white text-xs font-semibold px-4 py-2 rounded-lg hover:bg-[#c04f28] disabled:opacity-50 transition-colors"
                    >
                      {scanning ? "Scanning…" : "Re-scan"}
                    </button>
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
                    <>
                      <div className="flex gap-4 mb-4">
                        <div className="bg-white border border-[#E7ECE9] rounded-xl p-5 w-48 flex flex-col items-center">
                          <div className="text-3xl font-extrabold text-[#B84A26]">
                            {result.riskScore}
                          </div>
                          <div className="text-xs text-[#5E7A70] mt-1 mb-2">Risk score</div>
                          <span
                            className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${riskLabel(
                              result.riskScore
                            ).cls}`}
                          >
                            {riskLabel(result.riskScore).text}
                          </span>
                        </div>
                        <div className="bg-white border border-[#E7ECE9] rounded-xl p-5 flex-1 grid grid-cols-3 gap-4">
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
                              <div className="text-xs text-[#5E7A70]">{sev}-severity</div>
                            </div>
                          ))}
                        </div>
                      </div>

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
                          <FindingRow key={i} f={f} />
                        ))}
                      </div>
                    </>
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

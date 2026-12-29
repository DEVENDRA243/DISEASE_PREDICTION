import { useEffect, useMemo, useRef, useState } from "react";
import AskCard from "./AskCard";

const FIELD_DISPLAY_NAMES = {
  age: "Age",
  sex: "Sex",
  cp: "Chest Pain",
  trestbps: "Resting BP",
  chol: "Cholesterol",
  fbs: "Fasting Sugar",
  restecg: "Resting ECG",
  thalach: "Max HR",
  exang: "Exercise Angina",
  oldpeak: "ST Depression",
  slope: "ST Slope",
  ca: "Major Vessels",
  thal: "Thallium Scan",
};

const INITIAL_PATIENT = {
  age: 54,
  sex: 1,
  cp: 3,
  trestbps: 142,
  chol: 258,
  fbs: 1,
  restecg: 0,
  thalach: 144,
  exang: 0,
  oldpeak: 1.0,
  slope: 2,
  ca: 0,
  thal: 3,
};

function statusBadge(field, value) {
  if (value === null || value === undefined || value === "") {
    return { text: "Will impute", tone: "muted" };
  }
  switch (field) {
    case "trestbps":
      if (value < 90) return { text: "Low", tone: "warn" };
      if (value <= 120) return { text: "Normal", tone: "ok" };
      if (value < 140) return { text: "Elevated", tone: "warn" };
      return { text: "Hypertensive", tone: "high" };
    case "chol":
      if (value < 200) return { text: "Desirable", tone: "ok" };
      if (value < 240) return { text: "Borderline", tone: "warn" };
      return { text: "High", tone: "high" };
    case "thalach":
      if (value >= 150) return { text: "Strong", tone: "ok" };
      if (value >= 120) return { text: "Moderate", tone: "warn" };
      return { text: "Low peak", tone: "high" };
    case "oldpeak":
      if (value <= 0.5) return { text: "Normal", tone: "ok" };
      if (value < 2.0) return { text: "Mild-Mod", tone: "warn" };
      return { text: "Significant", tone: "high" };
    default:
      return null;
  }
}

function RiskArc({ percent, tierCode }) {
  const r = 82;
  const cx = 110;
  const cy = 104;
  const circ = Math.PI * r;
  const clamped = Math.max(0, Math.min(100, percent));
  const dash = (clamped / 100) * circ;
  const strokeColor =
    tierCode === "low"
      ? "#059669"
      : tierCode === "moderate"
      ? "#d97706"
      : tierCode === "elevated"
      ? "#ea580c"
      : "#e90035";

  return (
    <div className="risk-arc-wrap">
      <svg viewBox="0 0 220 124" className="risk-arc-svg" aria-hidden="true">
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="#eae8eb"
          strokeWidth="12"
          strokeLinecap="round"
        />
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={strokeColor}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circ}`}
          style={{ transition: "stroke-dasharray 550ms cubic-bezier(0.2,0.65,0.25,1), stroke 300ms ease" }}
        />
        <text x={cx - r} y={cy + 18} textAnchor="middle" className="arc-tick">
          0%
        </text>
        <text x={cx} y={cy - r - 6} textAnchor="middle" className="arc-tick">
          50%
        </text>
        <text x={cx + r} y={cy + 18} textAnchor="middle" className="arc-tick">
          100%
        </text>
      </svg>
      <div className="risk-arc-value">
        <span className="risk-pct">{clamped.toFixed(1)}%</span>
        <span className="risk-sub">Estimated likelihood</span>
      </div>
    </div>
  );
}

export default function AssessmentSection({ presets = [] }) {
  const [form, setForm] = useState(INITIAL_PATIENT);
  const [activePreset, setActivePreset] = useState("borderline");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState([]);

  // What-If simulator state
  const [whatIf, setWhatIf] = useState({ trestbps: 122, chol: 195, thalach: 158 });
  const [simResult, setSimResult] = useState(null);
  const [simLoading, setSimLoading] = useState(false);

  // G1: Lab Report Auto-Fill (Gemini Vision)
  const fileInputRef = useRef(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadInfo, setUploadInfo] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [aiFilledKeys, setAiFilledKeys] = useState(new Set());

  const providedCount = useMemo(
    () => Object.values(form).filter((v) => v !== null && v !== undefined && v !== "").length,
    [form]
  );

  const runPrediction = async (payload, presetLabel = null) => {
    setLoading(true);
    setError("");
    setSimResult(null);
    try {
      const res = await fetch("/api/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Unable to generate prediction.");
        return;
      }
      setResult(data);
      setWhatIf({
        trestbps: payload.trestbps ?? 130,
        chol: payload.chol ?? 223,
        thalach: payload.thalach ?? 140,
      });
      setHistory((prev) =>
        [
          {
            id: `${Date.now()}`,
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            label: presetLabel || "Custom patient",
            age: payload.age ?? "—",
            risk: data.risk_percent,
            tier: data.risk_tier.level,
            code: data.risk_tier.code,
            imputed: data.completeness.imputed_count,
          },
          ...prev,
        ].slice(0, 5)
      );
    } catch {
      setError("Backend API is offline. Start FastAPI with: uvicorn backend.main:app --port 8000");
    } finally {
      setLoading(false);
    }
  };

  // Run initial borderline preview silently on mount if backend is up
  useEffect(() => {
    runPrediction(INITIAL_PATIENT, "Borderline Metabolic");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePreset = (preset) => {
    setActivePreset(preset.id);
    setForm({ ...preset.values });
    runPrediction(preset.values, preset.label);
  };

  const setField = (key, val) => {
    setActivePreset(null);
    setAiFilledKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setForm((prev) => ({ ...prev, [key]: val }));
  };

  const toggleUnknown = (key, fallbackVal) => {
    setActivePreset(null);
    setAiFilledKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setForm((prev) => ({
      ...prev,
      [key]: prev[key] === null ? fallbackVal : null,
    }));
  };

  const handleReportFile = async (file) => {
    if (!file) return;
    setUploadBusy(true);
    setUploadError("");
    setUploadInfo(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/extract-report", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        setUploadError(data.detail || "Unable to read lab report.");
        return;
      }
      const nextForm = { ...form };
      const filled = new Set();
      Object.entries(data.extracted || {}).forEach(([k, v]) => {
        if (v !== null && v !== undefined) {
          nextForm[k] = v;
          filled.add(k);
        }
      });
      setActivePreset(null);
      setForm(nextForm);
      setAiFilledKeys(filled);
      setUploadInfo(data);
    } catch {
      setUploadError("Could not reach backend to analyze the uploaded report.");
    } finally {
      setUploadBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const applyReportOnly = () => {
    if (!uploadInfo?.extracted) return;
    setForm({ ...uploadInfo.extracted });
    const filled = new Set(
      Object.entries(uploadInfo.extracted)
        .filter(([, v]) => v !== null && v !== undefined)
        .map(([k]) => k)
    );
    setAiFilledKeys(filled);
  };

  const runWhatIf = async () => {
    setSimLoading(true);
    try {
      const payload = {
        ...form,
        trestbps: whatIf.trestbps,
        chol: whatIf.chol,
        thalach: whatIf.thalach,
      };
      const res = await fetch("/api/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        setSimResult(data);
      }
    } catch {
      // silent fallback
    } finally {
      setSimLoading(false);
    }
  };

  const renderRangeField = ({ key, label, unit, min, max, step = 1, fallback }) => {
    const val = form[key];
    const isUnknown = val === null;
    const badge = statusBadge(key, val);
    return (
      <div className={`field-card${isUnknown ? " is-unknown" : ""}${aiFilledKeys.has(key) ? " is-ai-filled" : ""}`}>
        <div className="field-top">
          <label htmlFor={`f-${key}`}>
            {label}
            {aiFilledKeys.has(key) && <span className="ai-dot-badge">Report</span>}
          </label>
          <div className="field-top-right">
            {badge && <span className={`pill pill-${badge.tone}`}>{badge.text}</span>}
            <button
              type="button"
              className={`unknown-toggle${isUnknown ? " is-active" : ""}`}
              onClick={() => toggleUnknown(key, fallback)}
              title="Toggle unknown (will be imputed from cohort baseline)"
            >
              {isUnknown ? "Enter value" : "Unknown"}
            </button>
          </div>
        </div>
        {!isUnknown ? (
          <div className="range-row">
            <input
              id={`f-${key}`}
              type="range"
              min={min}
              max={max}
              step={step}
              value={val}
              onChange={(e) => setField(key, Number(e.target.value))}
            />
            <span className="range-readout">
              <input
                type="number"
                min={min}
                max={max}
                step={step}
                value={val}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!Number.isNaN(n)) setField(key, Math.min(max, Math.max(min, n)));
                }}
              />
              {unit && <span className="unit-sm">{unit}</span>}
            </span>
          </div>
        ) : (
          <p className="unknown-note">Marked unknown — median value will be imputed transparently.</p>
        )}
      </div>
    );
  };

  const renderSelectField = ({ key, label, options, fallback }) => {
    const val = form[key];
    const isUnknown = val === null;
    return (
      <div className={`field-card${isUnknown ? " is-unknown" : ""}${aiFilledKeys.has(key) ? " is-ai-filled" : ""}`}>
        <div className="field-top">
          <label htmlFor={`f-${key}`}>
            {label}
            {aiFilledKeys.has(key) && <span className="ai-dot-badge">Report</span>}
          </label>
          <button
            type="button"
            className={`unknown-toggle${isUnknown ? " is-active" : ""}`}
            onClick={() => toggleUnknown(key, fallback)}
          >
            {isUnknown ? "Enter" : "Unknown"}
          </button>
        </div>
        {!isUnknown ? (
          <select
            id={`f-${key}`}
            value={val}
            onChange={(e) => setField(key, Number(e.target.value))}
          >
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : (
          <p className="unknown-note">Mode value will be imputed.</p>
        )}
      </div>
    );
  };

  const delta = simResult && result ? +(simResult.risk_percent - result.risk_percent).toFixed(1) : null;

  return (
    <section id="assess" className="assess-section" tabIndex={-1}>
      <div className="section-wrap">
        <div className="assess-header">
          <div>
            <p className="kicker">Clinical triage</p>
            <h2 className="section-heading">Cardiovascular Risk Assessment</h2>
            <p className="assess-lead section-copy">
              Enter available bedside vitals and stress-test markers. Any field marked Unknown is
              dynamically imputed using training-cohort statistics and flagged in the report.
            </p>
          </div>
          <div className="completeness-box" aria-live="polite">
            <span className="comp-label">Data completeness</span>
            <strong className="comp-value">
              {providedCount} / 13 <span>entered</span>
            </strong>
            <div className="comp-bar">
              <span style={{ width: `${(providedCount / 13) * 100}%` }} />
            </div>
          </div>
        </div>

        {/* One-click Viva / Demo Presets */}
        {presets.length > 0 && (
          <div className="preset-strip" role="group" aria-label="Sample clinical cases">
            <span className="preset-caption">Load sample case:</span>
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`preset-btn${activePreset === p.id ? " is-active" : ""}`}
                onClick={() => handlePreset(p)}
              >
                <strong>{p.label}</strong>
                <span>{p.subtitle}</span>
              </button>
            ))}
          </div>
        )}

        <div className="assess-grid">
          {/* Left: Intake Form */}
          <form
            className="intake-panel"
            onSubmit={(e) => {
              e.preventDefault();
              runPrediction(form);
            }}
          >
            {/* G1: Smart Lab Report Auto-Fill via Gemini Vision */}
            <div
              className={`report-dropzone${dragActive ? " is-drag" : ""}${uploadBusy ? " is-busy" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleReportFile(f);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                hidden
                onChange={(e) => handleReportFile(e.target.files?.[0])}
              />
              <div className="dropzone-row">
                <div className="dropzone-copy">
                  <span className="dropzone-kicker">Gemini Vision · Auto-Fill</span>
                  <strong>Import a lab report or ECG summary</strong>
                  <p>Upload PNG, JPG, WEBP, or PDF (max 8 MB) to extract available vitals for review.</p>
                </div>
                <button
                  type="button"
                  className="btn-outline dropzone-btn"
                  disabled={uploadBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadBusy ? "Reading…" : "Upload Report"}
                </button>
              </div>
              {uploadError && <p className="dropzone-msg is-err">{uploadError}</p>}
              {uploadInfo && (
                <div className="dropzone-result">
                  <div className="dropzone-result-head">
                    <strong>
                      Extracted {uploadInfo.fields_found} field(s) from {uploadInfo.filename}
                    </strong>
                    <button type="button" className="link-btn" onClick={applyReportOnly}>
                      Set missing to Unknown
                    </button>
                  </div>
                  <p className="dropzone-note">{uploadInfo.notes}</p>
                  {uploadInfo.found?.length > 0 && (
                    <div className="extracted-chips">
                      {uploadInfo.found.map((item) => (
                        <span key={item.field} className="extracted-chip">
                          {FIELD_DISPLAY_NAMES[item.field] || item.field}: <strong>{item.value}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="group-block">
              <h3 className="group-title">01 · Demographics &amp; Presentation</h3>
              <div className="fields-2col">
                {renderRangeField({ key: "age", label: "Age", unit: "yrs", min: 20, max: 85, fallback: 54 })}
                {renderSelectField({
                  key: "sex",
                  label: "Biological Sex",
                  fallback: 1,
                  options: [
                    { value: 0, label: "Female" },
                    { value: 1, label: "Male" },
                  ],
                })}
                {renderSelectField({
                  key: "cp",
                  label: "Chest Pain Type",
                  fallback: 4,
                  options: [
                    { value: 1, label: "1 — Typical angina" },
                    { value: 2, label: "2 — Atypical angina" },
                    { value: 3, label: "3 — Non-anginal pain" },
                    { value: 4, label: "4 — Asymptomatic" },
                  ],
                })}
                {renderSelectField({
                  key: "fbs",
                  label: "Fasting Blood Sugar > 120 mg/dL",
                  fallback: 0,
                  options: [
                    { value: 0, label: "No (≤ 120 mg/dL)" },
                    { value: 1, label: "Yes (> 120 mg/dL)" },
                  ],
                })}
              </div>
            </div>

            <div className="group-block">
              <h3 className="group-title">02 · Resting Vitals</h3>
              <div className="fields-1col">
                {renderRangeField({ key: "trestbps", label: "Resting Blood Pressure", unit: "mm Hg", min: 80, max: 220, fallback: 130 })}
                {renderRangeField({ key: "chol", label: "Serum Cholesterol", unit: "mg/dL", min: 100, max: 520, fallback: 223 })}
                {renderRangeField({ key: "thalach", label: "Max Heart Rate Achieved", unit: "bpm", min: 60, max: 215, fallback: 140 })}
              </div>
            </div>

            <div className="group-block">
              <h3 className="group-title">03 · Exercise Stress &amp; ECG</h3>
              <div className="fields-2col">
                {renderSelectField({
                  key: "restecg",
                  label: "Resting ECG",
                  fallback: 0,
                  options: [
                    { value: 0, label: "0 — Normal" },
                    { value: 1, label: "1 — ST-T abnormality" },
                    { value: 2, label: "2 — LV hypertrophy" },
                  ],
                })}
                {renderSelectField({
                  key: "exang",
                  label: "Exercise-Induced Angina",
                  fallback: 0,
                  options: [
                    { value: 0, label: "No" },
                    { value: 1, label: "Yes" },
                  ],
                })}
                {renderRangeField({ key: "oldpeak", label: "ST Depression (oldpeak)", unit: "mm", min: 0, max: 6.2, step: 0.1, fallback: 0.5 })}
                {renderSelectField({
                  key: "slope",
                  label: "ST Segment Slope",
                  fallback: 2,
                  options: [
                    { value: 1, label: "1 — Upsloping" },
                    { value: 2, label: "2 — Flat" },
                    { value: 3, label: "3 — Downsloping" },
                  ],
                })}
              </div>
            </div>

            <div className="group-block">
              <h3 className="group-title">04 · Imaging &amp; Perfusion</h3>
              <div className="fields-2col">
                {renderSelectField({
                  key: "ca",
                  label: "Major Vessels Colored (ca)",
                  fallback: 0,
                  options: [
                    { value: 0, label: "0 vessels" },
                    { value: 1, label: "1 vessel" },
                    { value: 2, label: "2 vessels" },
                    { value: 3, label: "3 vessels" },
                  ],
                })}
                {renderSelectField({
                  key: "thal",
                  label: "Thalassemia Scan (thal)",
                  fallback: 3,
                  options: [
                    { value: 3, label: "Normal perfusion (3)" },
                    { value: 6, label: "Fixed defect (6)" },
                    { value: 7, label: "Reversible defect (7)" },
                  ],
                })}
              </div>
            </div>

            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}

            <button type="submit" className="predict-btn" disabled={loading}>
              {loading ? "Evaluating clinical profile…" : "Generate Risk Assessment"}
            </button>
          </form>

          {/* Right: Clean Gradient Boosting Result (Option C) */}
          <div className="result-column">
            <div className="result-card printable-report">
              <div className="result-card-head">
                <div>
                  <span className="kicker" style={{ marginBottom: 6 }}>
                    Primary model · Gradient Boosting
                  </span>
                  <h3 className="serif result-title">
                    {result ? result.risk_tier.level : "Awaiting Assessment"}
                  </h3>
                </div>
                {result && (
                  <span className={`tier-badge tier-${result.risk_tier.code}`}>
                    {result.confidence_percent}% conf.
                  </span>
                )}
              </div>

              {result ? (
                <>
                  <RiskArc percent={result.risk_percent} tierCode={result.risk_tier.code} />
                  <p className="result-summary">{result.risk_tier.summary}</p>

                  <div className="result-meta-strip">
                    <div>
                      <span>Pred. Max HR</span>
                      <strong>{result.derived_vitals.predicted_max_hr} bpm</strong>
                    </div>
                    <div>
                      <span>% HR Achieved</span>
                      <strong>{result.derived_vitals.hr_achieved_pct}%</strong>
                    </div>
                    <div>
                      <span>Rate-Pressure</span>
                      <strong>{result.derived_vitals.rate_pressure_product.toLocaleString()}</strong>
                    </div>
                  </div>

                  {/* Warnings & Imputation Transparency */}
                  {result.warnings.length > 0 && (
                    <div className="alert-stack">
                      {result.warnings.map((w, idx) => (
                        <div key={idx} className="clinical-alert is-warn">
                          {w}
                        </div>
                      ))}
                    </div>
                  )}

                  {result.completeness.imputed_count > 0 && (
                    <div className="clinical-alert is-info">
                      <strong>{result.completeness.imputed_count} imputed field(s):</strong>{" "}
                      {result.completeness.imputed_fields
                        .map((f) => `${f.field} (${f.filled_value}, ${f.method})`)
                        .join(" · ")}
                    </div>
                  )}

                  {/* Plain-English Clinical Risk Factors (no SHAP jargon or ugly chart) */}
                  <div className="drivers-block">
                    <div className="subhead-row">
                      <h4>Key Clinical Drivers</h4>
                      <span>Top 4 factors</span>
                    </div>
                    <ul className="drivers-list">
                      {result.risk_drivers.map((d, idx) => (
                        <li key={idx} className="driver-row">
                          <div className="driver-text">
                            <span className="driver-name">{d.label}</span>
                            <span className="driver-val">{d.value}</span>
                          </div>
                          <div className="driver-bar-row">
                            <div className="driver-track">
                              <span
                                className={`driver-fill ${d.direction === "increases" ? "is-up" : "is-down"}`}
                                style={{ width: `${Math.max(12, d.strength * 100)}%` }}
                              />
                            </div>
                            <span className={`driver-tag ${d.direction === "increases" ? "is-up" : "is-down"}`}>
                              {d.direction === "increases" ? "↑ Risk" : "↓ Risk"}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Care Plan */}
                  <div className="guidance-block">
                    <div className="subhead-row">
                      <h4>Suggested Clinical Next Steps</h4>
                      <span className="source-pill">
                        {result.guidance.source === "gemini" ? "Gemini AI" : "Clinical Protocol"}
                      </span>
                    </div>
                    <ul className="guidance-list">
                      {result.guidance.next_steps.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ul>
                    <h5 className="questions-title">Questions for your physician</h5>
                    <ul className="questions-list">
                      {result.guidance.questions_for_doctor.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </div>

                  {/* Actions */}
                  <div className="report-actions no-print">
                    <button type="button" className="btn-outline" onClick={() => window.print()}>
                      Print / Save PDF Report
                    </button>
                    <span className="cal-note">
                      Model AUC {result.model_metrics.roc_auc.toFixed(3)} · ECE{" "}
                      {result.model_metrics.ece.toFixed(4)}
                    </span>
                  </div>
                </>
              ) : (
                <div className="result-empty">
                  <p>
                    {error ||
                      "Fill in at least 3 clinical fields (including Age, Chest Pain, or Resting BP) and click Generate Risk Assessment."}
                  </p>
                </div>
              )}
            </div>

            {/* G2: Grounded Gemini Assistant (inline below Care Plan, hidden on print) */}
            {result && <AskCard result={result} formValues={form} />}

            {/* Modifiable What-If Simulator */}
            {result && (
              <div className="whatif-card no-print">
                <div className="subhead-row">
                  <h4>What-If Modifiable Simulator</h4>
                  <span>Explore risk reduction</span>
                </div>
                <div className="whatif-sliders">
                  <label>
                    <span>Resting BP: <strong>{whatIf.trestbps} mm Hg</strong></span>
                    <input
                      type="range"
                      min={80}
                      max={220}
                      value={whatIf.trestbps}
                      onChange={(e) => setWhatIf((p) => ({ ...p, trestbps: Number(e.target.value) }))}
                    />
                  </label>
                  <label>
                    <span>Cholesterol: <strong>{whatIf.chol} mg/dL</strong></span>
                    <input
                      type="range"
                      min={100}
                      max={520}
                      value={whatIf.chol}
                      onChange={(e) => setWhatIf((p) => ({ ...p, chol: Number(e.target.value) }))}
                    />
                  </label>
                  <label>
                    <span>Max HR: <strong>{whatIf.thalach} bpm</strong></span>
                    <input
                      type="range"
                      min={60}
                      max={215}
                      value={whatIf.thalach}
                      onChange={(e) => setWhatIf((p) => ({ ...p, thalach: Number(e.target.value) }))}
                    />
                  </label>
                </div>
                <div className="whatif-footer">
                  <button type="button" className="btn-dark-sm" onClick={runWhatIf} disabled={simLoading}>
                    {simLoading ? "Simulating…" : "Simulate Scenario"}
                  </button>
                  {simResult && (
                    <span className="whatif-readout">
                      New risk: <strong>{simResult.risk_percent.toFixed(1)}%</strong>{" "}
                      {delta < 0 ? (
                        <em className="is-better">({delta.toFixed(1)}% lower risk)</em>
                      ) : delta > 0 ? (
                        <em className="is-worse">(+{delta.toFixed(1)}% higher risk)</em>
                      ) : (
                        <em className="is-neutral">(0% no change)</em>
                      )}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Session History */}
            {history.length > 0 && (
              <div className="history-card no-print">
                <div className="subhead-row">
                  <h4>Session Case Log</h4>
                  <span>Recent {history.length}</span>
                </div>
                <table className="mini-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Case</th>
                      <th>Age</th>
                      <th>Risk</th>
                      <th>Imputed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.id}>
                        <td>{h.time}</td>
                        <td>{h.label}</td>
                        <td>{h.age}</td>
                        <td>
                          <span className={`pill pill-tier-${h.code}`}>{h.risk.toFixed(1)}%</span>
                        </td>
                        <td>{h.imputed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

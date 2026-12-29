import { useMemo, useState } from "react";

const MODEL_ORDER = ["Gradient Boosting", "SVM", "Logistic Regression"];
const MODEL_COLORS = {
  "Gradient Boosting": "#e90035",
  SVM: "#0f172a",
  "Logistic Regression": "#0d9488",
};

export default function BenchmarksSection({ benchmarks }) {
  const [selectedModel, setSelectedModel] = useState("Gradient Boosting");
  const [thresholdIdx, setThresholdIdx] = useState(50); // 0..100 slider mapped along ROC curve

  const models = benchmarks?.models;

  const rocGeometry = useMemo(() => {
    if (!models) return [];
    const pad = 38;
    const size = 290;
    const scaleX = (v) => pad + v * (size - pad - 18);
    const scaleY = (v) => size - pad - v * (size - pad - 18);

    return MODEL_ORDER.filter((m) => models[m]).map((name) => {
      const { FPR, TPR } = models[name];
      const pts = FPR.map((x, i) => `${scaleX(x).toFixed(1)},${scaleY(TPR[i]).toFixed(1)}`).join(" ");
      return { name, pts, auc: models[name]["ROC-AUC"], color: MODEL_COLORS[name] };
    });
  }, [models]);

  // Real operating point derived from Gradient Boosting's saved FPR/TPR curve + test class counts
  const operatingPoint = useMemo(() => {
    if (!models || !models["Gradient Boosting"]) return null;
    const gb = models["Gradient Boosting"];
    const totalNeg = gb.CM[0][0] + gb.CM[0][1];
    const totalPos = gb.CM[1][0] + gb.CM[1][1];
    const idx = Math.min(
      gb.FPR.length - 1,
      Math.max(0, Math.round((thresholdIdx / 100) * (gb.FPR.length - 1)))
    );
    const fpr = gb.FPR[idx];
    const tpr = gb.TPR[idx];
    const tp = Math.round(tpr * totalPos);
    const fn = totalPos - tp;
    const fp = Math.round(fpr * totalNeg);
    const tn = totalNeg - fp;
    const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
    const specificity = totalNeg > 0 ? tn / totalNeg : 0;
    const acc = (tp + tn) / (totalNeg + totalPos);
    return { fpr, tpr, tp, fn, fp, tn, precision, specificity, acc };
  }, [models, thresholdIdx]);

  if (!models) return null;

  const activeData = models[selectedModel];
  const cm = activeData?.CM || [
    [0, 0],
    [0, 0],
  ];

  return (
    <section id="benchmarks" className="bench-section" tabIndex={-1}>
      <div className="section-wrap">
        <div className="bench-header">
          <p className="kicker">Evaluator benchmarks</p>
          <h2 className="section-heading">Model Validation &amp; Calibration</h2>
          <p className="bench-lead section-copy">
            Kept separate from the clinical intake screen so physicians see one clear Gradient
            Boosting estimate, while evaluators can verify every metric directly against the
            80/20 stratified hold-out split ({benchmarks.evaluation}).
          </p>
        </div>

        {/* Exact Verified Metrics Table */}
        <div className="bench-table-card">
          <table className="bench-table">
            <thead>
              <tr>
                <th>Model</th>
                <th>Accuracy (%)</th>
                <th>Precision</th>
                <th>Recall</th>
                <th>F1-Score</th>
                <th>ROC-AUC</th>
                <th>ECE ↓</th>
              </tr>
            </thead>
            <tbody>
              {MODEL_ORDER.filter((m) => models[m]).map((name) => {
                const d = models[name];
                const isPrimary = name === "Gradient Boosting";
                return (
                  <tr
                    key={name}
                    className={`${isPrimary ? "is-primary" : ""}${selectedModel === name ? " is-selected" : ""}`}
                    onClick={() => setSelectedModel(name)}
                  >
                    <td>
                      <span className="model-dot" style={{ background: MODEL_COLORS[name] }} />
                      <strong>{name}</strong>
                      {isPrimary && <span className="primary-tag">Primary</span>}
                    </td>
                    <td className="num">{(d.Accuracy * 100).toFixed(2)}</td>
                    <td className="num">{d.Precision.toFixed(4)}</td>
                    <td className="num">{d.Recall.toFixed(4)}</td>
                    <td className="num">{d["F1-Score"].toFixed(4)}</td>
                    <td className="num">{d["ROC-AUC"].toFixed(4)}</td>
                    <td className="num">{d.ECE.toFixed(4)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="bench-footnote">{benchmarks.calibration_note}</p>
        </div>

        {/* ROC Curve + Confusion Matrix + Operating Point */}
        <div className="bench-visuals">
          <div className="bench-card">
            <div className="subhead-row">
              <h3>Overlaid ROC Curves</h3>
              <span>Test set (n = 184)</span>
            </div>
            <svg viewBox="0 0 290 290" className="roc-svg" role="img" aria-label="Overlaid ROC curves">
              <rect x="38" y="18" width="234" height="234" fill="#fafafa" stroke="#eae8eb" />
              {[0.25, 0.5, 0.75].map((g) => {
                const pos = 38 + g * 234;
                const posY = 252 - g * 234;
                return (
                  <g key={g}>
                    <line x1={pos} y1="18" x2={pos} y2="252" stroke="#f0eff2" strokeDasharray="3 3" />
                    <line x1="38" y1={posY} x2="272" y2={posY} stroke="#f0eff2" strokeDasharray="3 3" />
                  </g>
                );
              })}
              <line x1="38" y1="252" x2="272" y2="18" stroke="#94a3b8" strokeDasharray="4 4" strokeWidth="1.2" />
              {rocGeometry.map((curve) => (
                <polyline
                  key={curve.name}
                  points={curve.pts}
                  fill="none"
                  stroke={curve.color}
                  strokeWidth={selectedModel === curve.name ? 2.8 : 1.5}
                  strokeOpacity={selectedModel === curve.name ? 1 : 0.45}
                  strokeLinejoin="round"
                />
              ))}
              {operatingPoint && (
                <circle
                  cx={38 + operatingPoint.fpr * 234}
                  cy={252 - operatingPoint.tpr * 234}
                  r="5"
                  fill="#e90035"
                  stroke="#ffffff"
                  strokeWidth="2"
                />
              )}
              <text x="155" y="280" textAnchor="middle" className="axis-label">
                False Positive Rate
              </text>
              <text x="14" y="135" textAnchor="middle" transform="rotate(-90 14 135)" className="axis-label">
                True Positive Rate
              </text>
              <text x="38" y="266" textAnchor="middle" className="tick-label">0</text>
              <text x="272" y="266" textAnchor="middle" className="tick-label">1.0</text>
              <text x="30" y="255" textAnchor="end" className="tick-label">0</text>
              <text x="30" y="22" textAnchor="end" className="tick-label">1.0</text>
            </svg>
            <div className="roc-legend">
              {rocGeometry.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  className={`legend-btn${selectedModel === c.name ? " is-active" : ""}`}
                  onClick={() => setSelectedModel(c.name)}
                >
                  <span className="model-dot" style={{ background: c.color }} />
                  {c.name} ({c.auc.toFixed(3)})
                </button>
              ))}
            </div>
          </div>

          <div className="bench-card">
            <div className="subhead-row">
              <h3>Confusion Matrix · {selectedModel}</h3>
              <span>Hold-out split</span>
            </div>
            <div className="cm-grid">
              <div className="cm-cell is-tn">
                <span className="cm-tag">True Negative</span>
                <strong>{cm[0][0]}</strong>
                <span className="cm-sub">Correctly cleared</span>
              </div>
              <div className="cm-cell is-fp">
                <span className="cm-tag">False Positive</span>
                <strong>{cm[0][1]}</strong>
                <span className="cm-sub">False alarm</span>
              </div>
              <div className="cm-cell is-fn">
                <span className="cm-tag">False Negative</span>
                <strong>{cm[1][0]}</strong>
                <span className="cm-sub">Missed case</span>
              </div>
              <div className="cm-cell is-tp">
                <span className="cm-tag">True Positive</span>
                <strong>{cm[1][1]}</strong>
                <span className="cm-sub">Correctly flagged</span>
              </div>
            </div>

            {operatingPoint && (
              <div className="op-explorer">
                <div className="subhead-row">
                  <h4>GB Operating Point Explorer</h4>
                  <span>Slide along ROC curve</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={thresholdIdx}
                  onChange={(e) => setThresholdIdx(Number(e.target.value))}
                  aria-label="ROC operating point"
                />
                <div className="op-stats">
                  <div>
                    <span>Sensitivity</span>
                    <strong>{(operatingPoint.tpr * 100).toFixed(1)}%</strong>
                  </div>
                  <div>
                    <span>Specificity</span>
                    <strong>{(operatingPoint.specificity * 100).toFixed(1)}%</strong>
                  </div>
                  <div>
                    <span>Precision</span>
                    <strong>{(operatingPoint.precision * 100).toFixed(1)}%</strong>
                  </div>
                  <div>
                    <span>Accuracy</span>
                    <strong>{(operatingPoint.acc * 100).toFixed(1)}%</strong>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
